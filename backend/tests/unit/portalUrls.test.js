// Job links copied from the address bar of a SuccessFactors site carry a
// session token that only works in the browser they came from.
require('../helpers/env');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { cleanJobUrl, sessionErrorPage } = require('../../services/browser/portalUrls');

describe('job links', () => {
  test('a SuccessFactors link with only a session token is refused', () => {
    const c = cleanJobUrl('https://career-in10.hr.cloud.sap/career?_s.crb=jsX2XQZdGvFoZ%252bMsMCxlzX');
    assert.equal(c.sessionOnly, true);
  });

  test('the token is removed from a link that names the job', () => {
    const c = cleanJobUrl('https://career-in10.hr.cloud.sap/career?company=InterGlobe&career_ns=job_listing&career_job_req_id=12345&_s.crb=abc');
    assert.equal(c.sessionOnly, false);
    assert.equal(c.url.toString(), 'https://career-in10.hr.cloud.sap/career?company=InterGlobe&career_ns=job_listing&career_job_req_id=12345');
    assert.equal(cleanJobUrl('https://career5.successfactors.eu/sfcareer/jobreqcareer?jobId=987&company=X&_s.crb=z').sessionOnly, false);
  });

  test('ordinary links are unchanged; ;jsessionid is dropped anywhere', () => {
    assert.equal(cleanJobUrl('https://careers.example.com/job/12345?src=alert').url.toString(), 'https://careers.example.com/job/12345?src=alert');
    assert.equal(cleanJobUrl('https://jobs.example.com/apply;jsessionid=ABC?id=5').url.toString(), 'https://jobs.example.com/apply?id=5');
    assert.equal(cleanJobUrl('https://jobs.example.com/apply;jsessionid=ABC?id=5').sessionOnly, false, 'only SuccessFactors links are refused');
  });

  test("SuccessFactors' expired-page error is recognised", () => {
    assert.equal(sessionErrorPage({ url: 'https://career-in10.hr.cloud.sap/career?_s.crb=x', title: 'Error - SAP SuccessFactors', text: 'The requested operation is not available.' }), true);
    assert.equal(sessionErrorPage({ url: 'https://shop.example.com', title: 'Store', text: 'The requested operation is not available in your region.' }), false);
  });
});
