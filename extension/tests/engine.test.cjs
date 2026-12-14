// Unit tests for the engine the extension ships (build/engine.cjs is built
// by `npm test` from the same sources as dist/).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const e = require('../build/engine.cjs');
const { TEST_PROFILE } = require('./helpers.cjs');

const field = (label, controlType = 'text', extra = {}) => ({ jmId: `f${Math.random()}`, label, controlType, required: true, options: [], section: extra.section || 'General', ...extra });

function map(fields, { profile = TEST_PROFILE, memory = [], companyName = null, fillSensitive = true } = {}) {
  e.finalizeFields(fields);
  return e.mapFields(fields, profile, {
    phase: 'APPLICATION',
    adapter: e.resolveAdapter('auto', { host: 'example.com', text: '' }),
    memory: e.memoryStore.forMatching(memory),
    companyName,
    autopilot: { fillSensitive, authorizeSubmission: false },
    relativesDecision: { hasRelative: false, relatives: [] },
    sectionNotes: {},
  });
}

test('extra questions: GitHub is not the website, education and location map to the profile', () => {
  const out = map([
    field('GitHub', 'url'),
    field('Website', 'url'),
    field('Location (City)'),
    field('College Name'),
    field('Degree'),
    field('Branch'),
    field('CGPA'),
    field('Graduation Year'),
    field('Class 12 Percentage'),
    field('10th Percentage'),
    field('Address Line 1'),
    field('Skills', 'textarea'),
  ]);
  const got = Object.fromEntries(out.map(({ field: f, mapping: m }) => [f.label, m.fill && m.fill.text]));
  assert.equal(got.GitHub, 'https://github.com/asha-verma-example');
  assert.equal(got.Website, 'https://asha.example.dev');
  assert.equal(got['Location (City)'], 'Vellore, Tamil Nadu, India');
  assert.equal(got['College Name'], 'Example Institute of Technology');
  assert.equal(got.Degree, 'B.Tech');
  assert.equal(got.Branch, 'Information Technology');
  assert.equal(got.CGPA, '8.6');
  assert.equal(got['Graduation Year'], '2027');
  assert.equal(got['Class 12 Percentage'], '92%');
  assert.equal(got['10th Percentage'], '95%');
  assert.equal(got['Address Line 1'], '12 Example Lane');
  assert.equal(got.Skills, 'Node.js, Express, MongoDB, React');
});

test('sensitive details are filled from the profile when the setting is on, and wait when it is off', () => {
  const labels = () => [
    field('Date of Birth', 'date-text', { placeholder: 'DD/MM/YYYY' }),
    field('Gender', 'select', { options: [{ label: 'Male', value: 'M' }, { label: 'Female', value: 'F' }] }),
    field('Marital Status', 'select', { options: [{ label: 'Single', value: 'S' }, { label: 'Married', value: 'M' }] }),
    field('Are you a person with disability', 'select', { options: [{ label: 'Yes', value: 'Y' }, { label: 'No', value: 'N' }] }),
    field('Fixed Annual Pay (in INR)'),
  ];
  const on = map(labels());
  for (const { field: f, mapping: m } of on) assert.equal(m.plan, 'FILL', `${f.label} should be filled`);
  assert.equal(on[0].mapping.fill.text, '14/03/1992');
  assert.equal(on[1].mapping.fill.option.label, 'Female');
  assert.equal(on[4].mapping.fill.text, '1800000');

  const off = map(labels(), { fillSensitive: false });
  assert.equal(off[0].mapping.plan, 'CONFIRM');
  assert.match(off[0].mapping.reason, /^Sensitive personal detail/);
});

test('graduation month goes into month and date controls as a date', () => {
  const [m] = map([field('Graduation Date', 'month')]);
  assert.equal(m.mapping.fill.text, '2027-05');
});

