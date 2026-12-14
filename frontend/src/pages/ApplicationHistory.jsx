import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { useLiveEvents } from '../api/useLiveEvents';
import { Badge, Card, Empty } from '../components/ui';
import { EMAIL_LABELS, STAGE_LABELS, SUBMISSION_LABELS, stageTone, when } from '../labels';

export default function ApplicationHistory() {
  const [data, setData] = useState({ items: [], total: 0 });
  const [page, setPage] = useState(1);
  const load = () => api(`/applications?page=${page}&limit=20`).then(setData);
  useEffect(() => {
    load();
  }, [page]);
  useLiveEvents((e) => e.type === 'application.updated' && load());

  return (
    <div className="stack">
      <h1>Application history</h1>
      <Card>
        {data.items.length === 0 ? <Empty>No applications yet.</Empty> : null}
        <table className="table">
          <thead>
            <tr>
              <th>Company / job</th>
              <th>Stage</th>
              <th>Submission</th>
              <th>Confirmation email</th>
              <th>Fields</th>
              <th>Updated</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((a) => (
              <tr key={a._id}>
                <td>
                  <Link to={`/applications/${a._id}`}>{a.companyName}</Link>
                  <div className="muted small">{a.jobTitle}</div>
                </td>
                <td>
                  <Badge tone={stageTone(a.stage)}>{STAGE_LABELS[a.stage]}</Badge>
                </td>
                <td className="small">
                  {SUBMISSION_LABELS[a.submissionStatus]}
                  {a.portalReference ? <div className="muted">Ref {a.portalReference}</div> : null}
                </td>
                <td className="small">{EMAIL_LABELS[a.emailStatus]}</td>
                <td className="small">
                  {a.counts?.filled ?? 0} filled · {a.counts?.requiredNeedingInput ?? 0} required open
                </td>
                <td className="small muted">{when(a.updatedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {data.total > 20 ? (
          <div className="row">
            <button type="button" className="link" disabled={page === 1} onClick={() => setPage(page - 1)}>
              Previous
            </button>
            <span className="muted small">Page {page}</span>
            <button type="button" className="link" disabled={page * 20 >= data.total} onClick={() => setPage(page + 1)}>
              Next
            </button>
          </div>
        ) : null}
      </Card>
    </div>
  );
}
