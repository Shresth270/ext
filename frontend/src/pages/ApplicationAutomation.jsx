import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, errorText } from '../api/client';
import { Alert, Button, Card, Field } from '../components/ui';
import { reserveLiveTab } from '../liveTab';
import { chromeTabs, useServerInfo } from '../api/serverInfo';

export default function ApplicationAutomation() {
  const navigate = useNavigate();
  const serverInfo = useServerInfo();
  const [docs, setDocs] = useState([]);
  const [form, setForm] = useState({ applicationUrl: '', companyName: '', jobTitle: '', resumeId: '', coverLetterId: '', adapterKey: 'auto' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api('/documents').then((r) => {
      setDocs(r.documents);
      const def = r.documents.find((d) => d.category === 'RESUME' && d.isDefault);
      if (def) setForm((f) => ({ ...f, resumeId: def._id }));
    });
  }, []);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const resumes = docs.filter((d) => d.category === 'RESUME');
  const covers = docs.filter((d) => d.category === 'COVER_LETTER');

  async function submit(startNow) {
    // Visible Chrome: the application opens as a tab in the bot's Chrome window.
    // Otherwise open the website's live-browser tab now, while this is still a
    // click (pop-up rule).
    const inChrome = chromeTabs(serverInfo);
    const tab = startNow && !inChrome ? reserveLiveTab() : null;
    setBusy(true);
    setError(null);
    try {
      const body = { ...form, resumeId: form.resumeId || null, coverLetterId: form.coverLetterId || null };
      const { application } = await api('/applications', { method: 'POST', body });
      if (startNow) await api(`/applications/${application._id}/start`, { method: 'POST' });
      const opened = tab ? tab.go(application._id) : false;
      navigate(`/applications/${application._id}`, { state: { liveTabBlocked: Boolean(startNow && !inChrome && !opened) } });
    } catch (err) {
      if (tab) tab.close();
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <h1>Application automation</h1>
      <Card>
        <p className="muted">
          Paste the job's application link. The automation opens it in an isolated browser, signs in or creates your account, fills every field it can map from your profile and submits (with Autopilot) or waits for your approval. When you press
          Start, the live browser opens in a new tab: watch the bot there, and take over at any time — that tab and the browser stay in sync both ways.
        </p>
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            submit(true);
          }}
        >
          <Field
            label="Application link"
            required
            hint="Use the job's shareable link. On SuccessFactors sites like IndiGo's, that is a link with career_job_req_id= or jobId= in it — not the address bar after clicking around (career?_s.crb=…), which only works in your own browser."
          >
            <input value={form.applicationUrl} onChange={set('applicationUrl')} placeholder="https://careers.example.com/job/12345" required />
          </Field>
          <div className="form-grid">
            <Field label="Company" required>
              <input value={form.companyName} onChange={set('companyName')} required />
            </Field>
            <Field label="Job title" required>
              <input value={form.jobTitle} onChange={set('jobTitle')} required />
            </Field>
            <Field label="Resume" hint={resumes.length ? null : 'Upload one under Profile → Documents'}>
              <select value={form.resumeId} onChange={set('resumeId')}>
                <option value="">Default resume</option>
                {resumes.map((d) => (
                  <option key={d._id} value={d._id}>
                    {d.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Cover letter">
              <select value={form.coverLetterId} onChange={set('coverLetterId')}>
                <option value="">None</option>
                {covers.map((d) => (
                  <option key={d._id} value={d._id}>
                    {d.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Portal type" hint="Auto-detect works for most portals">
              <select value={form.adapterKey} onChange={set('adapterKey')}>
                <option value="auto">Auto-detect</option>
                <option value="indigo">IndiGo / InterGlobe (SuccessFactors)</option>
                <option value="generic">Generic</option>
              </select>
            </Field>
          </div>
          <Alert tone="bad">{error}</Alert>
          <div className="row">
            <Button type="submit" busy={busy}>
              Start automation
            </Button>
            <Button type="button" variant="secondary" busy={busy} onClick={() => submit(false)}>
              Save without starting
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
