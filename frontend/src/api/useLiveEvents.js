// Live updates over Server-Sent Events. Gets a single-use ticket first (so
// the JWT never appears in a URL), then listens. Reconnects with a fresh
// ticket if the connection drops.
import { useEffect, useRef } from 'react';
import { api } from './client';

const EVENTS = ['application.updated', 'humanAction.created', 'humanAction.updated', 'notification'];

export function useLiveEvents(onEvent, enabled = true) {
  const handler = useRef(onEvent);
  handler.current = onEvent;

  useEffect(() => {
    if (!enabled) return undefined;
    let source = null;
    let stopped = false;
    let retryTimer = null;

    async function connect() {
      try {
        const { ticket } = await api('/stream/ticket', { method: 'POST' });
        if (stopped) return;
        source = new EventSource(`/api/stream?ticket=${encodeURIComponent(ticket)}`);
        for (const type of EVENTS) {
          source.addEventListener(type, (e) => {
            try {
              handler.current(JSON.parse(e.data));
            } catch {
              /* ignore malformed */
            }
          });
        }
        source.onerror = () => {
          source.close();
          if (!stopped) retryTimer = setTimeout(connect, 3000);
        };
      } catch {
        if (!stopped) retryTimer = setTimeout(connect, 5000);
      }
    }
    connect();
    return () => {
      stopped = true;
      clearTimeout(retryTimer);
      if (source) source.close();
    };
  }, [enabled]);
}
