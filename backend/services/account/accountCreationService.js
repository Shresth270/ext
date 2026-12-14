// Company account registration, in two halves around the user's approval:
//
//  prepare(): detect the registration form, map it to the profile, fill the
//             plain fields (names, email, phone...), make sure marketing
//             boxes are UNticked, read the password rules and the choices the
//             user must make. Nothing is submitted.
//
//  submit():  after explicit approval — enter the approved password twice,
//             apply the user's visibility / notification choices, tick the
//             terms box only because the user accepted, press Create Account.
const { detect } = require('../browser/formDetector');
const { mapFields } = require('../browser/fieldMapper');
const { fillField, clickButton, FillError } = require('../browser/formFiller');
const { parsePasswordRules } = require('../browser/passwordRules');
const { findButton, waitForSettle } = require('../browser/submissionService');

async function prepare(page, { profile, adapter, accountEmail, portalEmail = null, memory = null, companyName = null, autopilot = null }) {
  const inspection = await detect(page);
  const mapped = mapFields(inspection.fields, profile, { phase: 'REGISTRATION', adapter, sectionNotes: inspection.sectionNotes, accountEmail, portalEmail, memory, companyName, autopilot });

  const fillResults = [];
  for (const { field, mapping } of mapped) {
    let status = mapping.status;
    let reason = mapping.reason;
    let value = field.value;
    if (mapping.plan === 'FILL' && mapping.fill) {
      try {
        value = await fillField(page, field, mapping.fill);
        status = 'FILLED';
      } catch (err) {
        status = 'VALIDATION_ERROR';
        reason = err instanceof FillError ? err.message : 'Could not fill this field';
      }
    }
    // Marketing / notification boxes start UNticked whatever the portal's default.
    if (['jobAlertsOptIn', 'careerUpdatesOptIn'].includes(mapping.profileKey) && field.controlType === 'checkbox') {
      await fillField(page, field, { kind: 'check', checked: false }).catch(() => {});
      value = 'false';
    }
    fillResults.push({ field, mapping: { ...mapping, status, reason }, value });
  }

  const pwField = inspection.fields.find((f) => f.controlType === 'password');
  const rulesText = [pwField?.hint, ...(Object.values(inspection.sectionNotes || {}).flat()), inspection.text].filter(Boolean).join(' \n ');
  const passwordRules = parsePasswordRules(rulesText, { minLength: pwField?.minLength, maxLength: pwField?.maxLength });

  const byKey = (k) => fillResults.find((r) => r.mapping.profileKey === k);
  const visibility = byKey('profileVisibility');
  const terms = byKey('termsAcceptance');
  // Some portals (SuccessFactors) have no terms checkbox: the terms are
  // accepted inside a dialog opened by a "Read and accept ..." link.
  const termsLink = inspection.buttons.find((b) => /(read|view).*(accept|agree)|terms of use|privacy statement|data privacy/i.test(b.text));
  const choices = {
    visibilityOptions: visibility ? (visibility.field.options || []).map((o) => o.label) : [],
    hasJobAlerts: Boolean(byKey('jobAlertsOptIn')),
    jobAlertsLabel: byKey('jobAlertsOptIn')?.field.label || null,
    hasCareerUpdates: Boolean(byKey('careerUpdatesOptIn')),
    careerUpdatesLabel: byKey('careerUpdatesOptIn')?.field.label || null,
    termsLabel: terms ? terms.field.label : termsLink ? termsLink.text : null,
    termsViaDialog: !terms && Boolean(termsLink),
    termsLinks: inspection.buttons.filter((b) => b.isLink && /terms|privacy/i.test(b.text)).map((b) => ({ text: b.text, href: b.href })),
  };
  return { inspection, fillResults, passwordRules, choices };
}

async function submit(page, { fields, decision, password, adapter }) {
  // fields: ApplicationField docs for the REGISTRATION phase
  const byKey = (k) => fields.filter((f) => f.profileKey === k);

  for (const f of [...byKey('password'), ...byKey('passwordConfirm')]) {
    await fillField(page, f, { kind: 'secret', secret: password });
  }
  for (const f of byKey('profileVisibility')) {
    if (!decision.profileVisibility) continue;
    const option = (f.options || []).find((o) => o.label === decision.profileVisibility);
    if (!option) throw new FillError('DROPDOWN_OPTION_UNAVAILABLE', 'The chosen visibility option is no longer available');
    await fillField(page, f, { kind: 'option', option });
  }
  for (const f of byKey('jobAlertsOptIn')) await fillField(page, f, f.controlType === 'checkbox' ? { kind: 'check', checked: Boolean(decision.jobAlertsOptIn) } : { kind: 'option', option: (f.options || []).find((o) => /^(yes|no)/i.test(o.label) && (/^yes/i.test(o.label) === Boolean(decision.jobAlertsOptIn))) });
  for (const f of byKey('careerUpdatesOptIn')) await fillField(page, f, f.controlType === 'checkbox' ? { kind: 'check', checked: Boolean(decision.careerUpdatesOptIn) } : { kind: 'option', option: (f.options || []).find((o) => /^(yes|no)/i.test(o.label) && (/^yes/i.test(o.label) === Boolean(decision.careerUpdatesOptIn))) });
  for (const f of byKey('termsAcceptance')) await fillField(page, f, { kind: 'check', checked: true });
  if (byKey('termsAcceptance').length === 0 && decision.acceptTerms) await acceptTermsViaDialog(page);

  const inspection = await detect(page);
  const button = findButton(inspection, adapter.createAccountButton);
  if (!button) throw new FillError('FORM_FIELD_NOT_FOUND', 'Could not find the Create Account button');
  await clickButton(page, button);
  await waitForSettle(page);
}

// Opens the terms / privacy statement link and presses its Accept button.
// Called only after the user explicitly accepted the terms in our review.
async function acceptTermsViaDialog(page) {
  const inspection = await detect(page);
  const link = inspection.buttons.find((b) => /(read|view).*(accept|agree)|terms of use|privacy statement|data privacy/i.test(b.text));
  if (!link) return;
  await clickButton(page, link);
  const accept = page.getByRole('button', { name: /^(i )?(accept|agree)( and continue)?$/i });
  try {
    await accept.first().waitFor({ state: 'visible', timeout: 8000 });
  } catch {
    throw new FillError('FORM_FIELD_NOT_FOUND', 'The terms dialog did not show an Accept button. Accept the terms in the live browser.');
  }
  await accept.first().click();
  await page.waitForTimeout(300);
}

module.exports = { prepare, submit, acceptTermsViaDialog };
