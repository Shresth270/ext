// Small fetch wrapper: adds the JWT, parses JSON, turns API errors into
// Error objects with `code` and `details` so pages can show them.
const TOKEN_KEY = 'jm_token';

export function getToken() {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* storage unavailable */
  }
}

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message || `Request failed (${status})`);
    this.status = status;
    this.code = body?.error?.code;
    this.details = body?.error?.details;
  }
}

export async function api(path, { method = 'GET', body, form } = {}) {
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`/api${path}`, { method, headers, body: payload });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (res.status === 401 && token) {
    setToken(null);
    window.dispatchEvent(new Event('jm:logout'));
  }
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

export function errorText(err) {
  if (!err) return '';
  const details = Array.isArray(err.details) ? err.details.map((d) => `${d.path ? `${d.path}: ` : ''}${d.message}`).join(' · ') : '';
  return details ? `${err.message} — ${details}` : err.message;
}
