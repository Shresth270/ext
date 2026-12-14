// The live application page: progress, the step waiting for you, the fields
// needing attention, and the live browser when you are needed in it.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api, errorText } from '../api/client';
import { useLiveEvents } from '../api/useLiveEvents';
import { Alert, Badge, Button, Card, Stat } from '../components/ui';
import StageTimeline from '../components/StageTimeline';
import ActionPanel from '../components/ActionPanel';
import FieldsPanel from '../components/FieldsPanel';
import HandoffViewer from '../components/HandoffViewer';
import { EMAIL_LABELS, STAGE_LABELS, SUBMISSION_LABELS, stageTone, when } from '../labels';
import { openLiveTab } from '../liveTab';
import { chromeTabs, useServerInfo } from '../api/serverInfo';

export default function ApplicationRun() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [tabBlocked, setTabBlocked] = useState(Boolean(location.state?.liveTabBlocked));
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [showBrowser, setShowBrowser] = useState(false);
  const inChrome = chromeTabs(useServerInfo());
  const [busy, setBusy] = useState(false);
  const timer = useRef(null);

  const load = useCallback(() => {
    api(`/applications/${id}`)
      .then(setData)
      .catch((e) => setError(errorText(e)));
  }, [id]);
  useEffect(load, [load]);

  // Safety net if the live connection drops: poll while the automation runs.
  const running = Boolean(data?.application?.running);
  useEffect(() => {
    if (!running) return undefined;
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [running, load]);

  // Visible Chrome: keep the live panel open whenever the application's tab is
  // open, so the Chrome tab and this page show the same thing.
  const sessionActive = Boolean(data?.session?.active);
  useEffect(() => {
    if (inChrome && sessionActive) setShowBrowser(true);
  }, [inChrome, sessionActive]);

  // Debounced refresh on live events for this application.
  useLiveEvents((evt) => {
    const d = evt.data || {};
    if (String(d.id) === id || String(d.applicationId) === id) {
      clearTimeout(timer.current);
      timer.current = setTimeout(load, 250);
    }
  });

  if (error && !data) return <Alert tone="bad">{error}</Alert>;
  if (!data) return <p className="muted">Loading…</p>;
  const app = data.application;
  const pending = data.actions.filter((a) => a.status === 'PENDING');
  const submitted = Boolean(app.submitAttemptedAt);
  const canRetry = !submitted && !app.cancelled && (['APPLICATION_FAILED', 'VERIFICATION_EXPIRED'].includes(app.stage) || (!data.session.active && data.waiting));
  const phase = ['ACCOUNT_REVIEW_REQUIRED'].includes(app.stage) ? 'REGISTRATION' : 'APPLICATION';
  const showFields = ['MANUAL_INPUT_REQUIRED', 'ACCOUNT_REVIEW_REQUIRED', 'APPLICATION_REVIEW_REQUIRED', 'DOCUMENT_UPLOAD_REQUIRED'].includes(app.stage) || (data.fields.some((f) => f.phase === 'APPLICATION') && !submitted);

  // Start / Retry also open the live tab (synchronously: it is a click) —
  // unless the bot's Chrome is visible: then the application is a real tab there.
  const openTab = () => setTabBlocked(!openLiveTab(id));
  const showChromeTab = () => api(`/applications/${id}/focus-browser`, { method: 'POST' }).catch(() => {});
  const act = (path, method = 'POST', withTab = false) => async () => {
    if (withTab && !inChrome) openTab();
    setBusy(true);
    setError(null);
    try {
      await api(`/applications/${id}/${path}`, { method });
      load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <div className="muted small">
            <Link to="/history">Applications</Link> ›
          </div>
          <h1>
            {app.companyName} <span className="muted">· {app.jobTitle}</span>
          </h1>
          <a className="small" href={app.applicationUrl} target="_blank" rel="noreferrer noopener">
            {app.applicationUrl}
          </a>
        </div>
        <div className="row">
          <Badge tone={stageTone(app.stage)}>{STAGE_LABELS[app.stage]}</Badge>
          {app.running ? <Badge tone="info">working…</Badge> : null}
          {app.stage === 'APPLICATION_CREATED' ? (
            <Button busy={busy} onClick={act('start', 'POST', true)}>
              Start automation
            </Button>
          ) : null}
          {canRetry ? (
            <Button busy={busy} variant="secondary" onClick={act('retry', 'POST', true)}>
              {app.stage === 'VERIFICATION_EXPIRED' ? 'Retry verification' : 'Retry'}
            </Button>
          ) : null}
          {inChrome && data.session.active ? (
            <Button variant="secondary" onClick={showChromeTab} title="Bring this application's tab to the front in the bot's Chrome window">
              Show Chrome tab
            </Button>
          ) : null}
          {!inChrome && (data.session.active || (app.running && !data.terminal)) ? (
            <Button variant="secondary" onClick={openTab} title="The live browser in its own tab, in sync with this page">
              Open live tab ↗
            </Button>
          ) : null}
          {data.session.active ? (
            <Button variant="ghost" onClick={() => setShowBrowser(!showBrowser)}>
              {showBrowser ? 'Hide live browser' : 'Show here'}
            </Button>
          ) : null}
          {!data.terminal && !submitted && !app.cancelled ? (
            <Button
              variant="ghost"
              busy={busy}
              onClick={async () => {
                if (window.confirm('Cancel this application? Nothing more will be done on the portal.')) await act('cancel')();
              }}
            >
              Cancel
            </Button>
          ) : null}
          {!app.running && (data.terminal || app.cancelled || app.stage === 'APPLICATION_CREATED') ? (
            <Button
              variant="ghost"
              onClick={async () => {
                if (window.confirm('Delete this application record?')) {
                  await api(`/applications/${id}`, { method: 'DELETE' });
                  navigate('/history');
                }
              }}
            >
              Delete
            </Button>
          ) : null}
        </div>
      </div>

      <Alert tone="bad">{error}</Alert>
      {tabBlocked ? (
        <Alert tone="warn">
          Your browser blocked the live tab. Allow pop-ups for this site, or{' '}
          <button type="button" className="link" onClick={openTab}>
            open the live tab
          </button>
          .
        </Alert>
      ) : null}
      {inChrome && data.session.active ? (
        <Alert tone="info">
          This application is open in a tab of the bot's Chrome window. Use either one: what you do in that Chrome tab shows up in the live browser below, and the other way round.{' '}
          <button type="button" className="link" onClick={showChromeTab}>
            Show the Chrome tab
          </button>
        </Alert>
      ) : null}
      {app.lastError?.code ? <Alert tone={['SESSION_TIMEOUT', 'SESSION_LOST', 'ACCOUNT_ALREADY_EXISTS'].includes(app.lastError.code) ? 'warn' : 'bad'}>{app.lastError.message}</Alert> : null}

      <div className="run-layout">
        <aside className="stack">
          <Card title="Progress">
            <StageTimeline app={app} fields={data.fields} />
          </Card>
          <Card title="Status">
            <div className="stats stats-small">
              <Stat label="Filled" value={app.counts?.filled ?? 0} tone="good" />
              <Stat label="Left blank" value={app.counts?.blank ?? 0} />
              <Stat label="Required open" value={app.counts?.requiredNeedingInput ?? 0} tone={app.counts?.requiredNeedingInput ? 'bad' : null} />
              <Stat label="Optional blank" value={app.counts?.optionalBlank ?? 0} />
              <Stat label="Manual actions" value={app.counts?.manualActions ?? 0} tone={app.counts?.manualActions ? 'warn' : null} />
            </div>
            <dl className="facts">
              <dt>Account</dt>
              <dd>{app.accountVerified ? 'Verified / signed in' : app.accountStatus ? app.accountStatus.replaceAll('_', ' ').toLowerCase() : '—'}</dd>
              <dt>Submission</dt>
              <dd>{SUBMISSION_LABELS[app.submissionStatus]}</dd>
              {app.portalReference ? (
                <>
                  <dt>Portal reference</dt>
                  <dd>{app.portalReference}</dd>
                </>
              ) : null}
              <dt>Confirmation email</dt>
              <dd>
                {EMAIL_LABELS[app.emailStatus]}
                {app.confirmationEmail?.subject ? <div className="small muted">“{app.confirmationEmail.subject}” · {when(app.confirmationEmail.receivedAt)}</div> : null}
              </dd>
              <dt>Portal type</dt>
              <dd>{app.resolvedAdapter || app.adapterKey}</dd>
            </dl>
            {submitted && app.emailStatus !== 'CONFIRMATION_EMAIL_RECEIVED' && app.emailStatus !== 'NOT_CONNECTED' ? (
              <Button variant="secondary" onClick={act('email-check')}>
                Check for confirmation email now
              </Button>
            ) : null}
          </Card>
          {app.autopilotLog?.length ? (
            <Card title="Autopilot activity">
              <ul className="activity">
                {app.autopilotLog
                  .slice(-10)
                  .reverse()
                  .map((l, i) => (
                    <li key={`${l.at}-${i}`}>
                      <span>{l.message}</span> <span className="muted small">{when(l.at)}</span>
                    </li>
                  ))}
              </ul>
            </Card>
          ) : null}
        </aside>

        <div className="stack">
          {pending.map((a) => (
            <ActionPanel key={a.id} action={a} appId={id} onOpenBrowser={() => setShowBrowser(true)} onChanged={load} />
          ))}
          {pending.length === 0 && app.running ? <Card>The automation is working on the portal. This page updates live.</Card> : null}
          {pending.length === 0 && app.stage === 'APPLICATION_OUTCOME_UNKNOWN' ? (
            <Alert tone="warn">The portal did not confirm the submission and it was not resubmitted. Check the portal's “My applications” page before doing anything else.</Alert>
          ) : null}
          {showBrowser && data.session.active ? <HandoffViewer applicationId={id} onClose={() => setShowBrowser(false)} /> : null}
          {showFields ? (
            <Card title={phase === 'REGISTRATION' ? 'Registration fields' : 'Fields requiring your attention'}>
              <FieldsPanel appId={id} fields={data.fields} phase={phase} onChange={load} companyName={app.companyName} />
            </Card>
          ) : null}
          {submitted && app.submittedSnapshot?.length ? (
            <Card title="What was submitted">
              <table className="table compact">
                <tbody>
                  {app.submittedSnapshot.map((s, i) => (
                    <tr key={i}>
                      <td className="muted small">{s.section}</td>
                      <td>{s.label}</td>
                      <td>{s.value}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}
