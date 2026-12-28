// The office's own server, and nothing else. A request that changes something is a POST or a DELETE from this
// page: the browser itself says where it comes from, and the server checks that.

async function ask(method, url, body) {
  let res;
  try {
    res = await fetch(url, { method, cache: 'no-store', credentials: 'same-origin', ...(body !== undefined ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) });
  } catch { return { ok: false, status: 0, why: 'the office server did not answer' }; }
  let data = null; try { data = await res.json(); } catch { /* no body */ }
  if (!res.ok) return { ok: false, status: res.status, why: data?.why ?? (res.status === 403 ? 'open the office with its link again' : `the server said ${res.status}`), ...(data?.choices ? { choices: data.choices } : {}) };
  return { ok: true, status: res.status, data };
}

export const get = (url) => ask('GET', url);
export const post = (url, body) => ask('POST', url, body);
export const del = (url) => ask('DELETE', url);
export const q = (params) => Object.entries(params).filter(([, v]) => v != null).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');

// The stream of what happens. The browser connects again by itself when the line drops.
export function events(onEvent, onState = () => {}) {
  const es = new EventSource('/api/events');
  es.onmessage = (m) => { let e; try { e = JSON.parse(m.data); } catch { return; } onEvent(e); };
  es.onopen = () => onState(true); es.onerror = () => onState(false);
  return () => es.close();
}
