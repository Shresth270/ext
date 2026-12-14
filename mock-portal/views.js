// HTML for the mock portal. Layout and labels follow the screenshots of the
// IndiGo / InterGlobe (SAP SuccessFactors) career site so the automation is
// exercised against realistic markup: table-based registration, a password
// rules box, a pre-ticked marketing checkbox, terms accepted in a dialog, an
// OTP "Passcode" step, collapsible sections, "There are no items in this
// section" + Add blocks, Remove buttons and DD/MM/YYYY date fields.
//
// All sample data is fictional.

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const COUNTRY_CODES = [
  ['IN', 'India (+91)'],
  ['US', 'United States (+1)'],
  ['CA', 'Canada (+1)'],
  ['GB', 'United Kingdom (+44)'],
  ['AE', 'United Arab Emirates (+971)'],
];
const COUNTRIES = ['India', 'United States', 'Canada', 'United Kingdom', 'United Arab Emirates', 'Singapore'];
const STATES = ['Delhi', 'Haryana', 'Karnataka', 'Maharashtra', 'Tamil Nadu', 'Telangana', 'Uttar Pradesh', 'West Bengal'];
const INDUSTRIES = ['Aviation', 'Banking & Financial Services', 'Consulting', 'Information Technology', 'Manufacturing', 'Other'];
const LANGUAGES = ['English', 'Hindi', 'Kannada', 'Marathi', 'Tamil', 'Telugu'];
const PROFICIENCY = ['Basic', 'Intermediate', 'Advanced', 'Native'];

function layout({ title, user, body }) {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<link rel="stylesheet" href="/static/portal.css"></head>
<body>
<header class="topbar"><span class="brand">IndiGo · InterGlobe Group Careers <small>(local mock portal)</small></span>
<nav>${user ? `<span class="who">${esc(user.firstName)}</span> <a href="/careers/my-applications">My Applications</a> <a href="/careers/logout">Sign Out</a>` : '<a href="/careers/login">Sign In</a>'}</nav></header>
<main>${body}</main>
<script src="/static/portal.js"></script>
</body></html>`;
}

function select(name, id, options, { placeholder = 'No Selection', value = '', required = false } = {}) {
  return `<select id="${id}" name="${name}"${required ? ' data-required="1"' : ''}><option value="">${placeholder}</option>${options
    .map((o) => {
      const [v, label] = Array.isArray(o) ? o : [o, o];
      return `<option value="${esc(v)}"${String(value) === String(v) ? ' selected' : ''}>${esc(label)}</option>`;
    })
    .join('')}</select>`;
}

function homePage({ user, jobs }) {
  return layout({
    title: 'Careers',
    user,
    body: `<h1>Open positions</h1><ul class="jobs">${jobs.map((j) => `<li><a href="/careers/job/${j.id}">${esc(j.title)}</a> — ${esc(j.location)}</li>`).join('')}</ul>`,
  });
}

function jobPage({ user, job }) {
  return layout({
    title: job.title,
    user,
    body: `<article class="job"><h1>${esc(job.title)}</h1><p class="meta">${esc(job.location)} · Requisition ${esc(job.id)}</p>
<p>${esc(job.description)}</p>
<a class="btn" role="button" href="/careers/apply/${job.id}">Apply now</a></article>`,
  });
}

function challengePage({ next }) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Security check</title><link rel="stylesheet" href="/static/portal.css"></head>
<body><main class="narrow"><h1>Security check</h1>
<p>Please verify you are human to continue.</p>
<form method="post" action="/careers/verify-human">
<input type="hidden" name="next" value="${esc(next)}">
<label><input type="checkbox" name="human" value="1"> I am human</label>
<p><button type="submit">Continue</button></p>
</form></main></body></html>`;
}

function loginPage({ error, next, email = '' }) {
  return layout({
    title: 'Career Opportunities: Sign In',
    body: `<h1 class="sf-title">Career Opportunities: Sign In</h1>
${error ? `<div class="alert error" role="alert">${esc(error)}</div>` : ''}
<form method="post" action="/careers/login" class="sf-form">
<input type="hidden" name="next" value="${esc(next)}">
<table class="sf-table">
<tr><td class="label"><label for="username">Email Address: <span class="req">*</span></label></td><td><input id="username" name="username" type="email" value="${esc(email)}"></td></tr>
<tr><td class="label"><label for="password">Password: <span class="req">*</span></label></td><td><input id="password" name="password" type="password"></td></tr>
<tr><td></td><td><button type="submit" class="btn">Sign In</button></td></tr>
</table></form>
<p>Not a registered user yet? <a href="/careers/register?next=${encodeURIComponent(next || '')}">Create an account</a></p>`,
  });
}

