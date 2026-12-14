import { useEffect, useState } from 'react';
import { api, errorText } from '../api/client';
import { Alert, Badge, Button, Card, Empty, Field } from '../components/ui';
import { when } from '../labels';

export function useResumes() {
  const [resumes, setResumes] = useState([]);
  useEffect(() => {
    api('/documents?category=RESUME').then((r) => setResumes(r.documents));
  }, []);
  return resumes;
}

export function AnalysisView({ a }) {
  if (!a) return null;
  const tone = a.score >= 75 ? 'good' : a.score >= 50 ? 'warn' : 'bad';
  return (
    <div className="stack">
      <div className="row">
        <Badge tone={tone}>Score {a.score}/100</Badge>
        <span className="muted small">
          {a.provider === 'heuristic' ? 'Rule-based review (no AI key configured)' : `Reviewed with ${a.provider}`} · {when(a.createdAt)}
        </span>
      </div>
      {a.summary ? <p>{a.summary}</p> : null}
      <div className="bars">
        {Object.entries(a.sectionScores || {}).map(([k, v]) => (
          <div key={k} className="bar-row">
            <span>{k}</span>
            <div className="meter">
              <div style={{ width: `${v}%` }} />
            </div>
            <span className="small">{v}</span>
          </div>
        ))}
      </div>
      {a.findings?.length ? (
        <ul className="findings">
          {a.findings.map((f, i) => (
            <li key={i} className={`finding finding-${f.severity}`}>
              <strong>{f.area}:</strong> {f.message}
            </li>
          ))}
        </ul>
      ) : null}
      {a.keywords?.matched?.length || a.keywords?.missing?.length ? (
        <div className="grid-2">
          <div>
            <h3>Keywords found</h3>
            <p>{a.keywords.matched.join(', ') || '—'}</p>
          </div>
          <div>
            <h3>In the job description but not in your resume</h3>
            <p>{a.keywords.missing.join(', ') || '—'}</p>
            <p className="muted small">Add a keyword only if it is true of your experience.</p>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default function ResumeAnalyzer() {
  const resumes = useResumes();
  const [form, setForm] = useState({ resumeId: '', targetTitle: '', jobDescription: '' });
  const [result, setResult] = useState(null);
  const [past, setPast] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api('/resume/analyses?kind=ANALYSIS').then((r) => setPast(r.analyses));
  }, []);
  useEffect(() => {
    if (!form.resumeId && resumes[0]) setForm((f) => ({ ...f, resumeId: (resumes.find((r) => r.isDefault) || resumes[0])._id }));
  }, [resumes, form.resumeId]);

  async function run(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = { resumeId: form.resumeId };
      if (form.targetTitle) body.targetTitle = form.targetTitle;
      if (form.jobDescription) body.jobDescription = form.jobDescription;
      const r = await api('/resume/analyze', { method: 'POST', body });
      setResult(r.analysis);
      setPast([r.analysis, ...past]);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <h1>Resume analyzer</h1>
      <Card>
        {resumes.length === 0 ? <Empty>Upload a resume under Profile → Documents first.</Empty> : null}
        <form className="stack" onSubmit={run}>
          <div className="form-grid">
            <Field label="Resume" required>
              <select value={form.resumeId} onChange={(e) => setForm({ ...form, resumeId: e.target.value })}>
                {resumes.map((r) => (
                  <option key={r._id} value={r._id}>
                    {r.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Target role">
              <input value={form.targetTitle} onChange={(e) => setForm({ ...form, targetTitle: e.target.value })} placeholder="e.g. Senior Backend Engineer" />
            </Field>
          </div>
          <Field label="Job description (optional — enables keyword matching)">
            <textarea rows="5" value={form.jobDescription} onChange={(e) => setForm({ ...form, jobDescription: e.target.value })} />
          </Field>
          <Alert tone="bad">{error}</Alert>
          <Button type="submit" busy={busy} disabled={!form.resumeId}>
            Analyse resume
          </Button>
        </form>
      </Card>
      {result ? (
        <Card title="Result">
          <AnalysisView a={result} />
        </Card>
      ) : null}
      {past.length > (result ? 1 : 0) ? (
        <Card title="Earlier analyses">
          <ul className="list">
            {past.map((a) => (
              <li key={a._id}>
                <button type="button" className="link" onClick={() => setResult(a)}>
                  {a.resume?.label || 'Resume'} — {a.targetTitle || 'general review'} · score {a.score}
                </button>
                <small className="muted">{when(a.createdAt)}</small>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}
