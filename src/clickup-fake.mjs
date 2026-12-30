// A made-up ClickUp for the tests and for the demo, behind the real createClickup: the fake stands where the
// headless Claude run would be and answers in the same stream format. Every update the "model" tries goes through
// the real decide() of the guard. Nothing in here reaches ClickUp.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openState } from './state.mjs';
import { createAdmission } from './admission.mjs';
import { createClickup, tool } from './clickup.mjs';
import { decide as guard } from './hooks/clickup-guard.mjs';
import { decide as readGuard } from './hooks/read-guard.mjs';

export const STATUSES = ['backlog', 'selected for development', 'paused', 'in progress', 'dev review', 'ready for qa', 'deployed on qa', 'qa in progress', 'qa failed', 'ready for release', 'done'];
export const ME = { id: 7, username: 'JB', email: 'jb@scratch.invalid' };
export const CFG = { repos: [{ name: 'oxygenrx-frontend', clickupLists: ['L1', 'SHARED'] }, { name: 'oxygenrx-scheduling', clickupLists: ['L2', 'SHARED'] }] };

// calls: [{ tool, input, data, error? }] → the stream-json text of a run that made them
export function stream(calls) {
  const lines = [{ type: 'system', subtype: 'init', tools: ['ToolSearch'] }];
  calls.forEach((c, i) => {
    lines.push({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `u${i}`, name: tool(c.tool), input: c.input ?? {} }] } });
    lines.push({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `u${i}`, ...(c.error ? { is_error: true, content: `PreToolUse:${tool(c.tool)} hook error: ${c.error}` } : { content: [{ type: 'text', text: JSON.stringify(c.data) }] }) }] } });
  });
  lines.push({ type: 'result', subtype: 'success', is_error: false });
  return `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`;
}

// A posted text as ClickUp gives it back later.
const asRead = (text) => { const who = []; const lines = text.replace(/\[(@[^\]]+)\]\(#user_mention#\d+\)/g, (_, n) => { who.push(n); return ''; }).split('\n').map((l) => l.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^\s*(#{1,6}\s+|[-*]\s+|\d+\.\s+)/, '').replace(/[*`]/g, '')); return lines.join('\n') + (who.length ? `\n${who.join('')}` : ''); };

const dirs = [];
export const cleanup = () => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); };

