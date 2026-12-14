// Opens (or re-focuses) the live browser tab of an application.
//
// Browsers only allow a new tab from a click, so call these synchronously in
// the click handler, before any await. The main app tab is named "jm-main" so
// links in the live tab bring you back to it.
const nameFor = (id) => `jm-live-${id}`;

export function openLiveTab(id) {
  if (!window.name) window.name = 'jm-main';
  return window.open(`/live/${id}`, nameFor(id));
}

// For when the application id is not known yet: open a placeholder tab now,
// then point it at the application with `go(id)` (or `close()` on failure).
export function reserveLiveTab() {
  if (!window.name) window.name = 'jm-main';
  const tab = window.open('', '_blank');
  if (tab) {
    try {
      tab.document.title = 'Starting… — Job Maxxxing';
      tab.document.body.innerHTML = '<p style="font:16px system-ui,sans-serif;color:#475569;padding:32px">Starting the live browser…</p>';
    } catch {
      /* not same-origin yet: harmless */
    }
  }
  return {
    blocked: !tab,
    go(id) {
      if (!tab || tab.closed) return false;
      tab.name = nameFor(id);
      tab.location.replace(`/live/${id}`);
      return true;
    },
    close() {
      if (tab && !tab.closed) tab.close();
    },
  };
}
