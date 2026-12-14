// End-to-end: the real unpacked extension (dist/) in Chrome, against the
// local mock portal (IndiGo / SuccessFactors copy), a React form and a page
// of custom dropdowns. Fictional data only; never a real company site.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const h = require('./helpers.cjs');

let portal;
let fixture;
let browser; // { context, sw, extensionId }
let sid;

const appState = (page) => page.textContent('#state').then(JSON.parse);
const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
};

test.before(async () => {
  portal = await h.startPortal(0);
  fixture = await h.fixtureServer();
  ({ sid } = await h.portalSession(portal.url));
  browser = await h.launchWithExtension();
  // A lasting cookie: Chrome drops session cookies when a test closes its last tab.
  await browser.context.addCookies([{ name: 'mp_sid', value: sid, domain: '127.0.0.1', path: '/', expires: Math.floor(Date.now() / 1000) + 3600 }]);
  await h.storage.set(browser.sw, { profile: h.TEST_PROFILE, docs: { resume: h.resumeDoc() }, memory: [], settings: { fillSensitive: true, markFilled: true, relatives: 'no' } });
});

test.after(async () => {
  if (browser) {
    await browser.context.close();
    fs.rmSync(browser.userDataDir, { recursive: true, force: true });
  }
  if (portal) portal.server.close();
  if (fixture) fixture.server.close();
});

test('does nothing on a page until you press Start automation', async () => {
  const page = await browser.context.newPage();
  await page.goto(`${portal.url}/careers/apply/R-1042`);
  await page.waitForTimeout(500);
  assert.equal(await page.$('[data-jm-field]'), null);
  assert.equal(await page.inputValue('#dob'), '');
  await page.close();
});

test('IndiGo-style form: fills profile and sensitive details, marks the rest red / yellow, never submits', async () => {
  const page = await browser.context.newPage();
  await page.goto(`${portal.url}/careers/apply/R-1042`);
  const r = await h.startOn(browser.sw, page);
  assert.equal(r.ok, true);
  assert.equal(r.company, 'IndiGo');

  // profile + sensitive details
  assert.equal(await page.inputValue('#dob'), '14/03/1992');
  assert.equal(await page.$eval('#gender', (e) => e.options[e.selectedIndex].text), 'Female');
  assert.equal(await page.$eval('#maritalStatus', (e) => e.options[e.selectedIndex].text), 'Single');
  assert.equal(await page.inputValue('#aadhaarName'), 'Asha Verma');
  assert.equal(await page.$eval('#pwd', (e) => e.options[e.selectedIndex].text), 'No');
  assert.equal(await page.$eval('#resume', (e) => e.files[0] && e.files[0].name), 'Asha_Verma_Resume.pdf');
  assert.equal(await h.markOf(page, '#dob'), 'bot');
  // "enter NA everywhere" relatives section, answered from the setting
  assert.equal(await page.inputValue('#relName'), 'NA');

  // left for you
  assert.equal(await page.isChecked('#typedSignature'), false, 'declarations are never ticked by the bot');
  assert.equal(await h.markOf(page, '#typedSignature'), 'req');
  assert.equal(await h.markOf(page, '#whyJoin'), 'req');
  assert.equal(await h.markOf(page, '#alternatePhone'), 'opt');
  // not applicable to you: not marked
  assert.equal(await h.markOf(page, '#pwdType'), null);

  // the bar shows the counts
  const counts = await page.locator('jm-bar').evaluate((host) => ({
    filled: Number(host.shadowRoot.querySelector('[data-c="filled"]').textContent),
    required: Number(host.shadowRoot.querySelector('[data-c="required"]').textContent),
  }));
  assert.ok(counts.filled >= 20, `filled ${counts.filled}`);
  assert.ok(counts.required >= 2);

  // opening a collapsed section fills it (salary is sensitive)
  await page.click('#jobspecific button.toggle');
  await until(async () => (await page.inputValue('#fixedPay')) === '1800000');
  assert.equal(await page.inputValue('#fixedPay'), '1800000');
  assert.equal(await page.inputValue('#expectedCtc'), '2600000');
  // "Add" on a repeatable section fills the new block from the profile
  await page.click('#languages [data-add]');
  await until(async () => (await page.$$eval('#languages input', (els) => els.map((e) => e.value))).includes('English'));

  const state = await (await fetch(`${portal.url}/__test/state`)).json();
  assert.equal(state.applications.length, 0, 'the extension never submits');
  await page.close();
});

