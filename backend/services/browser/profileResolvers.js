// Given a canonical field key (from fieldDictionary.js), return the value
// from the user's profile — or say clearly why there is none.
//
// Return shape:
//   { value, valueKind: 'text'|'date'|'yesno'|'bool'|'number'|'file'|'secret'|'decision',
//     optionKind?: 'country'|'phoneCode'|'notice'|'generic',
//     missing?: string, notApplicable?: string, derived?: string }
//
// Rules: values are never invented. A field that needs a decision the
// profile does not record (relatives, terms, marketing opt-ins...) returns
// valueKind 'decision' and the workflow asks the user.

const { parseIsoDate } = require('../../utils/dates');

const text = (value, missing, optionKind = 'generic') =>
  value === null || value === undefined || value === '' ? { value: null, valueKind: 'text', optionKind, missing } : { value: String(value), valueKind: 'text', optionKind };
const date = (value, missing) => (parseIsoDate(value) ? { value, valueKind: 'date' } : { value: null, valueKind: 'date', missing });
const yesNo = (value, missing) => (value === true || value === false ? { value, valueKind: 'yesno' } : { value: null, valueKind: 'yesno', missing });
const num = (value, missing) => (typeof value === 'number' && Number.isFinite(value) ? { value, valueKind: 'number' } : { value: null, valueKind: 'number', missing });
const na = (why) => ({ value: null, valueKind: 'text', notApplicable: why });

function sortedEmployment(profile) {
  return [...(profile.employmentHistory || [])].sort((a, b) => {
    if (a.currentlyWorking !== b.currentlyWorking) return a.currentlyWorking ? -1 : 1;
    return String(b.startDate || '').localeCompare(String(a.startDate || ''));
  });
}

function relativesValue(key, ctx) {
  const decision = ctx.relativesDecision;
  if (!decision) return { value: null, valueKind: 'decision', missing: 'Your decision is required: do you have relatives working at this company group?' };
  if (key === 'relativeHas') {
    // A free-text version of the question, in a section that says "write NA
    // everywhere if this does not apply", gets NA after an explicit "No".
    if (!decision.hasRelative && ctx.sectionSaysNA && !['select', 'radio', 'combobox', 'checkbox'].includes(ctx.controlType)) {
      return { value: 'NA', valueKind: 'text', note: 'You confirmed no relatives; the form asks for NA everywhere in this section' };
    }
    return { value: decision.hasRelative, valueKind: 'yesno' };
  }
  if (!decision.hasRelative) {
    // The portal's own instruction decides whether to write "NA".
    return ctx.sectionSaysNA ? { value: 'NA', valueKind: 'text', optionKind: 'generic', note: 'Confirmed no relatives; the form asks for NA' } : na('You confirmed you have no relatives at this company');
  }
  const r = (decision.relatives || [])[ctx.instance];
  if (!r) return { value: null, valueKind: 'text', missing: `No relative #${ctx.instance + 1} details provided` };
  const map = {
    relativeCompany: r.companyName,
    relativeName: r.name,
    relativeRelationship: r.relationship,
    relativeOtherRelationship: r.otherRelationship || null,
    relativeDesignation: r.designation,
  };
  if (key === 'relativeOtherRelationship' && !map[key]) return na('No "other" relationship given');
  return text(map[key], 'Missing in your relatives answer');
}