function registerPage({ error, errors = {}, values = {}, next }) {
  const v = (k) => esc(values[k] || '');
  const fe = (k) => (errors[k] ? `<div class="error">${esc(errors[k])}</div>` : '');
  return layout({
    title: 'Career Opportunities: Create an Account',
    body: `<h1 class="sf-title">Career Opportunities: Create an Account</h1>
<p>Already a registered user? <a href="/careers/login?next=${encodeURIComponent(next || '')}">Please sign in</a> Login credentials are case-sensitive</p>
<p><span class="req">*</span>indicates a required field.</p>
${error ? `<div class="alert error" role="alert">${esc(error)}</div>` : ''}
<form method="post" action="/careers/register" class="sf-form" id="registerForm">
<input type="hidden" name="next" value="${esc(next)}">
<input type="hidden" name="termsAccepted" id="termsAccepted" value="">
<table class="sf-table">
<tr><td class="label"><label for="email">Email Address: <span class="req">*</span></label></td><td><input id="email" name="email" type="email" value="${v('email')}">${fe('email')}</td></tr>
<tr><td class="label"><label for="emailConfirm">Retype Email Address: <span class="req">*</span></label></td><td><input id="emailConfirm" name="emailConfirm" type="email" value="${v('emailConfirm')}">${fe('emailConfirm')}</td></tr>
<tr><td class="label"><label for="password">Choose Password: <span class="req">*</span></label></td><td><input id="password" name="password" type="password" aria-describedby="pwRules"> <button type="button" class="show" data-show="password">Show</button>
<div class="pw-rules" id="pwRules"><ul>
<li>Password must be at least 8 characters long.</li>
<li>Password must not be longer than 18 characters.</li>
<li>Password must contain at least one upper case and one lower case letter.</li>
<li>Password must contain at least one number or punctuation character.</li>
<li>Password must not contain space or unicode characters.</li>
</ul></div>${fe('password')}</td></tr>
<tr><td class="label"><label for="passwordConfirm">Retype Password: <span class="req">*</span></label></td><td><input id="passwordConfirm" name="passwordConfirm" type="password"> <button type="button" class="show" data-show="passwordConfirm">Show</button>${fe('passwordConfirm')}</td></tr>
<tr><td class="label"><label for="firstName">First Name: <span class="req">*</span></label></td><td><input id="firstName" name="firstName" value="${v('firstName')}">${fe('firstName')}</td></tr>
<tr><td class="label"><label for="lastName">Last Name: <span class="req">*</span></label></td><td><input id="lastName" name="lastName" value="${v('lastName')}">${fe('lastName')}</td></tr>
<tr><td class="label"><label for="countryCode">Country/Region Code:<span class="req">*</span></label></td><td>${select('countryCode', 'countryCode', COUNTRY_CODES, { placeholder: '- Select -', value: values.countryCode })}${fe('countryCode')}</td></tr>
<tr><td class="label"><label for="phone">Phone Number:<span class="req">*</span></label></td><td><input id="phone" name="phone" type="tel" value="${v('phone')}">${fe('phone')}</td></tr>
<tr><td class="label"><label for="residence">Country/Region of Residence:<span class="req">*</span></label></td><td>${select('residence', 'residence', COUNTRIES, { placeholder: '- Select -', value: values.residence })}${fe('residence')}</td></tr>
<tr><td class="label">Make My Profile Visible to:<span class="req">*</span></td><td>
<div><input type="radio" id="vis1" name="visibility" value="WORLD"><label for="vis1">Any company recruiter worldwide</label></div>
<div><input type="radio" id="vis2" name="visibility" value="COUNTRY"><label for="vis2">Any company recruiter in my country/region of residence</label></div>
<div><input type="radio" id="vis3" name="visibility" value="APPLIED"><label for="vis3">Only recruiters managing jobs I apply to</label></div>${fe('visibility')}</td></tr>
<tr><td class="label">Notification:</td><td>
<div><input type="checkbox" id="jobAlerts" name="jobAlerts" value="1"><label for="jobAlerts">Receive new job posting notifications</label></div>
<div><input type="checkbox" id="careerUpdates" name="careerUpdates" value="1" checked><label for="careerUpdates">Hear more about career opportunities</label></div></td></tr>
<tr><td class="label">Terms of Use:<span class="req">*</span></td><td><a href="#" id="termsLink">Read and accept the data privacy statement.</a> <span id="termsState"></span>${fe('terms')}</td></tr>
<tr><td></td><td><button type="submit" class="btn">Create Account</button></td></tr>
</table></form>
<div class="dialog" role="dialog" aria-modal="true" aria-labelledby="dpTitle" id="termsDialog" hidden>
<h2 id="dpTitle">Data Privacy Statement</h2>
<p>This is a sample privacy statement for the local test portal. Your data is processed for recruitment purposes only.</p>
<p><button type="button" id="termsAccept">Accept</button> <button type="button" id="termsDecline">Decline</button></p>
</div>`,
  });
}

