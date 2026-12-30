// A runner for tests and for the demo: turns that play a script and start no process.
// The script is a list of entries used in order, or a function (opts, n) → entry. An entry is
// { events?, afterHang?, effect?: (opts) => Promise<void>, ok?: boolean, hang?: boolean, error?, sessionId?, silent?, deaf?, throw? }.
// deaf: words sent into the running turn are not taken.
// `silent`: the CLI ends before it has named its conversation.
// An event can be a function (opts) → event | nothing: it runs in its place, so a test can change a file between
// two events.
// A turn with `hang` waits until it is stopped or until finish() lets it go on; its `afterHang` events and its
// effect come after that. An entry with `throw` is a CLI that could not be started.
// A script that has run out gives turns that end ok and do nothing.
export function fakeRunner(script = []) {
  const calls = []; const open = new Set(); const spawnHooks = []; let n = 0;
  function startTurn(opts) {
    const entry = (typeof script === 'function' ? script(opts, n) : script[n]) ?? {}; n += 1;
    if (entry.throw) { calls.push({ ...opts, sent: [], hanging: false, ended: true, done: Promise.resolve() }); throw new Error(entry.throw); }
    const listeners = []; const sent = []; let stopped = false; let release;
    const hung = new Promise((r) => { release = r; });
    const call = { ...opts, sent, hanging: Boolean(entry.hang), ended: false };
    calls.push(call);
    const sessionId = entry.sessionId ?? opts.sessionId ?? `fake-session-${calls.length}`;
    const done = (async () => {
      await null; // listeners attached right after startTurn get every event
      const emit = (e) => { for (const fn of listeners) fn(e); };
      const play = async (list) => { for (const e of list ?? []) { if (stopped) break; const made = typeof e === 'function' ? await e(opts) : e; if (made) emit(made); } };
      if (!entry.silent) emit({ kind: 'session', sessionId });
      await play(entry.events);
      if (entry.hang && !stopped) await hung;
      await play(entry.afterHang);
      if (!stopped && entry.effect) await entry.effect(opts);
      const ok = !stopped && entry.ok !== false;
      const error = stopped ? 'stopped' : ok ? null : entry.error ?? 'the turn failed';
      emit({ kind: 'end', ok, costUsd: entry.costUsd ?? null, error });
      call.ended = true; open.delete(turn);
      return { ok, sessionId, costUsd: entry.costUsd ?? null, error, refused: (entry.events ?? []).filter((e) => e.kind === 'refused').map((e) => e.summary), model: opts.model ?? null, notes: [] };
    })();
    const turn = {
      pid: null, attempt: opts.attempt, done, ticket: opts.ticket ?? null,
      on: (fn) => { listeners.push(fn); },
      send: (text) => { if (stopped || call.ended || entry.deaf) return false; sent.push(text); return true; },
      stop: async () => { stopped = true; release(); await done; },
      finish: () => { call.hanging = false; release(); },
    };
    call.done = done; open.add(turn);
    for (const fn of spawnHooks) fn(opts, turn);
    return turn;
  }
  return {
    startTurn, calls,
    onSpawn: (fn) => { spawnHooks.push(fn); },
    // Lets every hanging turn go on to its effect and its end.
    finish: () => { for (const t of open) t.finish(); },
    alive: (ticket) => [...open].filter((t) => ticket == null || t.ticket === ticket).length,
    // Resolves when every turn that is not hanging has ended.
    settled: async () => { for (;;) { const waiting = calls.filter((c) => !c.hanging && !c.ended); if (!waiting.length) return; await Promise.all(waiting.map((c) => c.done)); } },
  };
}
