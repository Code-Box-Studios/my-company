// ClickUp, through the connector of JB's Claude account. Every call is one small headless Claude run that passes
// the admission gate first. Three reads (who JB is, his list, one ticket) and one write (a status), and the write
// goes out only past the guard of src/hooks/clickup-guard.mjs.
import fs from 'node:fs';
import path from 'node:path';

const P = 'mcp__claude_ai_ClickUp__';
export const tool = (name) => `${P}${name}`;
export const ACTIVE = ['selected for development', 'in progress', 'dev review', 'ready for qa', 'qa failed', 'paused'];
export const WITH_QA = ['deployed on qa', 'qa in progress'];
export const TASK_ID = /^[0-9A-Za-z_-]{1,32}$/; // nothing that could say more than an id inside a prompt
const STATUS_NAME = /^[0-9A-Za-z][0-9A-Za-z _-]{0,48}$/;
const FIELDS = ['status', 'priority', 'tags', 'list'];
const MAX_PAGES = 20;
const sameSet = (a, b) => Array.isArray(a) && a.length === b.length && b.every((x) => a.includes(x));

// The stream of one run → the ClickUp calls that got an answer, in the order they were made.
export function parseRun(out) {
  const uses = new Map();
  for (const line of String(out ?? '').split('\n')) {
    if (!line.startsWith('{')) continue;
    let o; try { o = JSON.parse(line); } catch { continue; }
    const content = Array.isArray(o.message?.content) ? o.message.content : [];
    if (o.type === 'assistant') for (const b of content) if (b.type === 'tool_use' && typeof b.name === 'string' && b.name.startsWith(P)) uses.set(b.id, { tool: b.name.slice(P.length), input: b.input ?? {} });
    if (o.type !== 'user') continue;
    for (const b of content) {
      const use = b.type === 'tool_result' ? uses.get(b.tool_use_id) : null;
      if (!use || b.is_error) continue;
      const text = typeof b.content === 'string' ? b.content : (b.content ?? []).map((c) => c.text ?? '').join('');
      try { use.data = JSON.parse(text); } catch { /* not JSON: no answer to use */ }
    }
  }
  return [...uses.values()].filter((u) => u.data !== undefined);
}

// Which page is wrong, or null when the pages run 0, 1, 2 … to one that says there is no more.
function incomplete(pages, label) {
  if (!pages.length) return `${label}: page 0 is missing`;
  for (let i = 0; i < pages.length; i++) {
    const n = pages[i].input.page ?? 0;
    if (n < i) return `${label}: page ${n} came twice`;
    if (n > i) return `${label}: page ${i} is missing`;
  }
  if (pages.at(-1).data.has_more !== false) return pages.length >= MAX_PAGES ? `${label}: no end after ${MAX_PAGES} pages` : `${label}: page ${pages.length} is missing`;
  return null;
}

const priorityOf = (p) => (typeof p === 'string' ? p : p?.priority ?? '');
const tagsOf = (t) => (Array.isArray(t) ? t : []).map((x) => (typeof x === 'string' ? x : x?.name)).filter((x) => typeof x === 'string'); // a task with no tag has no `tags` key
const idOf = (v) => (v == null ? null : String(typeof v === 'object' ? v.id ?? '' : v) || null);

export function rowOf(t) {
  return { id: String(t.id), status: String(t.status ?? ''), priority: priorityOf(t.priority), name: String(t.name ?? ''), tags: tagsOf(t.tags), listId: idOf(t.list), parentId: null }; // the list read cannot ask for the parent
}