function otpPage({ email, error, next }) {
  return layout({
    title: 'Career Opportunities: Create an Account',
    body: `<h1 class="sf-title">Career Opportunities: Create an Account</h1>
<p>Already a registered user? <a href="/careers/login?next=${encodeURIComponent(next || '')}">Please sign in</a></p>
<p><span class="req">*</span>indicates a required field.</p>
${error ? `<div class="alert error" role="alert">${esc(error)}</div>` : ''}
<form method="post" action="/careers/register/verify" class="sf-form">
<input type="hidden" name="email" value="${esc(email)}"><input type="hidden" name="next" value="${esc(next)}">
<table class="sf-table">
<tr><td class="label">Email Address:</td><td>${esc(email)}<p class="small">We have sent a one-time password to your email address. If you do not find this email in your primary inbox, please check your spam or bulk email folders.</p></td></tr>
<tr><td class="label"><label for="passcode"><span class="req">*</span>Passcode:</label></td><td><input id="passcode" name="passcode" type="password" autocomplete="off"> <button type="button" class="show" data-show="passcode">Show</button></td></tr>
<tr><td></td><td><button type="submit" class="btn">Continue</button> <span class="small">You can request for a new passcode in 01:57 minutes.</span></td></tr>
</table></form>`,
  });
}

// ---------------------------------------------------------------- application form

const sec = (id, title, inner, { collapsed = false } = {}) => `<section class="sf-section${collapsed ? ' collapsed' : ''}" id="${id}">
<h2 class="sf-bar"><button type="button" class="toggle" aria-label="Toggle section">⌄</button> ${esc(title)}</h2>
<div class="sf-body">${inner}</div></section>`;

const sub = (title) => `<h3 class="sf-sub">${esc(title)}</h3>`;
const req = '<span class="req">*</span> ';
const field = (id, label, control, required) => `<div class="field"><label for="${id}">${required ? req : ''}${esc(label)}</label>${control}</div>`;
const text = (id, label, { required = false, value = '' } = {}) => field(id, label, `<input id="${id}" name="${id}" value="${esc(value)}">`, required);
const date = (id, label, { required = false } = {}) => field(id, label, `<input id="${id}" name="${id}" placeholder="DD/MM/YYYY" class="date"> <span class="cal" aria-hidden="true">📅</span>`, required);
const sel = (id, label, options, { required = false, value = '' } = {}) => field(id, label, select(id, id, options, { value }), required);

