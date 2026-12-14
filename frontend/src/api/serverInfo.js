// What the server is set up for (e.g. whether the bot's Chrome is visible).
// Loaded once and shared.
import { useEffect, useState } from 'react';
import { api } from './client';

let cache = null;
export function loadServerInfo() {
  if (!cache) {
    cache = api('/meta').catch(() => {
      cache = null;
      return {};
    });
  }
  return cache;
}

export function useServerInfo() {
  const [info, setInfo] = useState(null);
  useEffect(() => {
    let live = true;
    loadServerInfo().then((i) => live && setInfo(i));
    return () => {
      live = false;
    };
  }, []);
  return info;
}

// Each application opens as a real tab in the bot's visible Chrome window.
export const chromeTabs = (info) => Boolean(info?.browser?.visible && info?.browser?.tabs);
