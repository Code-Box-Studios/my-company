// A runner for tests and for the demo: turns that play a script and start no process.
// A script entry is { events?, effect?: (opts) => Promise<void>, ok?: boolean, hang?: boolean, error?, sessionId? },
// used in order. A script that has run out gives turns that end ok and do nothing.
export function fakeRunner(script = []) {
  const calls = []; let n = 0;
  function startTurn(opts) {
    const entry = script[n++] ?? {}; const listeners = []; let stopped = false; let release;
    const hung = new Promise((r) => { release = r; }); const sent = [];
    calls.push({ ...opts, sent });
    const sessionId = entry.sessionId ?? opts.sessionId ?? `fake-${calls.length}`;
    const done = (async () => {
      await null; // listeners attached right after startTurn get every event
      const emit = (e) => { for (const fn of listeners) fn(e); };
      emit({ kind: 'session', sessionId });
      for (const e of entry.events ?? []) { if (stopped) break; emit(e); }
      if (!stopped && entry.effect) await entry.effect(opts);
      if (entry.hang && !stopped) await hung;
      const ok = !stopped && entry.ok !== false;
      const error = stopped ? 'stopped' : ok ? null : entry.error ?? 'the turn failed';
      emit({ kind: 'end', ok, costUsd: null, error });
      return { ok, sessionId, costUsd: null, error, refused: (entry.events ?? []).filter((e) => e.kind === 'refused').map((e) => e.summary), model: opts.model ?? null, notes: [] };
    })();
    return { pid: null, attempt: opts.attempt, done, on: (fn) => { listeners.push(fn); }, send: (text) => { if (stopped) return false; sent.push(text); return true; }, stop: async () => { stopped = true; release(); await done; } };
  }
  return { startTurn, calls };
}
