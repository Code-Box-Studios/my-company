// The office's own server over a world of the tests, and what a page of JB's asks it.
import http from 'node:http';
import { createServer } from '../../src/server.mjs';

const servers = []; const key = 'k'.repeat(40);
export const closeServers = async () => { for (const s of servers.splice(0)) { s.closeAllConnections?.(); await new Promise((r) => { s.close(r); }); } };
export async function serve(w, deps = {}) {
  w.pokes = 0; const server = createServer({ cfg: w.cfg, store: w.store, dispatcher: w.d, clickup: w.clickup, key, deps: { home: w.r.root, poke: () => { w.pokes += 1; }, readPc: async () => ({ availGb: 20, memPct: 30, pressure: 0, load1: 1, cores: 16 }), ...deps } });
  servers.push(server); await new Promise((r) => { server.listen(0, '127.0.0.1', r); }); const { port } = server.address();
  const req = (method, url, body) => new Promise((resolve, reject) => {
    const text = body ? JSON.stringify(body) : null; const headers = { host: `localhost:${port}`, cookie: `office_key_${port}=${key}`, ...(text ? { origin: `http://localhost:${port}`, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) } : {}) };
    const r = http.request({ host: '127.0.0.1', port, method, path: url, headers }, (res) => { const all = []; res.on('data', (d) => all.push(d)); res.on('end', () => { const raw = Buffer.concat(all); resolve({ status: res.statusCode, type: res.headers['content-type'], raw, json: () => JSON.parse(raw) }); }); }); r.on('error', reject); r.end(text ?? undefined);
  });
  w.read = (url) => req('GET', url); w.answer = (id, choice, text) => req('POST', '/api/door/answer', { id, ...(choice != null ? { choice } : {}), ...(text != null ? { text } : {}) }); return w;
}