test('Store new field values to memory, then the next application fills them', async () => {
  const page = await browser.context.newPage();
  await page.goto(`${portal.url}/careers/apply/R-1042`);
  await h.startOn(browser.sw, page);
  await page.fill('#whyJoin', 'I want to build reliable digital products for millions of travellers.');
  await page.selectOption('#passport', { label: 'Yes' });
  await until(async () => (await h.markOf(page, '#whyJoin')) === 'user');

  // the button on the page
  await page.locator('jm-bar').locator('button[data-a="store"]').click();
  const memory = await until(async () => {
    const { memory: m } = await h.storage.get(browser.sw, 'memory');
    return m && m.length >= 2 ? m : null;
  });
  const why = memory.find((m) => m.label === 'Why do you want to join IndiGo?');
  assert.ok(why);
  assert.equal(why.companyScope, 'indigo');
  assert.equal(why.value, 'I want to build reliable digital products for millions of travellers.');
  assert.ok(memory.find((m) => m.label === 'Do you hold a valid Indian passport?' && m.value === 'Yes'));
  assert.equal(memory.some((m) => /signature|resume/i.test(m.label)), false);
  await until(async () => (await h.markOf(page, '#whyJoin')) === 'saved');
  const msg = await page.locator('jm-bar').evaluate((host) => host.shadowRoot.querySelector('[data-m]').textContent);
  assert.match(msg, /Saved 2 new answers to memory/);

  // another job at the same company
  await page.goto(`${portal.url}/careers/apply/R-1077`);
  const r = await h.startOn(browser.sw, page);
  assert.ok(r.totals.fromMemory >= 2);
  assert.equal(await page.inputValue('#whyJoin'), 'I want to build reliable digital products for millions of travellers.');
  assert.equal(await page.$eval('#passport', (e) => e.options[e.selectedIndex].text), 'Yes');
  assert.equal(await h.markOf(page, '#whyJoin'), 'bot');
  const after = (await h.storage.get(browser.sw, 'memory')).memory;
  assert.equal(after.find((m) => m.id === why.id).timesUsed, 1);
  await page.close();
});

test('React form through the popup: fills controlled inputs, a search dropdown and the file; remembers your answers', async () => {
  await h.storage.set(browser.sw, { memory: [] });
  const page = await browser.context.newPage();
  await page.goto(`${fixture.url}/apply`);
  await page.waitForSelector('#firstName');
  const tab = await h.tabId(browser.sw, fixture.url);
  const popup = await browser.context.newPage();
  await popup.goto(`chrome-extension://${browser.extensionId}/popup/popup.html?tabId=${tab}`);
  await popup.click('#start');
  await popup.waitForFunction(() => document.querySelector('#result') && !document.querySelector('#result').hidden);

  let s = await appState(page);
  assert.equal(s.firstName, 'Asha');
  assert.equal(s.email, 'asha.verma@example.com');
  assert.equal(s.github, 'https://github.com/asha-verma-example');
  assert.equal(s.website, 'https://asha.example.dev');
  assert.equal(s.location, 'Vellore, Tamil Nadu, India');
  assert.equal(s.school, 'Example Institute of Technology');
  assert.equal(s.gradYear, '2027');
  assert.equal(s.gender, 'Female', 'sensitive details are filled');
  assert.equal(s.resumeName, 'Asha_Verma_Resume.pdf');
  assert.equal(s.submitted, false);
  for (const sel of ['#degree', '#heard', 'input[name=authorized]']) assert.equal(await h.markOf(page, sel), 'req', sel);
  assert.equal(await h.markOf(page, '#why'), 'opt');
  assert.equal(await popup.textContent('#cRequired'), '3');

  // you answer the new questions on the page, then press Store in the popup
  await page.selectOption('#degree', { label: "Bachelor's Degree" });
  await page.selectOption('#heard', { label: 'Campus placement cell' });
  await page.check('input[name=authorized][value=Yes]');
  await page.waitForTimeout(800);
  await popup.click('#store');
  await popup.waitForFunction(() => /Saved 3 new answers/.test(document.querySelector('#msg').textContent));
  const { memory } = await h.storage.get(browser.sw, 'memory');
  assert.equal(memory.find((m) => m.profileKey === 'degree').value, "Bachelor's Degree");

  // next time: everything is filled
  await page.reload();
  await page.waitForSelector('#firstName');
  await popup.reload();
  await popup.click('#start');
  await popup.waitForFunction(() => document.querySelector('#cRequired').textContent === '0');
  s = await appState(page);
  assert.equal(s.degree, "Bachelor's Degree");
  assert.equal(s.heard, 'Campus placement cell');
  assert.equal(s.authorized, 'Yes');
  assert.equal(s.submitted, false);
  await popup.close();
  await page.close();
});

