import { useEffect, useState } from 'react';
import { api, errorText } from '../api/client';
import { Alert, Button, Card, Field } from '../components/ui';
import { AnalysisView, useResumes } from './ResumeAnalyzer';

export default function ResumeOptimizer() {
  const resumes = useResumes();
  const [form, setForm] = useState({ resumeId: '', targetTitle: '', jobDescription: '' });
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!form.resumeId && resumes[0]) setForm((f) => ({ ...f, resumeId: (resumes.find((r) => r.isDefault) || resumes[0])._id }));
  }, [resumes, form.resumeId]);

  async function run(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = { resumeId: form.resumeId, jobDescription: form.jobDescription };
      if (form.targetTitle) body.targetTitle = form.targetTitle;
      setResult((await api('/resume/optimize', { method: 'POST', body })).analysis);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <h1>Resume optimizer</h1>
      <p className="muted">Tailor existing bullet points to a job. Suggestions only rephrase what is already in your resume; placeholders like [add number] mark where you should add a real figure.</p>
      <Card>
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
              <input value={form.targetTitle} onChange={(e) => setForm({ ...form, targetTitle: e.target.value })} />
            </Field>
          </div>
          <Field label="Job description" required>
            <textarea rows="7" value={form.jobDescription} onChange={(e) => setForm({ ...form, jobDescription: e.target.value })} />
          </Field>
          <Alert tone="bad">{error}</Alert>
          <Button type="submit" busy={busy} disabled={!form.resumeId || form.jobDescription.length < 50}>
            Suggest improvements
          </Button>
        </form>
      </Card>
      {result ? (
        <>
          <Card title="Suggested rewrites">
            {result.summary ? <p>{result.summary}</p> : null}
            {result.suggestions.map((s, i) => (
              <div key={i} className="suggestion">
                <div className="was">{s.original}</div>
                <div className="now">{s.suggested}</div>
                <div className="muted small">{s.reason}</div>
              </div>
            ))}
          </Card>
          <Card title="Resume check">
            <AnalysisView a={result} />
          </Card>
        </>
      ) : null}
    </div>
  );
}
