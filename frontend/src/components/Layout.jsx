import { useCallback, useEffect, useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { api } from '../api/client';
import { useLiveEvents } from '../api/useLiveEvents';
import { when } from '../labels';

const NAV = [
  ['/', 'Dashboard'],
  ['/profile', 'Professional Profile'],
  ['/resume/analyze', 'Resume Analyzer'],
  ['/resume/optimize', 'Resume Optimizer'],
  ['/jobs', 'Job Opportunities'],
  ['/apply', 'Application Automation'],
  ['/history', 'Application History'],
  ['/settings', 'Settings'],
];

export default function Layout({ children }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [notes, setNotes] = useState([]);
  const [open, setOpen] = useState(false);

  const load = useCallback(() => {
    api('/notifications?unread=true')
      .then((r) => setNotes(r.notifications))
      .catch(() => {});
  }, []);
  useEffect(load, [load]);
  useLiveEvents((evt) => {
    if (evt.type === 'notification') load();
  });

  async function markAll() {
    await api('/notifications/read', { method: 'POST', body: {} });
    setNotes([]);
    setOpen(false);
  }

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="logo">
          Job <strong>Maxxxing</strong>
        </div>
        <nav>
          {NAV.map(([to, label]) => (
            <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => (isActive ? 'active' : '')}>
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="who">{user?.name}</div>
          <button type="button" className="link" onClick={logout}>
            Sign out
          </button>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <div />
          <div className="bell-wrap">
            <button type="button" className="bell" onClick={() => setOpen(!open)} aria-label={`${notes.length} unread notifications`}>
              Notifications {notes.length ? <span className="bell-count">{notes.length}</span> : null}
            </button>
            {open && (
              <div className="bell-menu">
                {notes.length === 0 ? <p className="empty">You're all caught up.</p> : null}
                {notes.map((n) => (
                  <button
                    type="button"
                    key={n._id}
                    className="note"
                    onClick={() => {
                      setOpen(false);
                      if (n.application) navigate(`/applications/${n.application}`);
                    }}
                  >
                    <strong>{n.title}</strong>
                    <span>{n.message}</span>
                    <small>{when(n.createdAt)}</small>
                  </button>
                ))}
                {notes.length ? (
                  <button type="button" className="link" onClick={markAll}>
                    Mark all as read
                  </button>
                ) : null}
              </div>
            )}
          </div>
        </header>
        <main className="content">{children}</main>
      </div>
    </div>
  );
}
