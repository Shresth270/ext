import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, errorText } from '../api/client';
import { Alert, Badge, Button, Card, Empty, Field } from '../components/ui';
import { when } from '../labels';

const EMPTY = { title: '', companyName: '', url: '', location: '', workMode: '', notes: '' };

export default function JobOpportunities() {
  const [jobs, setJobs] = useState([]);
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState(null);
  const navigate = useNavigate();
  const load = () => api('/jobs').then((r) => setJobs(r.jobs));
  useEffect(() => {
    load();
  }, []);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function add(e) {
    e.preventDefault();
    setError(null);
    try {
      await api('/jobs', { method: 'POST', body: { ...form, workMode: form.workMode || null, location: form.location || null, notes: form.notes || null } });
      setForm(EMPTY);
      load();
    } catch (err) {
      setError(errorText(err));
    }
  }

  async function apply(job) {
    try {
      const r = await api(`/jobs/${job._id}/apply`, { method: 'POST', body: {} });
      navigate(`/applications/${r.application._id}`);
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <div className="stack">
      <h1>Job opportunities</h1>
      <Card title="Save a job">
        <form className="stack" onSubmit={add}>
          <div className="form-grid">
            <Field label="Job title" required>
              <input value={form.title} onChange={set('title')} required />
            </Field>
            <Field label="Company" required>
              <input value={form.companyName} onChange={set('companyName')} required />
            </Field>
            <Field label="Application link" required>
              <input value={form.url} onChange={set('url')} placeholder="https://" required />
            </Field>
            <Field label="Location">
              <input value={form.location} onChange={set('location')} />
            </Field>
            <Field label="Work mode">
              <select value={form.workMode} onChange={set('workMode')}>
                <option value="">—</option>
                <option value="REMOTE">Remote</option>
                <option value="HYBRID">Hybrid</option>
                <option value="ONSITE">On-site</option>
              </select>
            </Field>
            <Field label="Notes">
              <input value={form.notes} onChange={set('notes')} />
            </Field>
          </div>
          <Alert tone="bad">{error}</Alert>
          <Button type="submit">Save job</Button>
        </form>
      </Card>
      <Card title="Saved jobs">
        {jobs.length === 0 ? <Empty>No saved jobs yet.</Empty> : null}
        <table className="table">
          <tbody>
            {jobs.map((j) => (
              <tr key={j._id}>
                <td>
                  <strong>{j.title}</strong>
                  <div className="muted small">
                    {j.companyName} {j.location ? `· ${j.location}` : ''} · saved {when(j.createdAt)}
                  </div>
                </td>
                <td>
                  <Badge tone={j.status === 'APPLIED' ? 'good' : j.status === 'APPLYING' ? 'info' : 'neutral'}>{j.status.toLowerCase()}</Badge>
                </td>
                <td className="row">
                  {j.application ? (
                    <button type="button" className="link" onClick={() => navigate(`/applications/${j.application}`)}>
                      Open application
                    </button>
                  ) : (
                    <Button variant="secondary" onClick={() => apply(j)}>
                      Prepare application
                    </Button>
                  )}
                  <button type="button" className="link danger" onClick={() => api(`/jobs/${j._id}`, { method: 'DELETE' }).then(load)}>
                    Delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
