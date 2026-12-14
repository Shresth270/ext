// The progress checklist from the spec ("✓ Company portal opened ... ○ Final
// submission"). Every line is derived from real data: the stage history the
// backend recorded and counts computed from detected fields.
import { STAGE_LABELS, when } from '../labels';

function entered(app, ...stages) {
  return app.stageHistory.some((h) => stages.includes(h.stage) && h.outcome === 'ENTERED');
}

export default function StageTimeline({ app, fields }) {
  const c = app.counts || {};
  const resume = fields.find((f) => f.phase === 'APPLICATION' && f.controlType === 'file' && /resume|cv/i.test(f.label));
  const items = [];
  const add = (state, text) => items.push({ state, text });
  const done = (cond) => (cond ? 'done' : 'todo');

  add(done(entered(app, 'CHECKING_ACCOUNT_STATUS')), 'Company portal opened');
  if (entered(app, 'CAPTCHA_REQUIRED')) add(app.stage === 'CAPTCHA_REQUIRED' ? 'wait' : 'done', 'Human verification');
  add(done(['ACCOUNT_EXISTS', 'ACCOUNT_REQUIRED', 'LOGGED_IN', 'NOT_REQUIRED'].includes(app.accountStatus)), 'Account status checked');
  if (entered(app, 'ACCOUNT_CREATION_REQUIRED')) add(entered(app, 'ACCOUNT_CREATED') || app.accountVerified ? 'done' : app.stage === 'ACCOUNT_REVIEW_REQUIRED' ? 'wait' : 'todo', 'Account created');
  if (entered(app, 'OTP_VERIFICATION_REQUIRED', 'EMAIL_VERIFICATION_REQUIRED')) add(['OTP_VERIFICATION_REQUIRED', 'EMAIL_VERIFICATION_REQUIRED'].includes(app.stage) ? 'wait' : 'done', 'Email / one-time code verification');
  if (entered(app, 'ACCOUNT_LOGIN_REQUIRED')) add(app.accountVerified ? 'done' : app.stage === 'ACCOUNT_LOGIN_REQUIRED' ? 'wait' : 'todo', 'Signed in');
  add(done(c.detected > 0), c.detected ? `Application form detected (${c.detected} fields)` : 'Application form detected');
  add(done(c.filled > 0), c.detected ? `${c.filled} fields filled` : 'Fields filled');
  const attention = c.needsAttention ?? 0;
  if (c.detected) add(attention ? 'warn' : 'done', attention ? (attention === 1 ? '1 field requires your attention' : `${attention} fields require your attention`) : 'No fields need your attention');
  if (resume) add(resume.status === 'FILLED' ? 'done' : 'warn', resume.status === 'FILLED' ? 'Resume uploaded' : 'Resume not uploaded');
  add(app.stage === 'APPLICATION_REVIEW_REQUIRED' ? 'wait' : done(entered(app, 'SUBMISSION_PENDING')), 'Your review');
  add(
    ['SUBMISSION_CONFIRMED_BY_PORTAL', 'CONFIRMATION_EMAIL_RECEIVED'].includes(app.submissionStatus) ? 'done' : app.submissionStatus === 'SUBMISSION_OUTCOME_UNKNOWN' ? 'bad' : app.submissionStatus === 'SUBMISSION_FAILED' ? 'bad' : 'todo',
    app.portalReference ? `Final submission (ref ${app.portalReference})` : 'Final submission'
  );
  add(app.emailStatus === 'CONFIRMATION_EMAIL_RECEIVED' ? 'done' : app.emailStatus === 'AWAITING_CONFIRMATION_EMAIL' ? 'wait' : app.emailStatus === 'NOT_CONNECTED' ? 'skip' : 'todo', app.emailStatus === 'NOT_CONNECTED' ? 'Confirmation email (Gmail not connected)' : 'Confirmation email');

  const icon = { done: '✓', wait: '⏳', warn: '⚠', bad: '✕', todo: '○', skip: '–' };
  return (
    <div>
      <ol className="timeline">
        {items.map((it) => (
          <li key={it.text} className={`tl-${it.state}`}>
            <span className="tl-icon" aria-hidden="true">
              {icon[it.state]}
            </span>
            {it.text}
          </li>
        ))}
      </ol>
      <details className="history">
        <summary>Stage history</summary>
        <ul>
          {app.stageHistory
            .filter((h) => h.outcome === 'ENTERED')
            .map((h, i) => (
              <li key={i}>
                <span className="small muted">{when(h.at)}</span> {STAGE_LABELS[h.stage]}
                {h.note ? <span className="muted small"> — {h.note}</span> : null}
              </li>
            ))}
        </ul>
      </details>
    </div>
  );
}