// Names only: an email address is dropped here and never reaches the state or the page.
export function ticketOf(d, comments) {
  const person = (u) => ({ id: String(u?.id ?? ''), username: String(u?.username ?? '') });
  return {
    id: String(d.id), name: String(d.name ?? ''), url: String(d.url ?? ''), status: String(d.status ?? ''), statusColor: String(d.status_color ?? ''),
    statuses: Array.isArray(d.available_statuses) ? d.available_statuses.map((s) => String(s.status)) : null,
    closedStatuses: Array.isArray(d.available_statuses) ? d.available_statuses.filter((s) => s.type === 'closed' || s.type === 'done').map((s) => String(s.status)) : [],
    priority: priorityOf(d.priority), tags: tagsOf(d.tags), type: String(d.task_type ?? ''),
    description: String(d.markdown_description ?? d.text_content ?? d.description ?? '').slice(0, 20000),
    creator: String(d.creator?.username ?? ''), assignees: (d.assignees ?? []).map(person).filter((u) => u.id),
    listId: idOf(d.list), list: String(d.list?.name ?? ''), folder: String(d.folder?.name ?? ''), parentId: idOf(d.parent),
    created: Number(d.date_created) || 0, updated: Number(d.date_updated) || 0, due: Number(d.due_date) || 0, timeSpent: Number(d.time_spent) || 0,
    subtasks: (d.subtasks ?? []).map((x) => ({ id: String(x.id), name: String(x.name ?? ''), status: String(x.status ?? '') })),
    comments: comments ? comments.map((m) => ({ by: String(m.user?.username ?? ''), at: Number(m.date) || 0, text: String(m.comment_text ?? '').slice(0, 4000) })) : null,
    ...(comments ? {} : { commentsWhy: 'the comments did not come back' }),
  };
}