// Templates for repeatable blocks; `__i__` is replaced by the block index.
const TEMPLATES = {
  work: `<div class="block" data-block="work">
<div class="grid">
${sel('work___i___current', 'Currently Working', ['Yes', 'No'], { required: true })}
${date('work___i___from', 'From Date', { required: true })}
${date('work___i___to', 'End Date')}
${text('work___i___company', 'Company Name', { required: true })}
${sel('work___i___industry', 'Industry', INDUSTRIES, { required: true })}
${text('work___i___designation', 'Designation', { required: true })}
${text('work___i___function', 'Function / Department', { required: true })}
${sel('work___i___country', 'Country/Region', COUNTRIES, { required: true })}
${sel('work___i___state', 'State', STATES, { required: true })}
${text('work___i___city', 'City', { required: true })}
${text('work___i___skills', 'Skills')}
</div><button type="button" class="remove">🗑 Remove</button></div>`,
  language: `<div class="block" data-block="language"><div class="grid">
${sel('lang___i___language', 'Language', LANGUAGES, { required: true })}
${sel('lang___i___variant', 'Language Variant', ['Standard', 'Regional'])}
${sel('lang___i___speaking', 'Speaking Proficiency', PROFICIENCY, { required: true })}
${sel('lang___i___reading', 'Reading Proficiency', PROFICIENCY, { required: true })}
${sel('lang___i___writing', 'Writing Proficiency', PROFICIENCY, { required: true })}
</div><button type="button" class="remove">🗑 Remove</button></div>`,
  mobility: `<div class="block" data-block="mobility"><div class="grid">
${sel('mobility___i___relocate', 'Willing to Relocate', ['Yes', 'No'], { required: true })}
</div><button type="button" class="remove">🗑 Remove</button></div>`,
  achievements: `<div class="block" data-block="achievements"><div class="grid">
${text('ach___i___professional', 'Professional Achievements')}
${text('ach___i___academic', 'Extra Curricular Activities Details of Academic & Professional Experience')}
${text('ach___i___hobbies', 'Extra Curricular Acitivities / Hobbies / Interest')}
</div><button type="button" class="remove">🗑 Remove</button></div>`,
  education: `<div class="block" data-block="education"><div class="grid">
${text('edu___i___degree', 'Degree', { required: true })}
${text('edu___i___institute', 'Institute', { required: true })}
</div><button type="button" class="remove">🗑 Remove</button></div>`,
  fresher: `<div class="block" data-block="fresher"><div class="grid">
${text('fresher___i___college', 'College Name', { required: true })}
</div><button type="button" class="remove">🗑 Remove</button></div>`,
  cadet: `<div class="block" data-block="cadet"><div class="grid">
${sel('cadet___i___stage', 'Assessment Stage', ['Written Test', 'Interview', 'Simulator'])}
${sel('cadet___i___fto', 'FTO Name', ['Sample Flying Academy', 'Example Aviation School'])}
${date('cadet___i___lastDate', 'Last Attempt Date')}
${text('cadet___i___attempts', 'No. Of Attempts')}
${sel('cadet___i___result', 'Attempt Result', ['Cleared', 'Not Cleared'])}
</div><button type="button" class="remove">🗑 Remove</button></div>`,
  aircraft: `<div class="block" data-block="aircraft"><div class="grid">
${sel('aircraft___i___type', 'Type Of Aircraft', ['Jet', 'Turboprop', 'Piston'], { required: true })}
${text('aircraft___i___name', 'Aircraft Name', { required: true })}
${text('aircraft___i___mtow', 'MTOW (kgs)', { required: true })}
${text('aircraft___i___captain', 'Captain (hrs)', { required: true })}
${text('aircraft___i___copilot', 'Co-pilot (hrs)', { required: true })}
${text('aircraft___i___total', 'Total(hrs)', { required: true })}
</div><button type="button" class="remove">🗑 Remove</button></div>`,
};

function repeatable(name, { note = '', startWith = 0 } = {}) {
  const blocks = Array.from({ length: startWith }, (_, i) => TEMPLATES[name].replace(/__i__/g, String(i))).join('');
  return `${note ? `<p class="note">${note}</p>` : ''}
<div class="blocks" data-blocks="${name}" data-next="${startWith}">${blocks || '<p class="empty"><em>There are no items in this section.</em></p>'}</div>
<button type="button" class="add" data-add="${name}"><span class="icon" aria-hidden="true">⊕</span> Add</button>
<template id="tpl-${name}">${TEMPLATES[name]}</template>`;
}