test('custom dropdowns: the answer you pick is remembered and chosen in the list next time', async () => {
  const page = await browser.context.newPage();
  await page.goto(`${portal.url}/careers/widgets`);
  await h.startOn(browser.sw, page);
  assert.equal(await h.markOf(page, '#lang'), 'req');
  assert.equal(await page.$eval('#loc-styled', (e) => e.getAttribute('data-jm-mark')), 'opt', 'hidden select: the visible box is marked');
  assert.equal(await page.inputValue('#relDesignation'), 'NA');
  assert.equal(await page.inputValue('#avail'), '15/01/2027');

  await page.click('#lang');
  await page.click('#lang-menu li:has-text("Hindi")');
  await until(async () => (await h.markOf(page, '#lang')) === 'user');
  const stored = await h.storeOn(browser.sw, page);
  assert.equal(stored.added, 1);

  await page.reload();
  await h.startOn(browser.sw, page);
  assert.equal((await page.textContent('#lang')).trim(), 'Hindi');
  assert.equal(await h.markOf(page, '#lang'), 'bot');
  await page.close();
});

test('a form inside an iframe from another site is filled, and the bar counts it', async () => {
  await h.storage.set(browser.sw, { memory: [] });
  const page = await browser.context.newPage();
  await page.goto(`${fixture.url}/embed?src=${encodeURIComponent(`${portal.url}/careers/widgets`)}`);
  const frame = await until(async () => page.frames().find((f) => f.url().includes('/careers/widgets')));
  await frame.waitForSelector('#relDesignation');
  const r = await h.startOn(browser.sw, page);
  assert.equal(await frame.inputValue('#relDesignation'), 'NA');
  assert.equal(await frame.inputValue('#avail'), '15/01/2027');
  assert.equal(r.totals.required, 1); // Language, inside the iframe
  const shown = await page.locator('jm-bar').evaluate((host) => host.shadowRoot.querySelector('[data-c="required"]').textContent);
  assert.equal(shown, '1');
  assert.equal(await frame.$('jm-bar'), null, 'one bar, on the main page');
  await page.close();
});

test('with "fill sensitive details" off, those fields are left for you', async () => {
  await h.storage.set(browser.sw, { settings: { fillSensitive: false, markFilled: true, relatives: 'no' } });
  const page = await browser.context.newPage();
  await page.goto(`${fixture.url}/apply`);
  await page.waitForSelector('#firstName');
  await h.startOn(browser.sw, page);
  const s = await appState(page);
  assert.equal(s.firstName, 'Asha');
  assert.equal(s.gender, '');
  assert.equal(await h.markOf(page, '#gender'), 'opt');
  await h.storage.set(browser.sw, { settings: { fillSensitive: true, markFilled: true, relatives: 'no' } });
  await page.close();
});

test('profile page saves what you type and lists remembered answers', async () => {
  const seeded = await browser.sw.evaluate(() => chrome.storage.local.get('memory'));
  await h.storage.set(browser.sw, {
    memory: [...(seeded.memory || []), { id: 'm-test-1', kind: 'FIELD', label: 'How did you hear about this job?', labelKey: 'about hear job', tokens: ['hear', 'about', 'job'], value: 'Campus placement cell', controlType: 'select', companyScope: null, timesUsed: 0 }],
  });
  const page = await browser.context.newPage();
  await page.goto(`chrome-extension://${browser.extensionId}/options/options.html`);
  await page.fill('[data-k="personal.preferredName"]', 'Ash');
  await page.selectOption('[data-k="personal.gender"]', 'Female');
  await until(async () => (await h.storage.get(browser.sw, 'profile')).profile.personal.preferredName === 'Ash');
  const { profile } = await h.storage.get(browser.sw, 'profile');
  assert.equal(profile.personal.firstName, 'Asha', 'other fields are kept');
  const rows = await page.$$eval('#memRows tr', (trs) => trs.map((t) => t.querySelector('.q').textContent));
  assert.ok(rows.includes('How did you hear about this job?'));
  // edit and delete an answer
  const row = page.locator('#memRows tr[data-id="m-test-1"]');
  await row.locator('textarea').fill('Referral');
  await row.locator('textarea').blur();
  await until(async () => (await h.storage.get(browser.sw, 'memory')).memory.find((m) => m.id === 'm-test-1').value === 'Referral');
  await row.locator('[data-del]').click();
  await until(async () => !(await h.storage.get(browser.sw, 'memory')).memory.some((m) => m.id === 'm-test-1'));
  await page.close();
});
