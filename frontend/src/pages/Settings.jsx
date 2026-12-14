import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, errorText } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { Alert, Badge, Button, Card, Field } from '../components/ui';
import { when } from '../labels';
import { useServerInfo } from '../api/serverInfo';

// Portal email + password, what the bot may do on its own, and a checklist of
// what is still needed for hands-free applications.
function AutopilotCard({ gmail }) {
  const [s, setS] = useState(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const typed = useRef(false); // never overwrite what the user is typing
  const load = () =>
    api('/autopilot').then((r) => {
      setS(r);
      if (!typed.current) setEmail(r.portalEmail || '');
    });
  useEffect(() => {
    load();
  }, [gmail?.connected]);

  async function save(body, done) {
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      setS(await api('/autopilot', { method: 'PUT', body }));
      if (done) setMsg(done);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (!s) return <Card title="Autopilot">Loading…</Card>;
  const steps = [
    ['Portal email set', Boolean(s.portalEmail)],
    ['Portal password saved', s.portalPasswordSaved],
    ['Gmail connected (for one-time codes and verification links)', s.gmailConnected],
    ['Authorised to accept terms, sign declarations and submit', s.authorizeSubmission],
  ];

  return (
    <Card title="Autopilot" actions={s.handsFree ? <Badge tone="good">Hands-free</Badge> : <Badge tone="warn">Partly manual</Badge>}>
      <p className="muted">
        With everything below set up, the bot signs in to (or creates) your account on each careers portal, reads the one-time code from Gmail, fills every field it knows, submits, and tracks the confirmation. You are only asked to
        pass human checks (CAPTCHAs) and to answer questions it has never seen — once.
      </p>
      <Alert tone="good">{msg}</Alert>
      <Alert tone="bad">{error}</Alert>
      <ul className="checklist">
        {steps.map(([label, ok]) => (
          <li key={label} className={ok ? 'ok' : 'todo'}>
            <span aria-hidden="true">{ok ? '✓' : '○'}</span> {label}
          </li>
        ))}
      </ul>

      <div className="form-grid wide">
        <Field label="Email for portal accounts" hint="Used to sign in to and create accounts on company careers portals. Use the Gmail address you connect below so codes can be read automatically.">
          <div className="row">
            <input
              type="email"
              value={email}
              onChange={(e) => {
                typed.current = true;
                setEmail(e.target.value);
              }}
              placeholder="you@gmail.com"
              autoComplete="email"
            />
            <Button variant="secondary" busy={busy} disabled={email === (s.portalEmail || '')} onClick={() => save({ portalEmail: email }, 'Portal email saved.').then(() => (typed.current = false))}>
              Save
            </Button>
          </div>
        </Field>
        <Field
          label={s.portalPasswordSaved ? 'Portal password (saved — type a new one to replace it)' : 'Password for portal accounts'}
          hint="Encrypted (AES-256-GCM) and never shown again. If a portal rejects it, the bot creates a compliant one for that portal and saves it under Portal accounts."
        >
          <div className="row">
            <input type={showPw ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" placeholder={s.portalPasswordSaved ? '••••••••' : ''} />
            <button type="button" className="link" onClick={() => setShowPw((v) => !v)}>
              {showPw ? 'Hide' : 'Show'}
            </button>
            <Button
              variant="secondary"
              busy={busy}
              disabled={password.length < 6}
              onClick={() =>
                save({ portalPassword: password }, 'Portal password saved.').then(() => {
                  setPassword('');
                  setShowPw(false);
                })
              }
            >
              Save
            </Button>
            {s.portalPasswordSaved ? (
              <button type="button" className="link" onClick={() => save({ clearPortalPassword: true }, 'Portal password removed.')}>
                Remove
              </button>
            ) : null}
          </div>
        </Field>
      </div>

      <label className="checkbox">
        <input type="checkbox" checked={s.fillSensitive} disabled={busy} onChange={() => save({ fillSensitive: !s.fillSensitive })} /> Fill sensitive details (date of birth, gender, Aadhaar name, salary…) from my profile without asking me to confirm each one
      </label>
      <label className="checkbox consent">
        <input type="checkbox" checked={s.authorizeSubmission} disabled={busy} onChange={() => save({ authorizeSubmission: !s.authorizeSubmission })} />
        <span>
          <strong>I authorise Job Maxxxing to act for me:</strong> accept careers-portal terms and privacy statements, sign application declarations with my name, and submit applications without a final review. I am responsible
          for keeping my profile accurate.{' '}
          {s.authorizedAt ? <span className="muted small">Authorised {when(s.authorizedAt)}.</span> : <span className="muted small">Until this is ticked, these steps wait for your approval.</span>}
        </span>
      </label>
    </Card>
  );
}

// Answers the bot learned from you, for questions your profile does not cover.
function MemoryCard() {
  const [answers, setAnswers] = useState(null);
  const [editing, setEditing] = useState(null);
  const [value, setValue] = useState('');
  const [error, setError] = useState(null);
  const load = () => api('/memory').then((r) => setAnswers(r.answers));
  useEffect(() => {
    load();
  }, []);
  const run = async (fn) => {
    setError(null);
    try {
      await fn();
      setEditing(null);
      await load();
    } catch (err) {
      setError(errorText(err));
    }
  };
  const show = (a) => {
    if (a.kind === 'RELATIVES') return a.value?.hasRelative ? `Yes — ${(a.value.relatives || []).map((r) => r.name).join(', ')}` : 'No';
    if (a.skip) return <em className="muted">Leave blank</em>;
    if (a.value === true) return 'Ticked';
    if (a.value === false) return 'Not ticked';
    return String(a.value ?? '');
  };

  return (
    <Card title="Bot memory">
      <p className="muted">
        Answers you gave to questions the bot had not seen before. It fills the same or similar questions with them automatically — on required and optional fields. Answers that mention a company are used only for that company.
      </p>
      <Alert tone="bad">{error}</Alert>
      {!answers ? (
        'Loading…'
      ) : answers.length === 0 ? (
        <p className="muted small">Nothing yet. When an application asks something new, your answer is saved here.</p>
      ) : (
        <table className="table memory">
          <thead>
            <tr>
              <th>Question</th>
              <th>Answer</th>
              <th>Used</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {answers.map((a) => (
              <tr key={a._id}>
                <td>
                  {a.label} {a.companyScope ? <Badge>{a.sourceCompany || a.companyScope} only</Badge> : null}
                </td>
                <td>
                  {editing === a._id ? (
                    <div className="row">
                      <input value={value} onChange={(e) => setValue(e.target.value)} aria-label={`Answer for ${a.label}`} />
                      <Button variant="secondary" onClick={() => run(() => api(`/memory/${a._id}`, { method: 'PATCH', body: { value, skip: false } }))}>
                        Save
                      </Button>
                      <button type="button" className="link" onClick={() => setEditing(null)}>
                        Cancel
                      </button>
                    </div>
                  ) : (
                    show(a)
                  )}
                </td>
                <td className="small muted">
                  {a.timesUsed || 0}×{a.lastUsedAt ? ` · ${when(a.lastUsedAt)}` : ''}
                </td>
                <td className="row">
                  {a.kind === 'FIELD' && editing !== a._id ? (
                    <button
                      type="button"
                      className="link"
                      onClick={() => {
                        setEditing(a._id);
                        setValue(typeof a.value === 'string' ? a.value : '');
                      }}
                    >
                      Edit
                    </button>
                  ) : null}
                  {a.kind === 'FIELD' && !a.skip ? (
                    <button type="button" className="link" onClick={() => run(() => api(`/memory/${a._id}`, { method: 'PATCH', body: { skip: true } }))}>
                      Leave blank
                    </button>
                  ) : null}
                  <button type="button" className="link danger" onClick={() => run(() => api(`/memory/${a._id}`, { method: 'DELETE' }))}>
                    Forget
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

// Accounts the bot created or used on careers portals.
function PortalAccountsCard() {
  const [accounts, setAccounts] = useState(null);
  const [shown, setShown] = useState({});
  const [error, setError] = useState(null);
  useEffect(() => {
    api('/portal-accounts').then((r) => setAccounts(r.accounts));
  }, []);
  async function reveal(id) {
    setError(null);
    try {
      const r = await api(`/portal-accounts/${id}/reveal`, { method: 'POST' });
      setShown((s) => ({ ...s, [id]: r.password }));
    } catch (err) {
      setError(errorText(err));
    }
  }
  return (
    <Card title="Portal accounts">
      <Alert tone="bad">{error}</Alert>
      {!accounts ? (
        'Loading…'
      ) : accounts.length === 0 ? (
        <p className="muted small">No careers-portal accounts yet.</p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Company</th>
              <th>Portal</th>
              <th>Email</th>
              <th>Status</th>
              <th>Password</th>
            </tr>
          </thead>
          <tbody>
            {accounts.map((a) => (
              <tr key={a._id}>
                <td>{a.companyName || '—'}</td>
                <td className="small">{a.portalHost}</td>
                <td className="small">{a.loginEmail}</td>
                <td>
                  <Badge tone={a.status === 'ACTIVE' ? 'good' : 'neutral'}>{String(a.status).replaceAll('_', ' ').toLowerCase()}</Badge>
                </td>
                <td>
                  {a.credentialSaved ? (
                    shown[a._id] ? (
                      <code>{shown[a._id]}</code>
                    ) : (
                      <button type="button" className="link" onClick={() => reveal(a._id)}>
                        Show
                      </button>
                    )
                  ) : (
                    <span className="muted small">Your portal password</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

export default function Settings() {
  const { user, setUser, logout } = useAuth();
  const serverInfo = useServerInfo();
  const bot = serverInfo?.browser;
  const [gmail, setGmail] = useState(null);
  const [error, setError] = useState(null);
  const [params] = useSearchParams();
  const load = () => api('/email/status').then(setGmail);
  useEffect(() => {
    load();
  }, []);

  async function toggle(key) {
    const r = await api('/auth/settings', { method: 'PATCH', body: { [key]: !user.settings?.[key] } });
    setUser(r.user);
  }
  async function connect() {
    setError(null);
    try {
      const { authUrl } = await api('/email/connect', { method: 'POST' });
      window.location.assign(authUrl);
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <div className="stack">
      <h1>Settings</h1>
      {params.get('gmail') === 'connected' ? <Alert tone="good">Gmail connected.</Alert> : null}
      {params.get('gmail') === 'failed' ? <Alert tone="bad">Gmail could not be connected.</Alert> : null}
      <Alert tone="bad">{error}</Alert>

      <AutopilotCard gmail={gmail} />

      <Card title="Gmail">
        <p className="muted">
          Read-only access. Used to read a careers portal's one-time code or verification link right after the bot registers or signs in (the code is typed in once and never stored), and to find the confirmation email for each
          application. Nothing is sent and no password is shared.
        </p>
        {gmail ? (
          gmail.connected ? (
            <div className="row">
              <Badge tone="good">Connected</Badge> <span>{gmail.emailAddress}</span>
              <span className="muted small">Last checked {when(gmail.lastSyncAt)}</span>
              <Button variant="secondary" onClick={() => api('/email/connection', { method: 'DELETE' }).then(load)}>
                Disconnect
              </Button>
            </div>
          ) : (
            <div className="row">
              <Badge tone={gmail.status === 'REVOKED' ? 'bad' : 'neutral'}>{gmail.status === 'REVOKED' ? 'Authorization expired' : 'Not connected'}</Badge>
              {gmail.configured ? <Button onClick={connect}>Connect Gmail</Button> : <span className="muted small">Gmail is not configured on this server (GOOGLE_CLIENT_ID / SECRET).</span>}
            </div>
          )
        ) : null}
      </Card>

      <MemoryCard />
      <PortalAccountsCard />

      <Card title="Notifications and browser">
        {bot ? (
          <p className="small">
            <strong>Bot browser:</strong> {bot.name} · {bot.visible ? 'visible window' : 'hidden'} · {bot.tabs ? 'a new tab per application' : 'a separate browser per application'}
            {!/Google Chrome/.test(bot.name || '') ? <span className="field-error"> Not Google Chrome — leave BROWSER_EXECUTABLE_PATH empty in backend/.env to use your installed Chrome.</span> : null}
          </p>
        ) : null}
        <label className="checkbox">
          <input type="checkbox" checked={Boolean(user.settings?.notifyOnHumanAction)} onChange={() => toggle('notifyOnHumanAction')} /> Notify me when an application needs my action
        </label>
        <label className="checkbox">
          <input type="checkbox" checked={Boolean(user.settings?.keepBrowserOpenAfterSubmit)} onChange={() => toggle('keepBrowserOpenAfterSubmit')} /> Keep the automated browser open after a submission (closes after inactivity)
        </label>
      </Card>

      <Card title="Security">
        <p className="muted">Portal passwords are encrypted with AES-256-GCM and are never written to logs. One-time codes read from Gmail are used once and never stored.</p>
        <Button
          variant="secondary"
          onClick={async () => {
            await api('/auth/logout-all', { method: 'POST' });
            logout();
          }}
        >
          Sign out on all devices
        </Button>
      </Card>
    </div>
  );
}