test('a remembered answer fills the same question, and a company-specific one stays with that company', () => {
  const memory = e.memoryStore.upsertAll([], [
    { label: 'How did you hear about this job?', controlType: 'select', value: 'LinkedIn' },
    { label: 'Why do you want to join IndiGo?', controlType: 'textarea', value: 'Because of the scale of operations.', companyName: 'IndiGo' },
  ]).memory;
  assert.equal(memory[1].companyScope, 'indigo');

  const out = map(
    [
      field('How did you hear about us?', 'select', { options: [{ label: 'Campus', value: 'c' }, { label: 'LinkedIn', value: 'li' }] }),
      field('Why do you want to join IndiGo?', 'textarea'),
    ],
    { memory, companyName: 'IndiGo' }
  );
  assert.equal(out[0].mapping.fill.option.label, 'LinkedIn');
  assert.equal(out[0].mapping.fromMemory, true);
  assert.equal(out[1].mapping.fill.text, 'Because of the scale of operations.');

  const elsewhere = map([field('Why do you want to join IndiGo?', 'textarea')], { memory, companyName: 'Acme Robotics' });
  assert.equal(elsewhere[0].mapping.fromMemory, undefined);
  assert.equal(elsewhere[0].mapping.status, 'NEEDS_USER_INPUT');
});

test('an answer for a profile question the site words differently is reused by its profile key', () => {
  const memory = e.memoryStore.upsertAll([], [{ label: 'Degree', profileKey: 'degree', controlType: 'select', value: "Bachelor's Degree" }]).memory;
  const [m] = map([field('Highest Qualification', 'select', { options: [{ label: "Bachelor's Degree", value: 'b' }, { label: "Master's Degree", value: 'm' }] })], { memory });
  assert.equal(m.mapping.fill.option.label, "Bachelor's Degree");
  assert.equal(m.mapping.fromMemory, true);
});

test('memory: the same question is updated, not duplicated; use is counted', () => {
  let { memory, added } = e.memoryStore.upsertAll([], [{ label: 'Notice period (in days)?', controlType: 'text', value: '30' }]);
  assert.equal(added, 1);
  const r = e.memoryStore.upsertAll(memory, [{ label: 'Notice period (in days)?', controlType: 'text', value: '0' }]);
  assert.equal(r.added, 0);
  assert.equal(r.updated, 1);
  assert.equal(r.memory.length, 1);
  assert.equal(r.memory[0].id, memory[0].id);
  memory = e.memoryStore.markUsed(r.memory, [memory[0].id]);
  assert.equal(memory[0].timesUsed, 1);
  assert.ok(memory[0].lastUsedAt);
});

test('memory never keeps passwords, one-time codes, files, declarations or consent ticks', () => {
  const s = e.memoryStore.storable;
  assert.equal(s({ label: 'Password', controlType: 'password' }), false);
  assert.equal(s({ label: 'Enter the OTP sent to your phone', controlType: 'text' }), false);
  assert.equal(s({ label: 'Captcha', controlType: 'text' }), false);
  assert.equal(s({ label: 'Resume', controlType: 'file' }), false);
  assert.equal(s({ label: 'I agree to the terms and conditions', controlType: 'checkbox' }), false);
  assert.equal(s({ label: 'Typed Signature', controlType: 'checkbox', isDeclaration: true }), false);
  assert.equal(s({ label: 'Company Name (if yes)', controlType: 'text', group: 'relatives' }), false);
  assert.equal(s({ label: 'How did you hear about us?', controlType: 'select' }), true);
  assert.equal(s({ label: 'I am willing to work night shifts', controlType: 'checkbox' }), true);
});

test('company name from common job-site addresses', () => {
  const c = e.company.fromUrl;
  assert.equal(c('https://acme.wd5.myworkdayjobs.com/en-US/External/job/X'), 'Acme');
  assert.equal(c('https://boards.greenhouse.io/acmerobotics/jobs/123'), 'Acmerobotics');
  assert.equal(c('https://jobs.lever.co/acme/abc'), 'Acme');
  assert.equal(c('https://career10.successfactors.com/career?company=InterGlobeP&career_job_req_id=1'), 'InterGlobe');
  assert.equal(c('https://jobs.goindigo.in/job/Gurgaon-Program-Manager-HR/32630344'), 'Goindigo');
  assert.equal(c('https://careers.example.co.in/apply'), 'Example');
  assert.equal(c('http://127.0.0.1:4010/careers/apply/R-1042'), null);
  assert.equal(path.basename(__filename), 'engine.test.cjs');
});