function applyPage({ user, job, error, errors = [] }) {
  const p = user.profile || {};
  return layout({
    title: `Apply: ${job.title}`,
    user,
    body: `<h1>${esc(job.title)}</h1>
<p>Your Recruiting Team</p>
${error ? `<div class="alert error" role="alert">${esc(error)}<ul>${errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></div>` : ''}
<p class="expand-links"><button type="button" id="expandAll">+ Expand all sections</button> <button type="button" id="collapseAll">− Collapse all sections</button></p>
<form method="post" action="/careers/apply/${job.id}" enctype="multipart/form-data" id="applyForm">
${sec(
  'docs',
  'My Documents',
  `<p class="note">Accepted file types: DOCX, PDF, Image and Text (MSG, PPT and XLS file types are not accepted for CVs or cover letters)</p>
<div class="tiles">
<div class="field tile"><label for="resume">${req}Resume/CV</label><div class="tile-box">Upload a CV <button type="button" class="pick" data-pick="resume" aria-label="Upload a CV">+</button></div><input type="file" id="resume" name="resume" accept=".docx,.pdf,.txt,.png,.jpg,.jpeg" class="vh"><span class="filename" data-for="resume"></span></div>
<div class="field tile"><label for="coverLetter">Cover Letter</label><div class="tile-box">Attach a Cover Letter <button type="button" class="pick" data-pick="coverLetter" aria-label="Attach a Cover Letter">+</button></div><input type="file" id="coverLetter" name="coverLetter" accept=".docx,.pdf,.txt" class="vh"><span class="filename" data-for="coverLetter"></span></div>
</div>
<div class="field tile"><label for="additional">Additional Documents</label><div class="tile-box">Add a Document <button type="button" class="pick" data-pick="additional" aria-label="Add a Document">+</button></div><input type="file" id="additional" name="additional" class="vh"><span class="filename" data-for="additional"></span></div>`
)}
${sec(
  'personal',
  'Personal Information',
  `<p class="note">Please complete your personal information.</p>
<div class="grid">
${text('firstName', 'First Name', { required: true, value: user.firstName })}
${text('middleName', 'Middle Name')}
${text('lastName', 'Last Name', { required: true, value: user.lastName })}
${sel('country', 'Country/Region', COUNTRIES, { required: true, value: user.residence })}
${sel('state', 'State / Province', STATES, { required: true })}
${text('city', 'City', { required: true })}
${text('postalCode', 'Postal Code', { required: true })}
${text('primaryPhone', 'Primary Phone', { required: true, value: user.phone })}
${sel('phoneCountryCode', 'Country Code', ['+91', '+1', '+44', '+971'], { required: true })}
${text('alternatePhone', 'Alternate Phone')}
${text('email', 'Email', { required: true, value: user.email })}
${text('currentCompany', 'Current Company', { required: true })}
${text('currentDesignation', 'Current Designation')}
${sel('salutation', 'Salutation', ['Mr.', 'Ms.', 'Mrs.', 'Dr.'], { required: true })}
${date('dob', 'Date Of Birth', { required: true })}
${sel('gender', 'Gender', ['Male', 'Female', 'Non-binary', 'Prefer not to say'], { required: true })}
${sel('disabilityStatus', 'Disability Status', ['Yes', 'No'], { required: true })}
${sel('maritalStatus', 'Marital Status', ['Single', 'Married', 'Divorced', 'Widowed'])}
${sel('nationality', 'Nationality', ['Indian', 'Other'], { required: true })}
${sel('careerBreak', 'Are you a woman professional looking to restart your journey after taking a career break?', ['Yes', 'No'])}
</div>
${sub('Persons with disabilities status')}
<div class="grid">
${sel('pwd', 'Are you a person with disability', ['Yes', 'No'], { required: true })}
${sel('pwdType', 'Type of Disability', ['Locomotor', 'Visual', 'Hearing', 'Other'])}
${text('pwdPercent', 'Percentage of Disability')}
${text('pwdAuthority', 'Issuing Authority')}
${date('pwdCertDate', 'Certificate Date')}
${text('pwdCertNo', 'Certificate Number or UDID Number')}
</div>
${sub('STATEMENT OF AGREEMENT')}
<h4 class="sf-sub2">ACKNOWLEDGEMENT</h4>
<p class="declaration">I certify that I have read and understand the applicant instructions on page one of this application and that the answers given by me to the forgoing questions and statements made by me are complete and accurate to the best of my knowledge and belief. I understand that any false information, omission, or misrepresentations of facts called for in this application, whether on this document or not, may result in rejection of my application or discharge at any time during my employment. I authorize the company and/or its agents, including consumer reporting bureaus, to verify any of this information.</p>
<div class="grid">
<div class="field"><input type="checkbox" id="typedSignature" name="typedSignature" value="1"><label for="typedSignature">${req}Typed Signature</label></div>
${text('aadhaarName', 'Candidate Full Name as per Aadhaar', { required: true })}
</div>
${sub('ADDITIONAL QUESTIONNAIRE')}
<div class="grid">
<div class="field"><label for="whyJoin">${req}Why do you want to join IndiGo?</label><textarea id="whyJoin" name="whyJoin" rows="3"></textarea></div>
${sel('passport', 'Do you hold a valid Indian passport?', ['Yes', 'No'])}
<div class="field" id="passportExpiryWrap" hidden><label for="passportExpiry">Passport expiry date</label><input id="passportExpiry" name="passportExpiry" placeholder="DD/MM/YYYY"></div>
</div>`
)}
${sec(
  'jobspecific',
  'Job-Specific Information',
  `${sub('Application Information')}
<div class="grid">
${sel('servingNotice', 'Are you serving notice period (Yes/No)?', ['Yes', 'No'])}
${sel('noticePeriod', 'Notice Period', ['Immediate', '15 Days', '30 Days', '60 Days', '90 Days'])}
${date('noticeSince', 'Serving Notice Since')}
${date('lastWorkingDay', 'If yes, mention the last working day?')}
${text('experienceMonths', 'Experience (in months)')}
</div>
${sub('Compensation Information')}
<div class="grid">
${text('fixedPay', 'Fixed Annual Pay (in INR)', { required: true })}
${text('variablePay', 'Annual Variable Pay (in INR)', { required: true })}
${text('expectedCtc', 'Expected CTC (in INR)')}
${text('otherBenefit', 'Any other benefit')}
</div>`,
  { collapsed: true }
)}
${sec(
  'relatives',
  'Relatives Working',
  `<p class="note">If no information is there pertaining to relatives then please provide value "NA" everywhere in this section</p>
<div class="grid">
${text('relHas', 'Do you have any relative working at IndiGo/InterGlobe Group companies?', { required: true })}
${text('relCompany', 'Company Name (if yes)', { required: true })}
${text('relName', 'Name of relative', { required: true })}
${sel('relRelationship', 'Relationship', ['Father', 'Mother', 'Spouse', 'Sibling', 'Son', 'Daughter', 'Other', 'NA'], { required: true })}
${text('relOther', 'Other Relationship (Please specify the relationship if it is not available in the Relationship field)')}
${text('relDesignation', 'Designation', { required: true })}
</div>`
)}
${sec('fresher', 'Fresher', repeatable('fresher'))}
${sec('work', 'Work Experience', repeatable('work', { note: 'If no information is there pertaining to work experience then please remove the section by clicking on the remove / delete icon at the bottom of section' }))}
${sec('education', 'Formal Education', repeatable('education'))}
${sec('languages', 'Language Skills', repeatable('language'))}
${sec('mobility', 'Geographic Mobility', repeatable('mobility'))}
${sec('achievements', 'Professional Achievements & Extra Curricular', repeatable('achievements'))}
${sec('cadet', 'IndiGo Cadet Pilot Program Evaluation History:', repeatable('cadet', { note: 'Only applicable for Cadets', startWith: 1 }))}
${sec('aircraft', 'Aircraft wise Details of Flying experience other than A320/ATR72-600', repeatable('aircraft', { note: 'Only applicable for Experienced Pilots (Rated/ Non-Rated/ Miitary). Please click on "Add" button to add information in this section.', startWith: 1 }))}
<p class="submit-row"><button type="submit" class="btn">Submit Application</button></p>
</form>`,
  });
}

function confirmationPage({ user, job, reference }) {
  return layout({
    title: 'Application submitted',
    user,
    body: `<h1>Thank you for applying!</h1>
<p>Your application for <strong>${esc(job.title)}</strong> has been submitted successfully.</p>
<p>Application reference number: <strong>${esc(reference)}</strong></p>
<p><a href="/careers/my-applications">View my applications</a></p>`,
  });
}

function alreadyAppliedPage({ user, job }) {
  return layout({
    title: 'Already applied',
    user,
    body: `<h1>${esc(job.title)}</h1><div class="alert" role="alert">You have already applied for this job.</div><p><a href="/careers/my-applications">View my applications</a></p>`,
  });
}

function myApplicationsPage({ user, apps }) {
  return layout({
    title: 'My Applications',
    user,
    body: `<h1>My Applications</h1><table class="list"><tr><th>Job</th><th>Reference</th><th>Submitted</th></tr>${apps
      .map((a) => `<tr><td>${esc(a.jobTitle)}</td><td>${esc(a.reference)}</td><td>${esc(a.submittedAt)}</td></tr>`)
      .join('')}</table>`,
  });
}

// A generic account provider refusing a sign-in from an automated browser
// (the kind of page Google shows). Used to test that the bot stops cleanly.
function ssoRejectedPage() {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Sign in - Example ID</title></head>
<body style="font-family:sans-serif"><main style="max-width:420px;margin:80px auto;border:1px solid #ddd;padding:32px">
<p>Example ID</p><h1>Couldn't sign you in</h1>
<p>This browser or app may not be secure.</p>
<p>Try using a different browser. If you're already using a supported browser, you can try again to sign in.</p>
<button type="button">Try again</button></main></body></html>`;
}

// SuccessFactors' page for an expired / foreign session token.
function sfExpiredPage() {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Error - SAP SuccessFactors</title></head>
<body style="font-family:sans-serif"><main style="max-width:520px;margin:80px auto;border:1px solid #ddd;padding:32px">
<p>SAP SuccessFactors</p><h2>System Information</h2><p>Request: /career</p>
<p><strong>The requested operation is not available.</strong></p><p>Please try again or contact your administrator.</p></main></body></html>`;
}

// Controls real portals use (tests): a custom dropdown whose choices only
// appear when opened, a styled dropdown with the real <select> hidden behind
// it, a section that asks for "NA", and a date placeholder.
function widgetsPage() {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Widgets - Apply</title><style>
  body{font-family:sans-serif;max-width:720px;margin:24px auto} .f{margin:14px 0} label{display:block;font-weight:600;margin-bottom:4px}
  .dd{border:1px solid #888;padding:6px 10px;width:240px;cursor:pointer;background:#fff} .menu{position:absolute;background:#fff;border:1px solid #888;list-style:none;margin:0;padding:0;width:262px}
  .menu li{padding:6px 10px;cursor:pointer} .menu li:hover{background:#eef} .styled{border:1px solid #888;padding:6px 10px;width:240px;background:#f8f8f8}
  </style></head><body>
<h2>General</h2>
<div class="f"><label id="lang-l">Language *</label>
  <div id="lang" class="dd" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-labelledby="lang-l" tabindex="0" aria-required="true">Select</div></div>
<div class="f"><label for="loc">Preferred Location</label>
  <select id="loc" name="loc" style="display:none"><option value="">No Selection</option><option value="DEL">Delhi</option><option value="BOM">Mumbai</option><option value="BLR">Bengaluru</option></select>
  <div class="styled" id="loc-styled">No Selection</div></div>
<div class="f"><label for="avail">Available from</label><input id="avail" name="avail" placeholder="dd/mm/yyyy"></div>
<h2>Relatives working in InterGlobe Group</h2>
<p>If you do not have relatives working in the group, enter NA in every field below.</p>
<div class="f"><label for="relDesignation">Designation *</label><input id="relDesignation" name="relDesignation" maxlength="40" required></div>
<script>
  const dd = document.getElementById('lang');
  let menu = null;
  const close = () => { if (menu) { menu.remove(); menu = null; dd.setAttribute('aria-expanded','false'); } };
  dd.addEventListener('click', () => {
    if (menu) return close();
    menu = document.createElement('ul'); menu.className = 'menu'; menu.id = 'lang-menu'; menu.setAttribute('role','listbox');
    for (const t of ['English','Hindi','Marathi']) { const li = document.createElement('li'); li.setAttribute('role','option'); li.textContent = t;
      li.addEventListener('click', (e) => { e.stopPropagation(); dd.textContent = t; dd.dispatchEvent(new Event('change', { bubbles: true })); close(); }); menu.appendChild(li); }
    const r = dd.getBoundingClientRect(); menu.style.left = r.left + 'px'; menu.style.top = (r.bottom + window.scrollY) + 'px';
    document.body.appendChild(menu); dd.setAttribute('aria-controls','lang-menu'); dd.setAttribute('aria-expanded','true');
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  const loc = document.getElementById('loc');
  loc.addEventListener('change', () => { document.getElementById('loc-styled').textContent = loc.options[loc.selectedIndex].text; });
</script></body></html>`;
}

module.exports = { widgetsPage, sfExpiredPage, ssoRejectedPage, homePage, jobPage, challengePage, loginPage, registerPage, otpPage, applyPage, confirmationPage, alreadyAppliedPage, myApplicationsPage, COUNTRY_CODES };
