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

const dirs = [];
export const cleanup = () => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); };

// statuses: { id: status }. opts: tries, updateDoesNothing, refuse (a status name that never takes), assignees
// { id: [userId] }, list { id: listId }, parent { id: parentId }, statuses (the list's own), comments false, pages
// (for the list read: the calls, or a function (spec, w) → calls that makes them from the tasks as they are now),
// afterRead, lists, names { id: task name }, fields { id: more fields of the task }, commentsData (a list, or a
// function (id) → list), and store + admission to use the caller's own instead of new ones.
// w.afterRead and w.onMutation can also be set later; afterRead is used once.
export async function fakeWorld(statuses = {}, opts = {}) {
  let store = opts.store; let admission = opts.admission;
  if (!store) { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'company-clickup-')); dirs.push(dir); store = await openState(dir); }
  admission ??= createAdmission({ store, readPc: async () => ({ availGb: 20, pressure: 0, load1: 1, cores: 16 }), floors: { availGb: 4, pressure: 10, estGb: 0.6 } });
  const tasks = {};
  for (const [id, status] of Object.entries(statuses)) tasks[id] = { id, name: opts.names?.[id] ?? `[OE-${id}] made-up ${id}`, status, markdown_description: `SECRET-TEXT-OF-${id}`, assignees: (opts.assignees?.[id] ?? [ME.id]).map((u) => ({ id: u, username: `user-${u}`, email: `u${u}@scratch.invalid` })), list: { id: opts.list?.[id] ?? 'L1', name: 'made-up list' }, ...(opts.parent?.[id] ? { parent: opts.parent[id] } : {}), ...(opts.fields?.[id] ?? {}) };
  const view = (id) => { const t = tasks[id]; return t && { ...t, url: `https://scratch.invalid/${id}`, subtasks: Object.values(tasks).filter((x) => x.parent === id).map((x) => ({ id: x.id, name: x.name, status: x.status })), available_statuses: (opts.statuses ?? STATUSES).map((status) => ({ status, type: status === 'done' ? 'closed' : 'custom' })) }; };
  const w = { store, admission, tasks, mutations: [], prompts: [], specs: [], reads: [], description: (id) => `SECRET-TEXT-OF-${id}`, comments: opts.commentsData ?? [{ id: 'c1', comment_text: 'made-up comment', user: { id: 9, username: 'QA' }, date: '1000' }] };
  w.afterRead = opts.afterRead ?? null; w.onMutation = null;

  const startRun = (spec) => {
    w.prompts.push(spec.prompt); w.specs.push(spec);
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
        if (!opts.updateDoesNothing && input.status !== opts.refuse && tasks[input.task_id]) tasks[input.task_id].status = input.status;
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