// startRun({ kind, tools, prompt, env, attempt, model, effort }) → { done: Promise<{ out }> }: the process exists
// when it returns. lists() gives the ClickUp list ids of the configured repos.
export function createClickup({ admission, settingsOf, startRun, store, lists = () => [] }) {
  async function run(kind, tools, prompt, { forTicket = null, env = {}, guarded = false, secret = false } = {}) {
    const s = settingsOf?.() ?? {};
    const r = await admission.start({ kind: 'clickup', ticket: forTicket }, (attempt) => startRun({ kind, tools: tools.map(tool), prompt, env, attempt, model: s.model ?? null, effort: s.effort ?? null, ...(guarded ? { guarded: true } : {}), ...(secret ? { secret: true } : {}) }));
    if (!r.ok) return { ok: false, ...(r.busy ? { busy: true } : {}), why: r.why };
    try { const end = await r.handle.done; return { ok: true, runs: parseRun(end?.out) }; }
    catch (e) { return { ok: false, why: `the ClickUp run broke: ${e?.message ?? e}` }; }
    finally { r.release(); await store.update((st) => { delete st.attempts[r.attempt]; }); }
  }
  // A read held to a list: calls = [{ tool: short name, input }]. The guard (src/hooks/read-guard.mjs) lets through
  // exactly these, by the connector's full tool name, and nothing else. → { ok, runs, refused: reasons }
  async function guardedRun(names, calls, prompt, { forTicket = null, secret = false } = {}) {
    const root = path.join(store.dir, 'guards'); fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    const dir = fs.mkdtempSync(path.join(root, 'r-'));
    try {
      fs.writeFileSync(path.join(dir, 'calls.json'), JSON.stringify(calls.map((c) => ({ tool: tool(c.tool), input: c.input }))), { mode: 0o600 });
      const r = await run('clickup-read', names, prompt, { forTicket, env: { COMPANY_READ_GUARD: dir }, guarded: true, secret });
      if (!r.ok) return r;
      let refused = []; try { refused = fs.readFileSync(path.join(dir, 'decisions.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((d) => !d.allow).map((d) => String(d.reason ?? '')); } catch { /* the guard was not asked */ }
      return { ok: true, runs: r.runs, refused };
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
  const load = (names) => `load ${names.length > 1 ? 'them' : 'it'} with ToolSearch first, query "select:${names.map(tool).join(',')}"`;
  const END = 'Call no other tool. Then answer with the single word: done.';

  // Who JB is in ClickUp. Read once, then kept in the state.
  async function me() {
    const known = store.get().me;
    if (known?.id) return { ok: true, me: known };
    const r = await run('clickup-read', ['clickup_get_user'], `Use the ClickUp connector tool clickup_get_user (${load(['clickup_get_user'])}). Call it once with no arguments. ${END}`);
    if (!r.ok) return r;
    const d = r.runs.find((x) => x.tool === 'clickup_get_user')?.data; const u = d?.user ?? d;
    if (u?.id == null) return { ok: false, why: 'ClickUp did not say who JB is' };
    const mine = { id: String(u.id), username: String(u.username ?? '') };
    await store.update((st) => { st.me = mine; });
    return { ok: true, me: mine };
  }

  // JB's tickets: the active ones and the ones QA holds, each group read to its last page. Ok only when every
  // page of both groups is there and each answers the question that was asked.
  async function list() {
    const ids = lists().map(String); const rows = []; const seen = new Set();
    for (const [label, statuses] of [['the active tickets', ACTIVE], ['the tickets QA holds', WITH_QA]]) {
      const input = { ...(ids.length ? { list_ids: ids } : {}), assignees: ['me'], statuses, include_closed: false, fields: FIELDS, order_by: 'updated' };
      const asked = Object.entries(input).map(([k, v]) => `${k} ${JSON.stringify(v)}`).join(', ');
      const r = await run('clickup-read', ['clickup_filter_tasks'], `Use the ClickUp connector tool clickup_filter_tasks (${load(['clickup_filter_tasks'])}). Call it with exactly: ${asked}, page 0. If its answer has has_more true, call it again with the same input and page set to next_page, and go on until has_more is false, at most ${MAX_PAGES} calls. ${END}`);
      if (!r.ok) return r;
      const pages = r.runs.filter((x) => x.tool === 'clickup_filter_tasks' && Array.isArray(x.data?.tasks) && sameSet(x.input.assignees, ['me']) && sameSet(x.input.statuses, statuses) && (!ids.length || sameSet((x.input.list_ids ?? []).map(String), ids)));
      const why = incomplete(pages, label);
      if (why) return { ok: false, why };
      for (const pg of pages) for (const t of pg.data.tasks) { if (t?.id == null || seen.has(String(t.id))) continue; seen.add(String(t.id)); rows.push(rowOf(t)); }
    }
    return { ok: true, rows };
  }

  // One ticket, fresh: the task with its subtasks, its parent's id and its list's statuses, and its comments.
  async function ticket(id, forTicket = null) {
    if (!TASK_ID.test(String(id))) return { ok: false, why: 'that is not a ClickUp task id' };
    const r = await run('clickup-read', ['clickup_get_task', 'clickup_get_task_comments'],
      `Use the ClickUp connector tools clickup_get_task and clickup_get_task_comments (${load(['clickup_get_task', 'clickup_get_task_comments'])}). First call clickup_get_task with exactly: task_id "${id}", include ["description","subtasks"], expand_statuses true. Then call clickup_get_task_comments with exactly: task_id "${id}". ${END}`, { forTicket });
    if (!r.ok) return r;
    const t = r.runs.find((x) => x.tool === 'clickup_get_task' && x.data && String(x.data.id) === String(id));
    if (!t) return { ok: false, why: 'ClickUp did not return the task' };
    const c = r.runs.find((x) => x.tool === 'clickup_get_task_comments' && String(x.input.task_id) === String(id) && Array.isArray(x.data?.comments));
    return { ok: true, ticket: ticketOf(t.data, c ? c.data.comments : null) };
  }

  // The one write. The run gets the task, the status and a new empty guard folder in its environment; the guard
  // lets through that task, that status and one call. The prompt holds the id and the status name and no ticket
  // text. Whether the status took is for the caller to read back.
  async function update(id, status, forTicket = null) {
    if (!TASK_ID.test(String(id))) return { ok: false, why: 'that is not a ClickUp task id' };
    if (!STATUS_NAME.test(String(status))) return { ok: false, why: 'that is not a status name' };
    const root = path.join(store.dir, 'guards'); fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    const guardDir = fs.mkdtempSync(path.join(root, 'g-'));
    try {
      const r = await run('clickup-status', ['clickup_update_task'], `Use the ClickUp connector tool clickup_update_task (${load(['clickup_update_task'])}). Call it once with exactly: task_id "${id}", status "${status}". Pass no other field. ${END}`,
        { forTicket, env: { COMPANY_EXPECT_TASK: String(id), COMPANY_EXPECT_STATUS: String(status), COMPANY_GUARD_DIR: guardDir } });
      if (!r.ok) return r;
      let decisions = []; try { decisions = fs.readFileSync(path.join(guardDir, 'decisions.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { /* the guard was not asked */ }
      return { ok: true, sent: r.runs.filter((x) => x.tool === 'clickup_update_task').length, blocked: decisions.filter((d) => !d.allow).map((d) => d.reason) };
    } finally { fs.rmSync(guardDir, { recursive: true, force: true }); }
  }

  return { me, list, ticket, update };
}