function resolve(key, profile, ctx = {}) {
  const p = profile || {};
  const personal = p.personal || {};
  const contact = p.contact || {};
  const address = p.address || {};
  const dis = p.disability || {};
  const prof = p.professional || {};
  const comp = p.compensation || {};
  const notice = p.notice || {};
  const prefs = p.preferences || {};
  const add = p.additional || {};
  const av = p.aviation || {};
  const i = ctx.instance || 0;

  switch (key) {
    // registration decisions / secrets
    case 'password':
    case 'passwordConfirm':
      return { value: null, valueKind: 'secret' };
    case 'profileVisibility':
    case 'jobAlertsOptIn':
    case 'careerUpdatesOptIn':
    case 'termsAcceptance':
      return { value: null, valueKind: 'decision', missing: 'Your choice is required' };

    case 'firstName':
      return text(personal.firstName, 'First name is missing from your profile');
    case 'middleName':
      return text(personal.middleName, 'No middle name in your profile');
    case 'lastName':
      return text(personal.lastName, 'Last name is missing from your profile');
    case 'fullLegalName':
      return text(personal.fullLegalName, 'Full legal name is missing from your profile');
    case 'aadhaarName':
      if (!personal.aadhaarName) return { value: null, valueKind: 'text', missing: 'Name as per Aadhaar is not in your profile (only used if you provide it)' };
      if (!personal.aadhaarNameConfirmed) return { value: null, valueKind: 'text', missing: 'Name as per Aadhaar is not confirmed in your profile' };
      return text(personal.aadhaarName);
    case 'email':
    case 'emailConfirm':
      // Registration / sign-in forms use the portal-account email from
      // Settings → Autopilot. Application forms use the profile email, else
      // the Job Maxxxing account email.
      if (ctx.phase === 'REGISTRATION' && ctx.portalEmail) return text(ctx.portalEmail);
      return text(contact.email || ctx.accountEmail, 'Email is missing from your profile');
    case 'phoneCountryCode':
      return text(contact.phoneCountryCode, 'Phone country calling code is missing from your profile', 'phoneCode');
    case 'phone':
      return text(contact.phone, 'Phone number is missing from your profile');
    case 'alternatePhone':
      return text(contact.alternatePhone, 'No alternate phone in your profile');
    case 'country':
      return text(address.country, 'Country of residence is missing from your profile', 'country');
    case 'state':
      return text(address.state, 'State is missing from your profile');
    case 'city':
      return text(address.city, 'City is missing from your profile');
    case 'postalCode':
      return text(address.postalCode, 'Postal code is missing from your profile');
    case 'dateOfBirth':
      return date(personal.dateOfBirth, 'Date of birth is not in your profile');
    case 'salutation':
      return text(personal.salutation, 'Salutation is not in your profile');
    case 'gender':
      return text(personal.gender, 'Gender is not in your profile');
    case 'nationality':
      return text(personal.nationality, 'Nationality is not in your profile');
    case 'maritalStatus':
      return text(personal.maritalStatus, 'Marital status is not in your profile');
    case 'careerBreakRestart':
      return yesNo(personal.restartingAfterCareerBreak, 'Not answered in your profile');
    case 'disabilityStatus':
    case 'hasDisability':
      return yesNo(dis.hasDisability, 'Disability status is not answered in your profile');
    case 'disabilityType':
    case 'disabilityPercentage':
    case 'disabilityIssuingAuthority':
    case 'disabilityCertificateDate':
    case 'disabilityCertificateNumber': {
      if (dis.hasDisability === false) return na('You declared no disability');
      if (dis.hasDisability !== true) return { value: null, valueKind: 'text', missing: 'Disability status is not answered in your profile' };
      if (key === 'disabilityType') return text(dis.type, 'Disability type is not in your profile');
      if (key === 'disabilityPercentage') return num(dis.percentage, 'Disability percentage is not in your profile');
      if (key === 'disabilityIssuingAuthority') return text(dis.issuingAuthority, 'Issuing authority is not in your profile');
      if (key === 'disabilityCertificateDate') return date(dis.certificateDate, 'Certificate date is not in your profile');
      return text(dis.certificateNumber, 'Certificate / UDID number is not in your profile');
    }
    case 'linkedinUrl':
      return text(contact.linkedinUrl, 'No LinkedIn URL in your profile');
    case 'portfolioUrl':
      return text(contact.portfolioUrl, 'No portfolio URL in your profile');

    case 'currentCompany':
      return text(prof.currentCompany, 'Current company is missing from your profile');
    case 'currentDesignation':
      return text(prof.currentDesignation, 'Current designation is missing from your profile');
    case 'currentDepartment':
      return text(prof.currentDepartment, 'Current department is missing from your profile');
    case 'currentIndustry':
      return text(prof.currentIndustry, 'Current industry is missing from your profile');

    case 'typedSignature':
      // A checkbox signature is ticked; a text signature is the legal name.
      return ctx.controlType === 'checkbox'
        ? { value: true, valueKind: 'bool' }
        : text(personal.aadhaarNameConfirmed && personal.aadhaarName ? personal.aadhaarName : personal.fullLegalName, 'Full legal name is missing from your profile');

    case 'servingNotice':
      return yesNo(notice.servingNotice, 'Serving notice (Yes/No) is not answered in your profile');
    case 'noticeStartDate':
      if (notice.servingNotice === false) return na('You are not serving notice');
      return date(notice.noticeStartDate, 'Notice start date is not in your profile');
    case 'noticePeriod':
      return typeof notice.noticePeriodDays === 'number'
        ? { value: notice.noticePeriodDays, valueKind: 'number', optionKind: 'notice' }
        : { value: null, valueKind: 'number', optionKind: 'notice', missing: 'Notice period is not in your profile' };
    case 'lastWorkingDay':
      if (notice.servingNotice === false) return na('You are not serving notice');
      return date(notice.lastWorkingDay, 'Last working day is not confirmed in your profile');
    case 'earliestJoiningDate':
      return date(notice.earliestJoiningDate, 'Earliest joining date is not in your profile');

    case 'experienceMonths':
      return num(prof.totalExperienceMonths, 'Total experience (months) is not in your profile');
    case 'relevantExperienceMonths':
      return num(prof.relevantExperienceMonths, 'Relevant experience (months) is not in your profile');
    case 'totalExperienceYears':
    case 'relevantExperienceYears': {
      const months = key === 'totalExperienceYears' ? prof.totalExperienceMonths : prof.relevantExperienceMonths;
      if (typeof months !== 'number') return { value: null, valueKind: 'number', missing: 'Experience is not in your profile' };
      const years = Math.round((months / 12) * 10) / 10;
      return months % 12 === 0 ? { value: years, valueKind: 'number' } : { value: years, valueKind: 'number', derived: `Converted from ${months} months — confirm the format` };
    }

    case 'fixedAnnualPay':
      return num(comp.currentFixedAnnual, 'Fixed annual pay is not in your profile');
    case 'variablePay':
      return num(comp.currentVariableAnnual, 'Annual variable pay is not in your profile');
    case 'currentCtc':
      return num(comp.currentCtc, 'Current CTC is not in your profile');
    case 'expectedCtc':
      return num(comp.expectedCtc, 'Expected CTC is not in your profile');
    case 'otherBenefits':
      return text(comp.otherBenefits, 'No other benefits in your profile');

    case 'relativeHas':
    case 'relativeCompany':
    case 'relativeName':
    case 'relativeRelationship':
    case 'relativeOtherRelationship':
    case 'relativeDesignation':
      return relativesValue(key, ctx);

    case 'resume':
      return ctx.documents?.resume ? { value: ctx.documents.resume, valueKind: 'file' } : { value: null, valueKind: 'file', missing: 'No resume selected for this application' };
    case 'coverLetter':
      return ctx.documents?.coverLetter ? { value: ctx.documents.coverLetter, valueKind: 'file' } : { value: null, valueKind: 'file', missing: 'No cover letter selected' };
    case 'additionalDocuments': {
      const docs = ctx.documents?.additional || [];
      return docs[i] ? { value: docs[i], valueKind: 'file' } : { value: null, valueKind: 'file', missing: 'No additional document selected' };
    }
    case 'coverLetterText':
      return { value: null, valueKind: 'text', missing: 'Cover letter text is not stored in your profile' };

    case 'workCurrentlyWorking':
    case 'workFromDate':
    case 'workEndDate':
    case 'workCompany':
    case 'workIndustry':
    case 'workDesignation':
    case 'workFunction':
    case 'workCountry':
    case 'workState':
    case 'workCity':
    case 'workSkills': {
      const rec = sortedEmployment(p)[i];
      if (!rec) return { value: null, valueKind: 'text', missing: `No employment record #${i + 1} in your profile`, noRecord: true };
      switch (key) {
        case 'workCurrentlyWorking':
          return { value: Boolean(rec.currentlyWorking), valueKind: 'bool' };
        case 'workFromDate':
          return date(rec.startDate, 'Start date missing in this employment record');
        case 'workEndDate':
          return rec.currentlyWorking ? na('Currently working here') : date(rec.endDate, 'End date missing in this employment record');
        case 'workCompany':
          return text(rec.company, 'Company missing in this employment record');
        case 'workIndustry':
          return text(rec.industry, 'Industry missing in this employment record');
        case 'workDesignation':
          return text(rec.designation, 'Designation missing in this employment record');
        case 'workFunction':
          return text(rec.department, 'Function / department missing in this employment record');
        case 'workCountry':
          return text(rec.country, 'Country missing in this employment record', 'country');
        case 'workState':
          return text(rec.state, 'State missing in this employment record');
        case 'workCity':
          return text(rec.city, 'City missing in this employment record');
        default:
          return text((rec.skills || []).join(', '), 'No skills listed in this employment record');
      }
    }

    case 'language':
    case 'languageVariant':
    case 'languageSpeaking':
    case 'languageReading':
    case 'languageWriting': {
      const rec = (p.languages || [])[i];
      if (!rec) return { value: null, valueKind: 'text', missing: `No language #${i + 1} in your profile`, noRecord: true };
      const v = { language: rec.language, languageVariant: rec.variant, languageSpeaking: rec.speaking, languageReading: rec.reading, languageWriting: rec.writing }[key];
      return text(v, 'Missing in this language record');
    }

    case 'willingToRelocate':
      return yesNo(prefs.willingToRelocate, 'Relocation preference is not confirmed in your profile');
    case 'professionalAchievements':
      return text(add.professionalAchievements, 'No professional achievements in your profile');
    case 'extracurricularAcademicProfessional':
      return text(add.extracurricularAcademicProfessional, 'Not in your profile');
    case 'hobbiesInterests':
      return text(add.hobbiesInterests, 'No hobbies / interests in your profile');

    case 'cadetAssessmentStage':
    case 'cadetFtoName':
    case 'cadetLastAttemptDate':
    case 'cadetAttempts':
    case 'cadetAttemptResult': {
      if (!av.isCadetApplicant) return na('Only for cadet pilot applicants');
      const rec = (av.cadetEvaluations || [])[i];
      if (!rec) return { value: null, valueKind: 'text', missing: `No cadet evaluation record #${i + 1}`, noRecord: true };
      if (key === 'cadetLastAttemptDate') return date(rec.lastAttemptDate, 'Missing');
      if (key === 'cadetAttempts') return num(rec.attempts, 'Missing');
      return text({ cadetAssessmentStage: rec.assessmentStage, cadetFtoName: rec.ftoName, cadetAttemptResult: rec.result }[key], 'Missing');
    }

    case 'aircraftType':
    case 'aircraftName':
    case 'aircraftMtow':
    case 'aircraftCaptainHours':
    case 'aircraftCopilotHours':
    case 'aircraftTotalHours': {
      if (!av.isExperiencedPilot) return na('Only for experienced pilots');
      const rec = (av.aircraft || [])[i];
      if (!rec) return { value: null, valueKind: 'text', missing: `No aircraft record #${i + 1}`, noRecord: true };
      if (key === 'aircraftType') return text(rec.aircraftType, 'Missing');
      if (key === 'aircraftName') return text(rec.aircraftName, 'Missing');
      return num({ aircraftMtow: rec.mtowKg, aircraftCaptainHours: rec.captainHours, aircraftCopilotHours: rec.copilotHours, aircraftTotalHours: rec.totalHours }[key], 'Missing');
    }

    default:
      return { value: null, valueKind: 'text', missing: 'No matching profile value' };
  }
}

module.exports = { resolve, sortedEmployment };
