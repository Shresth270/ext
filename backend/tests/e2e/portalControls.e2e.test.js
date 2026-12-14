// End-to-end: the website shows the portal's real controls, and edits made
// directly on the portal page are synced back.
//  - A custom dropdown (choices appear only when opened) is detected, its
//    choices are read, and a choice is applied.
//  - A styled dropdown with the real <select> hidden behind it: the hidden
//    <select> is used (real options), and setting it updates the styled one.
//  - The portal's placeholder and section note ("enter NA") are captured.
//  - Typing on the portal page updates the field on the website by itself.
require('../helpers/env');
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { useTestDb, closeTestDb } = require('../helpers/db');
const mockPortal = require('../../../mock-portal/server');
const authService = require('../../services/auth/authService');
const history = require('../../services/application/applicationHistoryService');
const sessionManager = require('../../services/browser/sessionManager');
const browserManager = require('../../services/browser/browserManager');
const { detect } = require('../../services/browser/formDetector');
const { fillField, readValue, probeOptions } = require('../../services/browser/formFiller');
const { upsertDetectedFields } = require('../../services/application/workflowContext');
require('../../services/application/applicationWorkflowService'); // starts the live sync
const liveFieldSync = require('../../services/application/liveFieldSync');
const { Application, ApplicationField, HumanAction, LearnedAnswer } = require('../../models');

const until = async (fn, ms = 10000) => {
  const end = Date.now() + ms;
  for (;;) {
    if (await fn()) return true;
    if (Date.now() > end) return false;
    await new Promise((r) => setTimeout(r, 150));
  }
};

describe('portal controls on the website', () => {
  let portal;
  let user;
  let app;
  let page;
  let fields;
  const byLabel = (l) => fields.find((f) => f.label === l);

  before(async () => {
    await useTestDb('e2e_controls');
    portal = await mockPortal.start(0);
    ({ user } = await authService.register({ name: 'Asha Verma', email: 'asha.verma@example.com', password: 'SuperSecret123' }));
    app = await history.create(user._id, { companyName: 'IndiGo', jobTitle: 'Engineer', applicationUrl: `${portal.url}/careers/widgets` });
    await sessionManager.open(app);
    page = sessionManager.getPage(app._id);
    await page.goto(`${portal.url}/careers/widgets`);
    fields = (await detect(page)).fields;
  });
  after(async () => {
    await sessionManager.closeAll();
    await browserManager.shutdown();
    portal.server.close();
    await closeTestDb();
  });

  test('a custom dropdown is recognised and its choices are read by opening it', async () => {
    const lang = byLabel('Language');
    assert.equal(lang.controlType, 'combobox');
    assert.equal(lang.optionsUnknown, true, 'choices are not in the page until it is opened');
    const opts = await probeOptions(page, lang);
    assert.deepEqual(opts.map((o) => o.label), ['English', 'Hindi', 'Marathi']);
    assert.equal(await page.locator('#lang-menu').count(), 0, 'closed again');
    assert.equal(await readValue(page, lang), null, 'nothing chosen by reading');
    await fillField(page, lang, { kind: 'option', option: { label: 'Hindi', value: 'Hindi' } });
    assert.equal(await readValue(page, lang), 'Hindi');
  });

  test('a styled dropdown uses the real <select> hidden behind it', async () => {
    const loc = byLabel('Preferred Location');
    assert.equal(loc.controlType, 'select');
    assert.equal(loc.hiddenControl, true);
    assert.deepEqual(loc.options.map((o) => o.label), ['Delhi', 'Mumbai', 'Bengaluru']);
    assert.equal(fields.filter((f) => /preferred location|no selection/i.test(f.label)).length, 1, 'the styled widget is not a second field');
    await fillField(page, loc, { kind: 'option', option: { label: 'Mumbai', value: 'BOM' } });
    assert.equal(await page.locator('#loc-styled').textContent(), 'Mumbai', 'the styled dropdown shows it too');
  });

  test("the portal's placeholder, section note and length limit are kept", () => {
    assert.equal(byLabel('Available from').placeholder, 'dd/mm/yyyy');
    const des = byLabel('Designation');
    assert.match(des.sectionNote, /enter NA/);
    assert.equal(des.maxLength, 40);
  });

  test('typing on the portal page updates the website by itself', async () => {
    await upsertDetectedFields(app, 'APPLICATION', fields);
    await ApplicationField.updateMany({ application: app._id }, { $set: { status: 'NEEDS_USER_INPUT', reason: 'New question', learnable: true } });
    await Application.updateOne({ _id: app._id }, { $set: { stage: 'MANUAL_INPUT_REQUIRED' } });
    await HumanAction.create({ application: app._id, user: user._id, type: 'MANUAL_FIELDS', stage: 'MANUAL_INPUT_REQUIRED', title: 'x', instructions: 'Complete the fields', status: 'PENDING', payload: { problems: [{ label: 'Designation' }] } });

    // The person types in the portal tab (not through the bot).
    await page.locator('#relDesignation').pressSequentially('NA', { delay: 30 });
    assert.ok(
      await until(async () => (await ApplicationField.findOne({ application: app._id, label: 'Designation' })).status === 'FILLED'),
      'the field was updated without pressing anything'
    );
    await liveFieldSync.idle(app._id);
    const des = await ApplicationField.findOne({ application: app._id, label: 'Designation' });
    assert.equal(des.value, 'NA');
    assert.equal(des.reason, 'Completed by you');
    const step = await HumanAction.findOne({ application: app._id, type: 'MANUAL_FIELDS' }).lean();
    assert.equal(step.payload.problems.some((p) => p.label === 'Designation'), false, 'gone from the attention list');
    assert.ok(await LearnedAnswer.findOne({ user: user._id, label: 'Designation' }), 'remembered for next time');
  });

  test("the bot's own fills are not mistaken for yours", async () => {
    await ApplicationField.updateOne({ application: app._id, label: 'Available from' }, { $set: { status: 'NEEDS_USER_INPUT', userProvided: false } });
    sessionManager.markBotFill(app._id);
    await page.locator('#avail').fill('01/02/2027');
    await new Promise((r) => setTimeout(r, 1500));
    await liveFieldSync.idle(app._id);
    assert.equal((await ApplicationField.findOne({ application: app._id, label: 'Available from' })).status, 'NEEDS_USER_INPUT');
  });
});