// statuses: { id: status }. opts: tries, updateDoesNothing, refuse (a status name that never takes), assignees
// { id: [userId] }, list { id: listId }, parent { id: parentId }, statuses (the list's own), comments false, pages
// (for the list read: the calls, or a function (spec, w) → calls that makes them from the tasks as they are now),
// afterRead, lists, names { id: task name }, fields { id: more fields of the task }, commentsData (a list, or a
// function (id) → list), and store + admission to use the caller's own instead of new ones.
// w.afterRead and w.onMutation can also be set later; afterRead is used once.
// For the reads of a snapshot (runs held to a list of calls): attachments { id: [{ id, title, extension, size }] },
// links { id: [other id] }, replies { commentId: [comment] }. A task's comments are newest first and come 25 a page.
// w.guarded lists those runs. w.tries(listed, spec) → the calls the made-up model makes instead of the listed ones;
// w.posted lists the comments that went out; each is then read as ClickUp gives it back, without its marks. w.hide(comment) →
// true keeps one from being read. w.mute: a comment is posted and no answer comes. w.breaksLate: the run fails after its calls.
// w.stuck: a status is asked for and stays as it was. w.breaks(spec) → true makes the run fail; w.beforeAnswer(spec) is awaited before a guarded run answers.
export async function fakeWorld(statuses = {}, opts = {}) {
  let store = opts.store; let admission = opts.admission;
  if (!store) { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'company-clickup-')); dirs.push(dir); store = await openState(dir); }
  admission ??= createAdmission({ store, readPc: async () => ({ availGb: 20, pressure: 0, load1: 1, cores: 16 }), floors: { availGb: 4, pressure: 10, estGb: 0.6 } });
  const tasks = {};
  for (const [id, status] of Object.entries(statuses)) tasks[id] = { id, name: opts.names?.[id] ?? `[OE-${id}] made-up ${id}`, status, markdown_description: `SECRET-TEXT-OF-${id}`, assignees: (opts.assignees?.[id] ?? [ME.id]).map((u) => ({ id: u, username: `user-${u}`, email: `u${u}@scratch.invalid` })), list: { id: opts.list?.[id] ?? 'L1', name: 'made-up list' }, ...(opts.parent?.[id] ? { parent: opts.parent[id] } : {}), ...(opts.fields?.[id] ?? {}) };
  const view = (id) => { const t = tasks[id]; return t && { ...t, url: `https://scratch.invalid/${id}`, subtasks: Object.values(tasks).filter((x) => x.parent === id).map((x) => ({ id: x.id, name: x.name, status: x.status })), available_statuses: (opts.statuses ?? STATUSES).map((status) => ({ status, type: status === (opts.closed ?? 'done') ? 'closed' : 'custom' })) }; };
  const w = { store, admission, tasks, mutations: [], prompts: [], specs: [], reads: [], description: (id) => `SECRET-TEXT-OF-${id}`, comments: opts.commentsData ?? [{ id: 'c1', comment_text: 'made-up comment', user: { id: 9, username: 'QA' }, date: '1000' }] };
  w.afterRead = opts.afterRead ?? null; w.onMutation = null;
  w.attachments = opts.attachments ?? {}; w.links = opts.links ?? {}; w.replies = opts.replies ?? {}; w.guarded = []; w.tries = null; w.breaks = null; w.beforeAnswer = null;
  const short = (name) => String(name).slice(tool('').length);
  w.posted = []; w.hide = null; w.mute = false; w.breaksLate = false; w.now = opts.now ?? Date.now; let nextComment = 700000;
  const saidOf = (id) => [...w.posted.filter((c) => c.task === id && !w.hide?.(c)).map((c) => ({ id: c.id, comment_text: asRead(c.text), user: { id: ME.id, username: ME.username }, date: String(c.at) })).reverse(), ...((typeof w.comments === 'function' ? w.comments(id) : w.comments) ?? [])];
  // What the connector answers to one call of a snapshot read. Nothing: the call comes back empty.
  const answer = (name, input) => {
    if (name === 'clickup_get_task') {
      const t = view(input.task_id); if (!t) return undefined;
      const inc = new Set(input.include ?? []); const d = { ...t };
      if (!inc.has('description')) delete d.markdown_description;
      if (!inc.has('subtasks')) delete d.subtasks;
      if (inc.has('attachments')) d.attachments = (w.attachments[t.id] ?? []).map((a) => ({ mimetype: 'text/markdown', ...a }));
      if (inc.has('linked_tasks')) d.linked_tasks = (w.links[t.id] ?? []).map((other) => ({ task_id: t.id, link_id: other }));
      if (!input.expand_statuses) delete d.available_statuses;
      return d;
    }
    if (name === 'clickup_get_task_comments') {
      if (opts.comments === false || !tasks[input.task_id]) return undefined;
      const all = saidOf(input.task_id); const from = input.start_id != null ? all.findIndex((c) => String(c.id) === String(input.start_id)) + 1 : 0;
      const page = all.slice(from, from + 25); return { comments: page, count: page.length };
    }
    if (name === 'clickup_create_comment') { const id = String(nextComment += 1); w.posted.push({ id, task: input.entity_id, text: input.comment_text, at: w.now() }); w.onPost?.(w.posted.at(-1)); return w.mute ? undefined : { success: true, comment_id: id }; }
    if (name === 'clickup_get_threaded_comments') return { comments: w.replies[input.comment_id] ?? [] };
    if (name === 'clickup_download_task_attachment') {
      const has = (w.attachments[input.task_id] ?? []).some((a) => String(a.id) === String(input.attachment_id));
      return has ? { success: true, task_id: input.task_id, attachment_id: input.attachment_id, url: `https://t0.p.clickup-attachments.com/made-up/${encodeURIComponent(input.attachment_id)}?authz_token=MADE-UP-TOKEN` } : { success: false };
    }
    return undefined;
  };
  // A run held to a list of calls. The made-up model makes the listed calls, each goes through the real decide()
  // of the read guard, as the hook would, and what the guard decided is written where the hook writes it.
  const guardedRun = (spec) => {
    const dir = spec.env?.COMPANY_READ_GUARD; let listed = null;
    try { listed = JSON.parse(fs.readFileSync(path.join(dir, 'calls.json'), 'utf8')); } catch { listed = null; }
    w.guarded.push({ calls: listed ?? [], tools: spec.tools, secret: Boolean(spec.secret) });
    const done = (async () => {
      await w.beforeAnswer?.(spec);
      if (w.breaks?.(spec)) throw new Error('the made-up run broke');
      const tries = w.tries?.(listed ?? [], spec) ?? (listed ?? []); const used = []; const calls = []; const lines = [];
      for (const k of tries) {
        const d = readGuard({ tool_name: k.tool, tool_input: k.input }, listed, used);
        lines.push(JSON.stringify({ tool_name: k.tool, allow: d.allow, reason: d.reason ?? null }));
        if (!d.allow) { calls.push({ tool: short(k.tool), input: k.input, error: d.reason }); continue; }
        if (d.index != null) { used.push(d.index); try { fs.writeFileSync(path.join(dir, `used-${d.index}`), ''); } catch { /* as below */ } }
        const data = answer(short(k.tool), k.input ?? {});
        if (data !== undefined) calls.push({ tool: short(k.tool), input: k.input, data });
      }
      try { fs.appendFileSync(path.join(dir, 'decisions.jsonl'), lines.map((l) => `${l}\n`).join('')); } catch { /* the folder is gone: the run was given up */ }
      if (w.breaksLate) throw new Error('the made-up run broke'); return { out: stream(calls), code: 0 };
    })();
    return { done, stop: () => {} };
  };

  const startRun = (spec) => {
    w.prompts.push(spec.prompt); w.specs.push(spec);
    if (spec.guarded) return guardedRun(spec);
    const has = (name) => spec.tools.includes(tool(name)); const calls = [];
    const asked = /task_id "([^"]+)"/.exec(spec.prompt)?.[1];
    if (has('clickup_get_user')) calls.push({ tool: 'clickup_get_user', input: {}, data: ME });
    if (has('clickup_filter_tasks')) calls.push(...(typeof opts.pages === 'function' ? opts.pages(spec, w) : opts.pages ?? []));
    if (has('clickup_get_task')) {
      w.reads.push(asked);
      if (view(asked)) calls.push({ tool: 'clickup_get_task', input: { task_id: asked, include: ['description', 'subtasks'], expand_statuses: true }, data: view(asked) });
      const said = typeof w.comments === 'function' ? w.comments(asked) : w.comments;
      if (opts.comments !== false) calls.push({ tool: 'clickup_get_task_comments', input: { task_id: asked }, data: { comments: said, count: said.length } });
    }
    if (has('clickup_update_task')) {
      const expect = { task: spec.env.COMPANY_EXPECT_TASK, status: spec.env.COMPANY_EXPECT_STATUS }; let seen = 0;
      for (const input of opts.tries ?? [{ task_id: expect.task, status: expect.status }]) {
        const d = guard({ tool_name: tool('clickup_update_task'), tool_input: input }, expect, seen);
        if (!d.allow) { calls.push({ tool: 'clickup_update_task', input, error: d.reason }); continue; }
        seen += 1; w.mutations.push(input); w.onMutation?.(input);
        if (!opts.updateDoesNothing && !w.stuck && input.status !== opts.refuse && tasks[input.task_id]) tasks[input.task_id].status = input.status;
        calls.push({ tool: 'clickup_update_task', input, data: { id: input.task_id, status: input.status } });
      }
    }
    const done = (async () => { if (has('clickup_get_task') && w.afterRead) { const fn = w.afterRead; w.afterRead = null; await fn(w); } return { out: stream(calls), code: 0 }; })();
    return { done, stop: () => {} };
  };
  // The same made-up ClickUp behind another gate: what a Dispatcher gets after a restart.
  w.clickupFor = (gate) => createClickup({ admission: gate, settingsOf: () => ({ model: 'haiku', effort: 'low' }), startRun, store, lists: () => opts.lists ?? [] });
  w.clickup = w.clickupFor(admission);
  return w;
}
