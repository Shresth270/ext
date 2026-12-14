// The live browser in its own tab (opens when you press Start automation).
//
// The whole window is the automated browser: the bot's actions and yours are
// in sync with every other view. The bar on top shows what the bot is doing
// and, when it needs you, the step to finish (Done / enter a code) right here.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api, errorText } from '../api/client';
import { useLiveEvents } from '../api/useLiveEvents';
import { Badge, Button } from '../components/ui';
import HandoffViewer from '../components/HandoffViewer';
import { STAGE_LABELS, stageTone } from '../labels';

// Steps that are finished in the browser itself and confirmed with Done.
const DONE_TYPES = new Set(['COMPLETE_CHALLENGE', 'SIGN_IN', 'NAVIGATE_TO_FORM', 'RESOLVE_SUBMISSION', 'EMAIL_VERIFICATION']);

function StepBar({ app, action, id, onChanged }) {
  const [otp, setOtp] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const appPage = `/applications/${id}`;

  async function call(path, body) {
    setBusy(true);
    setError(null);
    try {
      await api(path, { method: 'POST', body });
      setOtp('');
      onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  const respond = (body) => call(`/human-actions/${action.id}/respond`, body);
  const openApp = (
    <a className="btn btn-secondary" href={appPage} target="jm-main">
      Open application page
    </a>
  );

  let content;
  if (action && DONE_TYPES.has(action.type)) {
    content = (
      <>
        <div className="live-step-text">
          <strong>{action.title}</strong>
          <span>{action.instructions}</span>
          {action.failureMessage ? <span className="live-step-bad">{action.failureMessage}</span> : null}
        </div>
        <Button busy={busy} onClick={() => respond({ decision: 'DONE' })}>
          Done
        </Button>
      </>
    );
  } else if (action && action.type === 'OTP') {
    content = (
      <>
        <div className="live-step-text">
          <strong>{action.title}</strong>
          <span>Type the code here, or straight into the page and press “I entered it”.</span>
          {action.failureMessage ? <span className="live-step-bad">{action.failureMessage}</span> : null}
        </div>
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            if (otp) respond({ decision: 'DONE', otp });
          }}
        >
          <input value={otp} onChange={(e) => setOtp(e.target.value.trim())} placeholder="One-time code" autoComplete="one-time-code" inputMode="numeric" aria-label="One-time code" />
          <Button type="submit" busy={busy} disabled={!otp}>
            Enter code
          </Button>
          <button type="button" className="link" onClick={() => respond({ decision: 'DONE' })}>
            I entered it
          </button>
        </form>
      </>
    );
  } else if (action) {
    content = (
      <>
        <div className="live-step-text">
          <strong>{action.title}</strong>
          <span>Answer this on the application page — you can also fill fields directly in the browser below.</span>
        </div>
        {openApp}
      </>
    );
  } else if (['APPLICATION_FAILED', 'VERIFICATION_EXPIRED'].includes(app.stage) && !app.submitAttemptedAt && !app.cancelled) {
    content = (
      <>
        <div className="live-step-text">
          <strong>Stopped</strong>
          <span className="live-step-bad">{app.lastError?.message || 'The automation stopped.'}</span>
        </div>
        <Button busy={busy} onClick={() => call(`/applications/${id}/retry`)}>
          Retry
        </Button>
      </>
    );
  } else if (app.submitAttemptedAt) {
    content = (
      <div className="live-step-text">
        <strong>{app.submissionStatus === 'SUBMISSION_CONFIRMED_BY_PORTAL' || app.submittedAt ? 'Submitted — confirmed by the portal' : 'Submission sent'}</strong>
        <span>{app.portalReference ? `Reference ${app.portalReference}. ` : ''}You can close this tab.</span>
      </div>
    );
  } else {
    content = (
      <div className="live-step-text">
        <strong>{app.running ? 'The bot is working…' : STAGE_LABELS[app.stage]}</strong>
        <span>{app.running ? 'Watch it here. You can take over at any time — your clicks and typing go straight into the page.' : ''}</span>
      </div>
    );
  }

  return (
    <div className={`live-step ${action ? 'live-step-needed' : ''}`}>
      {content}
      {error ? <span className="live-step-bad">{error}</span> : null}
    </div>
  );
}

export default function LiveBrowser() {
  const { id } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const timer = useRef(null);

  const load = useCallback(() => {
    api(`/applications/${id}`)
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((e) => setError(errorText(e)));
  }, [id]);
  useEffect(load, [load]);

  // Live events, plus polling as a safety net.
  useLiveEvents((evt) => {
    const d = evt.data || {};
    if (String(d.id) === id || String(d.applicationId) === id) {
      clearTimeout(timer.current);
      timer.current = setTimeout(load, 250);
    }
  });
  const terminal = Boolean(data?.terminal);
  useEffect(() => {
    if (terminal) return undefined;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [terminal, load]);

  const app = data?.application;
  useEffect(() => {
    if (app) document.title = `Live · ${app.companyName} — Job Maxxxing`;
    return () => {
      document.title = 'Job Maxxxing';
    };
  }, [app?.companyName]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error && !data) return <div className="live-page live-error">{error}</div>;
  const pending = (data?.actions || []).filter((a) => a.status === 'PENDING');
  // The step needing the browser comes first.
  const action = pending.find((a) => DONE_TYPES.has(a.type) || a.type === 'OTP') || pending[0] || null;

  return (
    <div className="live-page">
      <header className="live-head">
        <a className="live-brand" href={`/applications/${id}`} target="jm-main" title="Open the application page">
          Job <span>Maxxxing</span>
        </a>
        {app ? (
          <>
            <div className="live-title">
              <strong>{app.companyName}</strong> <span>· {app.jobTitle}</span>
            </div>
            <Badge tone={stageTone(app.stage)}>{STAGE_LABELS[app.stage]}</Badge>
            {app.running ? <Badge tone="info">working…</Badge> : null}
          </>
        ) : (
          <span className="muted">Loading…</span>
        )}
      </header>
      {app ? <StepBar app={app} action={action} id={id} onChanged={load} /> : null}
      <main className="live-main">
        <HandoffViewer applicationId={id} fill />
      </main>
    </div>
  );
}
