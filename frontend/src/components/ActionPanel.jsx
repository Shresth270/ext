// Renders the step the workflow is waiting for and sends the user's answer.
// Every consequential step (account creation, terms, final submission) needs
// an explicit click here; nothing is approved by default.
import { useEffect, useMemo, useState } from 'react';
import { api, errorText } from '../api/client';
import { Alert, Badge, Button, Field } from './ui';
import { FIELD_STATUS_LABELS, when } from '../labels';

function checkPassword(pw, r = {}) {
  const f = [];
  if (pw.length < (r.minLength ?? 8)) f.push(`At least ${r.minLength ?? 8} characters`);
  if (r.maxLength && pw.length > r.maxLength) f.push(`At most ${r.maxLength} characters`);
  if (r.requireUpper && !/[A-Z]/.test(pw)) f.push('An uppercase letter');
  if (r.requireLower && !/[a-z]/.test(pw)) f.push('A lowercase letter');
  if (r.requireDigit && !/\d/.test(pw)) f.push('A number');
  if (r.requireSpecial && !/[^A-Za-z0-9\s]/.test(pw)) f.push('A special character');
  if (r.requireDigitOrSpecial && !/[\d]|[^A-Za-z0-9\s]/.test(pw)) f.push('A number or punctuation character');
  if (r.noSpaces && /\s/.test(pw)) f.push('No spaces');
  if (r.asciiOnly && /[^\x20-\x7E]/.test(pw)) f.push('No Unicode characters');
  return f;
}

