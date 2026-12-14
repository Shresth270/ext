import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { useLiveEvents } from '../api/useLiveEvents';
import { Badge, Card, Empty, Stat } from '../components/ui';
import { STAGE_LABELS, stageTone, when } from '../labels';

export default function Dashboard() {
  const [data, setData] = useState(null);
  const [profile, setProfile] = useState(null);
  const load = useCallback(() => {
    api('/dashboard').then(setData).catch(() => {});
    api('/profile').then(setProfile).catch(() => {});
  }, []);
  useEffect(load, [load]);
  useLiveEvents(() => load());

  if (!data) return <p className="muted">Loading…</p>;
  const t = data.totals;
  return (
    <div className="stack">
      <div className="page-head">
        <h1>Dashboard</h1>
        <Link className="btn btn-primary" to="/apply">
          New application
        </Link>
      </div>
      <div className="stats">
        <Stat label="Applications" value={t.applications} />
        <Stat label="Waiting for you" value={t.waitingForYou} tone={t.waitingForYou ? 'warn' : null} />
        <Stat label="In progress" value={t.inProgress} />
        <Stat label="Submitted (portal confirmed)" value={t.submitted} tone="good" />
        <Stat label="Confirmation emails" value={t.confirmationEmails} />
        <Stat label="Outcome unknown" value={t.outcomeUnknown} tone={t.outcomeUnknown ? 'bad' : null} />
      </div>

      <div className="grid-2">
        <Card title="Needs your attention">
          {data.pendingActions.length === 0 ? <Empty>Nothing is waiting for you.</Empty> : null}
          <ul className="list">
            {data.pendingActions.map((a) => (
              <li key={a.id}>
                <Link to={`/applications/${a.application?._id}`}>
                  <strong>{a.application?.companyName}</strong> — {a.title}
                </Link>
                <small className="muted">{when(a.createdAt)}</small>
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Profile completeness">
          {profile ? (
            <>
              <div className="meter">
                <div style={{ width: `${profile.completeness.percent}%` }} />
              </div>
              <p>{profile.completeness.percent}% of the details most forms ask for.</p>
              {profile.completeness.missing.length ? (
                <p className="muted">
                  Missing: {profile.completeness.missing.map((m) => m.label).join(', ')}. These will show up as fields to fill by hand. <Link to="/profile">Complete profile</Link>
                </p>
              ) : null}
            </>
          ) : null}
        </Card>
      </div>

      <Card title="Recent applications" actions={<Link to="/history">View all</Link>}>
        {data.recent.length === 0 ? <Empty>No applications yet.</Empty> : null}
        <table className="table">
          <tbody>
            {data.recent.map((a) => (
              <tr key={a._id}>
                <td>
                  <Link to={`/applications/${a._id}`}>{a.companyName}</Link>
                  <div className="muted small">{a.jobTitle}</div>
                </td>
                <td>
                  <Badge tone={stageTone(a.stage)}>{STAGE_LABELS[a.stage]}</Badge>
                </td>
                <td className="small muted">{when(a.updatedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
