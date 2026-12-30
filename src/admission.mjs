// The one gate every process of the company passes before it starts: a ticket step, a chat, a Setup command, a
// ClickUp run. A refusal means "not now", never "failed".
import crypto from 'node:crypto';
import { room } from './capacity.mjs';

const RECENT_MS = 20_000; // a process this young is not yet visible in the memory reading
const round1 = (n) => Math.round(n * 10) / 10;
// One process that mostly waits for its answer: JB's chat with a bot, a ClickUp read, a read of the limits. A busy
// processor does not hold it back, so JB is answered while the bots build. Memory still does.
const LIGHT = new Set(['chat', 'clickup', 'limits']);
const light = (req) => LIGHT.has(req.kind) || req.light === true || (req.kind === 'turn' && req.turn?.step === 'chat');

export function createAdmission({ store, readPc, floors, now = Date.now, ready = () => true }) {
  const active = new Map(); // attempt → { req, at }: the processes of this Dispatcher run
  let sealed = false; const STOPPING = 'the company is stopping';
  let isReady = ready;

  // One decision at a time.
  let decisions = Promise.resolve();
  const inTurn = (fn) => { const next = decisions.then(fn); decisions = next.catch(() => {}); return next; };

  // Everything about one ticket runs in that ticket's own queue, so a hold falls before a start or after it.
  const queues = new Map();
  const inTicketQueue = (ticket, fn) => {
    const next = (queues.get(ticket) ?? Promise.resolve()).then(fn);
    const tail = next.catch(() => {});
    queues.set(ticket, tail);
    tail.then(() => { if (queues.get(ticket) === tail) queues.delete(ticket); });
    return next;
  };

  const no = (why) => ({ ok: false, busy: true, why });

  function refusal(req, st, pc) {
    if (sealed) return STOPPING;
    if (!isReady()) return 'the Dispatcher is still starting';
    const waiting = req.ticket ? st.tickets[req.ticket]?.waiting : null;
    if (waiting?.hold) return `the ticket is on hold: ${waiting.hold}`;
    if (waiting?.jb) return 'JB has taken the ticket over';
    if (waiting?.door && (req.kind === 'turn' || req.kind === 'setup')) return 'the ticket waits for JB at the door';
    if (st.paused && req.kind !== 'clickup' && req.kind !== 'limits') return 'paused'; // reads JB asks for himself go on
    const young = [...active.values()].filter((a) => now() - a.at < RECENT_MS).length;
    const fits = room({ ...pc, availGb: round1(pc.availGb - young * floors.estGb) }, floors, { load: !light(req) });
    if (!fits.ok) return fits.why.join(', ');
    const running = [...active.values()].map((a) => a.req);
    if (req.bot && running.some((r) => r.bot === req.bot)) return `${req.bot} already has a process`;
    if (req.worktree && running.some((r) => r.worktree === req.worktree)) return 'the worktree already has a process';
    if (req.kind === 'clickup' && running.some((r) => r.kind === 'clickup')) return 'a ClickUp run is already going';
    return req.check?.(st) ?? null; // what only the one who asks knows about: it is asked in this same update
  }

  const admit = (req) => inTurn(async () => {
    let pc;
    try { pc = await readPc(); } catch (e) { return no(`the PC could not be read: ${e.message}`); }
    const attempt = `att-${crypto.randomUUID()}`; const at = now();
    let why = null;
    // The reservation and the attempt record are one write.
    await store.update((st) => {
      why = refusal(req, st, pc);
      if (why) return;
      st.attempts[attempt] = { kind: req.kind, bot: req.bot ?? null, ticket: req.ticket ?? null, ...(req.solve ? { solve: req.solve } : {}), messages: req.messages ?? [], startedAt: at };
      req.mark?.(st, attempt); // what the one who asks writes down along with it
      if (req.kind === 'turn' && req.turn && req.ticket && st.tickets[req.ticket]) st.tickets[req.ticket].turn = { ...req.turn, attempt, startedAt: at };
    });
    if (why) return no(why);
    active.set(attempt, { req, at });
    return { ok: true, attempt, release: () => { active.delete(attempt); } };
  });

  // Asked again right before a process is started: the company may have begun to stop since the gate let it through.
  const open = () => { if (sealed) throw Object.assign(new Error(STOPPING), { busy: true }); };

  async function startNow(req, spawn) {
    const r = await admit(req);
    if (!r.ok) return r;
    try {
      open(); const handle = await spawn(r.attempt); // the process exists when spawn returns
      return { ok: true, attempt: r.attempt, handle, release: r.release };
    } catch (e) {
      r.release();
      await store.update((st) => {
        delete st.attempts[r.attempt];
        if (req.ticket && st.tickets[req.ticket]?.turn?.attempt === r.attempt) st.tickets[req.ticket].turn = null;
      });
      return { ok: false, ...(e?.busy ? { busy: true } : {}), why: String(e?.message ?? e) };
    }
  }

  return {
    admit,
    start: (req, spawn) => (req.ticket ? inTicketQueue(req.ticket, () => startNow(req, spawn)) : startNow(req, spawn)),
    // Puts the ticket on hold and returns every attempt recorded for it, for the caller to stop.
    // check(ticket): asked, and allowed to change the ticket, in the very update that holds it. When it gives false,
    // nothing is held and the answer is null: two that want the same ticket can never both have it.
    holdTicket: (ticketId, reason, check = null) => inTicketQueue(ticketId, async () => {
      let attempts = [];
      await store.update((st) => {
        const t = st.tickets[ticketId] ?? {}; attempts = null; if (check && check(t) === false) return; st.tickets[ticketId] = t;
        t.waiting = { ...(t.waiting?.door ? { door: t.waiting.door } : {}), ...(t.waiting?.under ? { under: t.waiting.under } : {}), hold: reason };
        attempts = Object.entries(st.attempts).filter(([, a]) => a.ticket === ticketId).map(([id]) => id);
      });
      return attempts;
    }),
    active: () => [...active.entries()].map(([attempt, a]) => ({ ...a.req, attempt })),
    setReady: (fn) => { isReady = fn; },
    // The company stops: from here on nothing starts any more.
    seal: () => { sealed = true; }, open,
  };
}