function RegistrationApproval({ action, appId, respond, busy }) {
  const p = action.payload || {};
  const rules = p.passwordRules || {};
  const choices = p.choices || {};
  const [pw, setPw] = useState('');
  const [show, setShow] = useState(false);
  const [visibility, setVisibility] = useState('');
  const [jobAlerts, setJobAlerts] = useState(false);
  const [careerUpdates, setCareerUpdates] = useState(false);
  const [terms, setTerms] = useState(false);
  const [save, setSave] = useState(false);
  const problems = useMemo(() => checkPassword(pw, rules), [pw, rules]);

  return (
    <div className="stack">
      <p>
        Account email: <strong>{p.loginEmail}</strong>
      </p>
      {p.previousErrors?.length ? <Alert tone="bad">The portal rejected the last attempt: {p.previousErrors.join(' · ')}</Alert> : null}
      {p.blockers?.length ? (
        <Alert tone="warn">
          Complete these fields first (below, or in the live browser): {p.blockers.map((b) => b.label).join(', ')}
        </Alert>
      ) : null}
      {p.embeddedChallenge ? <Alert tone="warn">The registration form has a human-verification check. Complete it in the live browser before approving.</Alert> : null}
      <table className="table compact">
        <tbody>
          {(p.fields || []).map((f) => (
            <tr key={f.label}>
              <td>{f.label}</td>
              <td>{f.value && f.value !== 'false' ? f.value : <span className="muted">—</span>}</td>
              <td>
                <Badge tone={f.status === 'FILLED' ? 'good' : 'warn'}>{FIELD_STATUS_LABELS[f.status] || f.status}</Badge>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <Field
        label="Password for this portal"
        required
        hint={`Not your Job Maxxxing password. ${rules.source === 'page' ? 'Rules read from the registration page.' : 'The page shows no rules; using safe defaults.'}`}
      >
        <div className="row">
          <input type={show ? 'text' : 'password'} value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" aria-label="Portal password" />
          <button type="button" className="link" onClick={() => setShow(!show)}>
            {show ? 'Hide' : 'Show'}
          </button>
          <button
            type="button"
            className="link"
            onClick={async () => {
              const r = await api(`/applications/${appId}/password-suggestion`, { method: 'POST' });
              setPw(r.password);
              setShow(true);
            }}
          >
            Suggest a strong password
          </button>
        </div>
      </Field>
      {pw ? (
        <ul className="rules">
          {checkPassword('', rules).map((rule) => (
            <li key={rule} className={problems.includes(rule) ? 'bad' : 'ok'}>
              {problems.includes(rule) ? '✕' : '✓'} {rule}
            </li>
          ))}
        </ul>
      ) : null}

      {choices.visibilityOptions?.length ? (
        <fieldset>
          <legend>Make my profile visible to</legend>
          {choices.visibilityOptions.map((o) => (
            <label key={o} className="checkbox">
              <input type="radio" name="visibility" checked={visibility === o} onChange={() => setVisibility(o)} /> {o}
            </label>
          ))}
        </fieldset>
      ) : null}
      {choices.hasJobAlerts ? (
        <label className="checkbox">
          <input type="checkbox" checked={jobAlerts} onChange={(e) => setJobAlerts(e.target.checked)} /> {choices.jobAlertsLabel} <span className="muted small">(off unless you choose it)</span>
        </label>
      ) : null}
      {choices.hasCareerUpdates ? (
        <label className="checkbox">
          <input type="checkbox" checked={careerUpdates} onChange={(e) => setCareerUpdates(e.target.checked)} /> {choices.careerUpdatesLabel} <span className="muted small">(off unless you choose it)</span>
        </label>
      ) : null}
      {choices.termsLabel ? (
        <label className="checkbox">
          <input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} /> I have read and accept: <em>{choices.termsLabel}</em>
          {choices.termsViaDialog ? <span className="muted small"> (accepted in the portal's dialog on your behalf only if you tick this; open the live browser to read it)</span> : null}
        </label>
      ) : null}
      <label className="checkbox">
        <input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} /> Save this portal password (encrypted) so future applications can sign in for me
      </label>
      <div className="row">
        <Button
          busy={busy}
          disabled={problems.length > 0 || (choices.visibilityOptions?.length && !visibility) || (choices.termsLabel && !terms)}
          onClick={() => respond({ decision: 'APPROVE', password: pw, profileVisibility: visibility || undefined, jobAlertsOptIn: jobAlerts, careerUpdatesOptIn: careerUpdates, acceptTerms: terms, saveCredentials: save })}
        >
          Approve and create account
        </Button>
        <Button variant="ghost" busy={busy} onClick={() => respond({ decision: 'REJECT' })}>
          Don't create an account
        </Button>
      </div>
    </div>
  );
}

function SubmissionReview({ action, respond, busy }) {
  const p = action.payload || {};
  const bySection = {};
  for (const f of p.fields || []) (bySection[f.section] = bySection[f.section] || []).push(f);
  const [ok, setOk] = useState(false);
  return (
    <div className="stack">
      <div className="row">
        <Badge tone="good">{p.counts?.filled} filled</Badge>
        <Badge>{p.counts?.optionalBlank} optional left blank</Badge>
        <span className="muted small">
          Resume: {p.documents?.resume || '—'} {p.documents?.coverLetter ? `· Cover letter: ${p.documents.coverLetter}` : ''}
        </span>
      </div>
      <div className="review">
        {Object.entries(bySection).map(([section, list]) => (
          <div key={section}>
            <h4>{section}</h4>
            <table className="table compact">
              <tbody>
                {list.map((f) => (
                  <tr key={f.id}>
                    <td>{f.label}</td>
                    <td>{f.value && f.value !== 'false' ? f.value : <span className="muted">{f.status === 'OPTIONAL_NOT_FILLED' ? 'left blank' : '—'}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
      <label className="checkbox">
        <input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} /> I have reviewed every value and want to submit this application
      </label>
      <div className="row">
        <Button busy={busy} disabled={!ok} onClick={() => respond({ decision: 'APPROVE' })}>
          Approve and submit
        </Button>
        <Button variant="ghost" busy={busy} onClick={() => respond({ decision: 'REJECT' })}>
          Go back and edit
        </Button>
      </div>
    </div>
  );
}

export default function ActionPanel({ action, appId, onOpenBrowser, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [otp, setOtp] = useState('');
  const [resumes, setResumes] = useState([]);
  const [resumeId, setResumeId] = useState('');

  useEffect(() => {
    setError(null);
    if (action.requiresLiveBrowser) onOpenBrowser();
    if (action.type === 'SELECT_DOCUMENT') api('/documents?category=RESUME').then((r) => setResumes(r.documents));
  }, [action.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function respond(body) {
    setBusy(true);
    setError(null);
    try {
      await api(`/human-actions/${action.id}/respond`, { method: 'POST', body });
      onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const done = (label = 'Done') => (
    <Button busy={busy} onClick={() => respond({ decision: 'DONE' })}>
      {label}
    </Button>
  );

  let body;
  switch (action.type) {
    case 'RESOLVE_ACCOUNT_STATUS':
      body = (
        <div className="row">
          {(action.payload?.options || []).includes('HAVE_ACCOUNT') ? (
            <Button busy={busy} variant="secondary" onClick={() => respond({ decision: 'HAVE_ACCOUNT' })}>
              I have an account
            </Button>
          ) : null}
          {(action.payload?.options || []).includes('CREATE_ACCOUNT') ? (
            <Button busy={busy} onClick={() => respond({ decision: 'CREATE_ACCOUNT' })}>
              Create a new account
            </Button>
          ) : null}
          {(action.payload?.options || []).includes('CONTINUE') ? (
            <Button busy={busy} variant="secondary" onClick={() => respond({ decision: 'CONTINUE' })}>
              I am on the application form
            </Button>
          ) : null}
        </div>
      );
      break;
    case 'APPROVE_REGISTRATION':
      body = <RegistrationApproval action={action} appId={appId} respond={respond} busy={busy} />;
      break;
    case 'OTP':
      body = (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            respond({ decision: 'DONE', otp });
          }}
        >
          <input value={otp} onChange={(e) => setOtp(e.target.value.trim())} placeholder="Code from your email / SMS" autoComplete="one-time-code" inputMode="numeric" aria-label="One-time code" />
          <Button type="submit" busy={busy} disabled={!otp}>
            Enter code
          </Button>
          <button type="button" className="link" onClick={() => respond({ decision: 'DONE' })}>
            I entered it in the live browser
          </button>
        </form>
      );
      break;
    case 'EMAIL_VERIFICATION':
      body = (
        <div className="row">
          {action.payload?.gmailAssist ? (
            <Button
              variant="secondary"
              busy={busy}
              onClick={() =>
                api(`/applications/${appId}/verification-link`, { method: 'POST' })
                  .then(() => onOpenBrowser())
                  .catch((e) => setError(errorText(e)))
              }
            >
              Find the email and open its link in the live browser
            </Button>
          ) : null}
          {done('I have verified my email')}
        </div>
      );
      break;
    case 'COMPLETE_CHALLENGE':
    case 'SIGN_IN':
    case 'NAVIGATE_TO_FORM':
    case 'RESOLVE_SUBMISSION':
      body = (
        <div className="row">
          <Button variant="secondary" onClick={onOpenBrowser}>
            Open live browser
          </Button>
          {done()}
        </div>
      );
      break;
    case 'CONFIRM_REGISTRATION_OUTCOME':
      body =
        action.payload?.outcome === 'PENDING_APPROVAL' ? (
          done('The company approved my account')
        ) : (
          <div className="row">
            <Button busy={busy} onClick={() => respond({ decision: 'SUCCEEDED' })}>
              Yes, the account was created
            </Button>
            <Button variant="secondary" busy={busy} onClick={() => respond({ decision: 'FAILED' })}>
              No, it was not created
            </Button>
          </div>
        );
      break;
    case 'DUPLICATE_APPLICATION_WARNING':
      body = (
        <div className="row">
          <Button variant="secondary" busy={busy} onClick={() => respond({ decision: 'STOP' })}>
            Stop this application
          </Button>
          <Button busy={busy} onClick={() => respond({ decision: 'CONTINUE' })}>
            Continue anyway
          </Button>
        </div>
      );
      break;
    case 'SELECT_DOCUMENT':
      body = (
        <div className="row">
          <select value={resumeId} onChange={(e) => setResumeId(e.target.value)} aria-label="Resume">
            <option value="">Choose a resume…</option>
            {resumes.map((r) => (
              <option key={r._id} value={r._id}>
                {r.label}
              </option>
            ))}
          </select>
          <Button busy={busy} disabled={!resumeId} onClick={() => respond({ decision: 'DONE', resumeId })}>
            Use this resume
          </Button>
        </div>
      );
      break;
    case 'MANUAL_FIELDS':
      body = (
        <div className="stack">
          {action.payload?.note ? <Alert tone="warn">{action.payload.note}</Alert> : null}
          <p className="small muted">
            Complete the fields listed below (here or in the live browser), then continue. New questions are remembered once you answer them, so next time the bot fills them itself. Continue is refused while required fields or new questions are
            still open.
          </p>
          <div className="row">
            <Button busy={busy} onClick={() => respond({ decision: 'CONTINUE' })}>
              Continue to review
            </Button>
            <Button variant="secondary" onClick={onOpenBrowser}>
              Open live browser
            </Button>
          </div>
        </div>
      );
      break;
    case 'APPROVE_SUBMISSION':
      body = <SubmissionReview action={action} respond={respond} busy={busy} />;
      break;
    default:
      body = done();
  }

  return (
    <section className="action-card">
      <header>
        <h2>{action.title}</h2>
        {action.expiresAt ? <span className="muted small">Expires {when(action.expiresAt)}</span> : null}
      </header>
      <p>{action.instructions}</p>
      {action.failureMessage ? <Alert tone="bad">{action.failureMessage}</Alert> : null}
      <Alert tone="bad">{error}</Alert>
      {body}
    </section>
  );
}
