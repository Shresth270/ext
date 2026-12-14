// A local, controlled career portal for testing Job Maxxxing safely.
// Copies the flow of the IndiGo / InterGlobe (SuccessFactors) site:
//   job page -> Apply now -> Sign in / Create an account -> Passcode (OTP)
//   -> long application form -> confirmation with a reference number.
// Optional "?challenge=1" on a job URL shows a "verify you are human" page
// to exercise the human-handoff flow (this mock challenge is trivial; real
// CAPTCHAs are never solved by the automation).
//
// Test-only endpoints under /__test expose the in-memory state (inbox with
// passcodes, submitted applications). Everything is in memory and resets on
// restart. Never deploy this.
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const views = require('./views');

function createPortal() {
  const state = {
    users: new Map(), // email -> user
    pending: new Map(), // email -> { user, passcode }
    sessions: new Map(), // sid -> email
    applications: [], // submitted
    inbox: [], // { to, subject, body, at }
    humanVerified: new Set(), // sid
    seq: 1000,
  };
  const jobs = [
    { id: 'R-1042', title: 'Senior Software Engineer - Digital', location: 'Gurugram, Haryana', description: 'Build and run customer-facing digital products for a large airline.' },
    { id: 'R-1077', title: 'Data Analyst - Revenue Management', location: 'Gurugram, Haryana', description: 'Analyse demand and pricing data.' },
  ];

  const app = express();
  app.disable('x-powered-by');
  app.use(express.urlencoded({ extended: false }));
  app.use('/static', express.static(path.join(__dirname, 'public')));
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

  const sidOf = (req) => (String(req.headers.cookie || '').match(/(?:^|;\s*)mp_sid=([a-f0-9]+)/) || [])[1];
  const ensureSid = (req, res) => {
    let sid = sidOf(req);
    if (!sid) {
      sid = crypto.randomBytes(16).toString('hex');
      res.setHeader('Set-Cookie', `mp_sid=${sid}; Path=/; HttpOnly; SameSite=Lax`);
    }
    return sid;
  };
  const currentUser = (req) => {
    const email = state.sessions.get(sidOf(req));
    return email ? state.users.get(email) : null;
  };
  const jobById = (id) => jobs.find((j) => j.id === id);

  app.get('/', (req, res) => res.send(views.homePage({ user: currentUser(req), jobs })));

  app.get('/careers/job/:id', (req, res) => {
    const sid = ensureSid(req, res);
    const job = jobById(req.params.id);
    if (!job) return res.status(404).send('Not found');
    if (req.query.challenge === '1' && !state.humanVerified.has(sid)) {
      return res.send(views.challengePage({ next: req.originalUrl }));
    }
    return res.send(views.jobPage({ user: currentUser(req), job }));
  });

  app.post('/careers/verify-human', (req, res) => {
    const sid = ensureSid(req, res);
    if (req.body.human === '1') state.humanVerified.add(sid);
    const next = String(req.body.next || '/');
    res.redirect(next.startsWith('/') ? next : '/');
  });

  // ------------------------------------------------ sign in / out
  app.get('/careers/login', (req, res) => {
    ensureSid(req, res);
    res.send(views.loginPage({ next: req.query.next || '' }));
  });

  app.post('/careers/login', (req, res) => {
    const sid = ensureSid(req, res);
    const email = String(req.body.username || '').trim().toLowerCase();
    const user = state.users.get(email);
    const next = String(req.body.next || '');
    if (!user || user.password !== req.body.password) {
      return res.status(401).send(views.loginPage({ error: 'The email address or password is incorrect.', next, email }));
    }
    state.sessions.set(sid, email);
    return res.redirect(next.startsWith('/') ? next : '/');
  });

  app.get('/careers/logout', (req, res) => {
    state.sessions.delete(sidOf(req));
    res.redirect('/');
  });

  // ------------------------------------------------ registration + passcode
  // An account provider that refuses automated browsers (tests the clean stop).
  app.get('/sso/rejected', (_req, res) => res.send(views.ssoRejectedPage()));
  // SuccessFactors' expired-page error (tests the recovery).
  app.get('/sf/expired', (_req, res) => res.send(views.sfExpiredPage()));
  // Controls real portals use (custom / styled dropdowns, NA notes).
  app.get('/careers/widgets', (_req, res) => res.send(views.widgetsPage()));

  app.get('/careers/register', (req, res) => {
    ensureSid(req, res);
    res.send(views.registerPage({ next: req.query.next || '' }));
  });

  app.post('/careers/register', (req, res) => {
    ensureSid(req, res);
    const b = req.body;
    const values = { ...b };
    delete values.password;
    delete values.passwordConfirm;
    const errors = {};
    const email = String(b.email || '').trim().toLowerCase();
    for (const k of ['email', 'emailConfirm', 'password', 'passwordConfirm', 'firstName', 'lastName', 'countryCode', 'phone', 'residence', 'visibility']) {
      if (!String(b[k] || '').trim()) errors[k] = 'This field is required.';
    }
    if (!errors.emailConfirm && email !== String(b.emailConfirm || '').trim().toLowerCase()) errors.emailConfirm = 'Email addresses do not match.';
    const pw = String(b.password || '');
    const pwOk = pw.length >= 8 && pw.length <= 18 && /[A-Z]/.test(pw) && /[a-z]/.test(pw) && /[\d\p{P}]/u.test(pw) && !/\s/.test(pw) && /^[\x20-\x7E]*$/.test(pw);
    if (pw && !pwOk) errors.password = 'Password does not meet the requirements.';
    if (!errors.passwordConfirm && pw !== b.passwordConfirm) errors.passwordConfirm = 'Passwords do not match.';
    if (b.termsAccepted !== 'yes') errors.terms = 'You must accept the data privacy statement.';
    if (state.users.has(email)) {
      return res.status(409).send(views.registerPage({ error: 'An account with this email address already exists. Please sign in.', values, next: b.next }));
    }
    if (Object.keys(errors).length) {
      return res.status(400).send(views.registerPage({ error: 'Please correct the highlighted fields.', errors, values, next: b.next }));
    }
    const passcode = String(crypto.randomInt(100000, 999999));
    state.pending.set(email, {
      passcode,
      user: {
        email,
        password: pw,
        firstName: b.firstName.trim(),
        lastName: b.lastName.trim(),
        countryCode: b.countryCode,
        phone: b.phone,
        residence: b.residence,
        visibility: b.visibility,
        jobAlerts: b.jobAlerts === '1',
        careerUpdates: b.careerUpdates === '1',
        termsAccepted: true,
      },
    });
    state.inbox.push({ to: email, subject: 'Your one-time passcode', body: `Your passcode is ${passcode}`, passcode, at: new Date().toISOString() });
    return res.send(views.otpPage({ email, next: b.next }));
  });

  app.post('/careers/register/verify', (req, res) => {
    const sid = ensureSid(req, res);
    const email = String(req.body.email || '').toLowerCase();
    const pending = state.pending.get(email);
    if (!pending || pending.passcode !== String(req.body.passcode || '').trim()) {
      return res.status(400).send(views.otpPage({ email, next: req.body.next, error: 'The passcode is incorrect. Please try again.' }));
    }
    state.pending.delete(email);
    state.users.set(email, pending.user);
    state.sessions.set(sid, email);
    const next = String(req.body.next || '');
    return res.redirect(next.startsWith('/') ? next : '/');
  });

  // ------------------------------------------------ application
  app.get('/careers/apply/:id', (req, res) => {
    const user = currentUser(req);
    const job = jobById(req.params.id);
    if (!job) return res.status(404).send('Not found');
    if (!user) return res.redirect(`/careers/login?next=${encodeURIComponent(req.originalUrl)}`);
    if (state.applications.some((a) => a.email === user.email && a.jobId === job.id)) return res.send(views.alreadyAppliedPage({ user, job }));
    return res.send(views.applyPage({ user, job }));
  });

  const fileFields = upload.fields([
    { name: 'resume', maxCount: 1 },
    { name: 'coverLetter', maxCount: 1 },
    { name: 'additional', maxCount: 1 },
  ]);

  app.post('/careers/apply/:id', fileFields, (req, res) => {
    const user = currentUser(req);
    const job = jobById(req.params.id);
    if (!user || !job) return res.status(401).send('Sign in first');
    const b = req.body;
    const errors = [];
    const requiredTop = ['firstName', 'lastName', 'country', 'state', 'city', 'postalCode', 'primaryPhone', 'phoneCountryCode', 'email', 'currentCompany', 'salutation', 'dob', 'gender', 'disabilityStatus', 'nationality', 'pwd', 'aadhaarName', 'whyJoin', 'fixedPay', 'variablePay', 'relHas', 'relCompany', 'relName', 'relRelationship', 'relDesignation'];
    for (const k of requiredTop) if (!String(b[k] || '').trim()) errors.push(`${k} is required`);
    if (b.typedSignature !== '1') errors.push('Typed Signature is required');
    if (!req.files?.resume?.[0]) errors.push('Resume/CV is required');
    // Required fields inside repeatable blocks
    for (const [k, v] of Object.entries(b)) {
      if (/^(work_\d+_(current|from|company|industry|designation|function|country|state|city)|lang_\d+_(language|speaking|reading|writing)|mobility_\d+_relocate|aircraft_\d+_(type|name|mtow|captain|copilot|total)|edu_\d+_(degree|institute)|fresher_\d+_college)$/.test(k) && !String(v).trim()) {
        errors.push(`${k} is required`);
      }
    }
    for (const k of ['dob', 'noticeSince', 'lastWorkingDay']) {
      if (b[k] && !/^\d{2}\/\d{2}\/\d{4}$/.test(b[k])) errors.push(`${k} must be DD/MM/YYYY`);
    }
    if (errors.length) return res.status(400).send(views.applyPage({ user, job, error: 'Please correct the errors below and submit again.', errors }));

    const reference = `IGA-${(state.seq += 1)}`;
    const files = Object.fromEntries(Object.entries(req.files || {}).map(([k, v]) => [k, { name: v[0].originalname, size: v[0].size }]));
    state.applications.push({ reference, email: user.email, jobId: job.id, jobTitle: job.title, fields: { ...b }, files, submittedAt: new Date().toISOString() });
    state.inbox.push({ to: user.email, subject: `Thank you for applying - ${job.title}`, body: `We have received your application ${reference}.`, at: new Date().toISOString() });
    return res.send(views.confirmationPage({ user, job, reference }));
  });

  app.get('/careers/my-applications', (req, res) => {
    const user = currentUser(req);
    if (!user) return res.redirect('/careers/login');
    return res.send(views.myApplicationsPage({ user, apps: state.applications.filter((a) => a.email === user.email) }));
  });

  // ------------------------------------------------ test helpers
  app.get('/__test/state', (_req, res) =>
    res.json({
      users: [...state.users.values()].map((u) => ({ ...u, password: undefined })),
      pending: [...state.pending.keys()],
      applications: state.applications,
      inbox: state.inbox,
    })
  );
  app.post('/__test/reset', (_req, res) => {
    state.users.clear();
    state.pending.clear();
    state.sessions.clear();
    state.applications.length = 0;
    state.inbox.length = 0;
    state.humanVerified.clear();
    res.json({ ok: true });
  });

  return { app, state };
}

function start(port = Number(process.env.MOCK_PORTAL_PORT) || 4010) {
  const { app, state } = createPortal();
  return new Promise((resolve) => {
    const server = app.listen(port, '127.0.0.1', () => resolve({ server, state, url: `http://127.0.0.1:${server.address().port}` }));
  });
}

if (require.main === module) {
  start().then(({ url }) => {
    // eslint-disable-next-line no-console
    console.log(`Mock career portal running at ${url}  (job: ${url}/careers/job/R-1042)`);
  });
}

module.exports = { start, createPortal };
