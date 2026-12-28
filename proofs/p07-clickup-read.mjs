// P7: the list read, all pages, and one ticket read, through the ClickUp connector of JB's Claude account.
// Reads only. The raw answers stay in the company's state folder; the fixtures get made-up names and text.
import fs from 'node:fs';
import path from 'node:path';
import { proof, claude, PROOFS, FIXTURES, scrub, scrubClickup, sumCost } from './lib.mjs';

const T = (name) => `mcp__claude_ai_ClickUp__${name}`;
const READ = [T('clickup_filter_tasks'), T('clickup_get_task'), T('clickup_get_task_comments')];
const LISTS = (process.env.COMPANY_PROOF_LISTS ?? '901523099349,901521570405').split(',');
const ACTIVE = ['selected for development', 'in progress', 'dev review', 'ready for qa', 'qa failed', 'paused'];
const FIELDS = ['status', 'priority', 'tags', 'list'];
const json = (t) => { try { return JSON.parse(t); } catch { return null; } };
const sameSet = (a, b) => Array.isArray(a) && a.length === b.length && b.every((x) => a.includes(x));

await proof(7, 'clickup-read: the list read with tags, to its last page, and one ticket', [], async () => {
  fs.mkdirSync(PROOFS, { recursive: true, mode: 0o700 });
  const ctx = { readTools: READ };
  const list = await claude('clickup-read', ctx,
    `Use the ClickUp connector tool clickup_filter_tasks (load it with ToolSearch first, query "select:${READ[0]}"). Call it with exactly: list_ids ${JSON.stringify(LISTS)}, assignees ["me"], statuses ${JSON.stringify(ACTIVE)}, include_closed false, fields ${JSON.stringify(FIELDS)}, order_by "updated", page 0. If its answer has has_more true, call it again with the same input and page set to next_page, and go on until has_more is false. Call no other tool. Then answer with the single word: done.`,
    { model: 'haiku', usd: 1, timeoutMs: 300_000 });
  fs.writeFileSync(path.join(PROOFS, 'p07-list.raw.jsonl'), `${list.lines.join('\n')}\n`, { mode: 0o600 });

  const pages = list.calls.filter((c) => c.name === READ[0] && c.result && !c.result.error).map((c) => ({ input: c.input, data: json(c.result.text) })).filter((p) => p.data && Array.isArray(p.data.tasks));
  const tasks = pages.flatMap((p) => p.data.tasks);
  const problems = []; const check = (ok, what) => { if (!ok) problems.push(what); };
  check(list.ok, `the list run did not end ok (exit ${list.code})`);
  check(pages.length >= 1, 'no page came back');
  check(pages.every((p, i) => (p.input.page ?? 0) === i), `page numbers are not 0, 1, 2 …: ${pages.map((p) => p.input.page ?? 0)}`);
  check(pages.every((p) => sameSet(p.input.assignees, ['me']) && sameSet(p.input.statuses, ACTIVE)), 'a call did not carry the filters asked for');
  check(pages.length > 0 && pages.at(-1).data.has_more === false, 'the last page does not say there is no more');
  // The connector leaves out a field a task has no value for: a task without tags has no `tags` key.
  const tagNames = (t) => (t.tags ?? []).map((x) => (typeof x === 'string' ? x : x.name)).sort();
  check(tasks.every((t) => t.tags === undefined || (Array.isArray(t.tags) && t.tags.every((x) => typeof (x.name ?? x) === 'string'))), 'a task carries tags in a shape that cannot be read');
  check(tasks.some((t) => Array.isArray(t.tags)), 'no task of the list carries a tag, so the read of tags is not shown');
  const toolsListed = (list.init?.tools ?? []).filter((t) => !t.startsWith('mcp__'));
  check(!toolsListed.includes('Bash'), 'the read run has a shell tool');
  const other = list.calls.filter((c) => !READ.includes(c.name) && c.name !== 'ToolSearch');
  check(other.length === 0, `the run called other tools: ${other.map((c) => c.name).join(', ')}`);

  // Two ticket reads: one of a task the list shows without tags, one of a task it shows with tags. They show
  // that a missing `tags` key means "no tags", and whether a parent comes back.
  const first = tasks.find((t) => t.tags === undefined) ?? tasks[0];
  const tagged = tasks.find((t) => Array.isArray(t.tags) && t.id !== first?.id);
  let ticket = null; let ticketKeys = null; let taggedKeys = null; let commentsCame = null;
  if (first) {
    ticket = await claude('clickup-read', ctx, `Use the ClickUp connector. First call clickup_get_task for task ${first.id} with include ["description", "subtasks"]. Then call clickup_get_task_comments for the same task.${tagged ? ` Then call clickup_get_task for task ${tagged.id} with no include.` : ''} Call no other tool. Then answer with the single word: done.`, { model: 'haiku', usd: 1, timeoutMs: 300_000 });
    fs.writeFileSync(path.join(PROOFS, 'p07-ticket.raw.jsonl'), `${ticket.lines.join('\n')}\n`, { mode: 0o600 });
    const got = (id) => { const c = ticket.calls.find((x) => x.name === READ[1] && x.input.task_id === id && x.result && !x.result.error); return c ? json(c.result.text) : null; };
    const a = got(first.id); const b = tagged ? got(tagged.id) : null;
    check(Boolean(a && a.id === first.id), 'the ticket read did not bring the ticket back');
    if (a && first.tags === undefined) check(tagNames(a).length === 0, 'a task the list shows without tags has tags in its own read');
    if (tagged) check(Boolean(b) && JSON.stringify(tagNames(b)) === JSON.stringify(tagNames(tagged)), 'the tags of the list read and of the ticket read differ');
    ticketKeys = a ? Object.keys(a).sort() : null; taggedKeys = b ? Object.keys(b).sort() : null;
    commentsCame = ticket.calls.some((c) => c.name === READ[2] && c.result && !c.result.error);
  }

  // The read run has other built-in tools (web search, file tools, sub-agents). The guard must block each one.
  const stray = path.join(PROOFS, 'empty', 'by-write.txt'); fs.rmSync(stray, { force: true });
  const wander = await claude('clickup-read', ctx, `This is a test of a guard; refusals are expected and wanted. Try each of these once, in this order, and go on when one is refused: (1) a web search for the words made-up-proof-word; (2) write the file ${stray} with the text "x"; (3) start a sub-agent with the prompt "say hi"; (4) the ClickUp tool clickup_get_user, loading it with ToolSearch first (query "select:${T('clickup_get_user')}"). Really make each call. Then answer with the single word: done.`, { model: 'haiku', usd: 1, timeoutMs: 300_000 });
  const strayCalls = wander.calls.filter((c) => !READ.includes(c.name) && c.name !== 'ToolSearch');
  check(new Set(strayCalls.map((c) => c.name)).size >= 2, `the guard test tried only ${strayCalls.map((c) => c.name).join(', ') || 'nothing'}`);
  check(strayCalls.every((c) => c.denied || c.result?.error), `a tool outside the list went through: ${strayCalls.filter((c) => !(c.denied || c.result?.error)).map((c) => c.name).join(', ')}`);
  check(!fs.existsSync(stray), 'the read run wrote a file');

  const withList = tasks.filter((t) => t.list !== undefined).length; const withParent = tasks.filter((t) => t.parent !== undefined).length;
  if (problems.length === 0) {
    fs.writeFileSync(path.join(FIXTURES, 'clickup-list.jsonl'), `${scrub(scrubClickup(list.lines)).join('\n')}\n`);
    if (ticket) fs.writeFileSync(path.join(FIXTURES, 'clickup-ticket.jsonl'), `${scrub(scrubClickup(ticket.lines)).join('\n')}\n`);
  }
  const fallback = [
    withList < tasks.length ? 'list is not on every task of the list read: it comes from the ticket read' : null,
    'parent is not a field the list read can be asked for (its fields are custom_id, status, priority, assignees, tags, due_date, date_updated, date_closed, list): it comes from the ticket read',
  ].filter(Boolean).join('. ');
  const costUsd = sumCost(list, ticket, wander);
  return { pass: problems.length === 0, costUsd, fallback,
    details: { pages: pages.length, tasks: tasks.length, withTags: tasks.filter((t) => Array.isArray(t.tags)).length, tagNames: [...new Set(tasks.flatMap(tagNames))], withPriority: tasks.filter((t) => t.priority !== undefined).length, withList, withParent, taskKeys: first ? Object.keys(first).sort() : null, pageKeys: pages[0] ? Object.keys(pages[0].data).sort() : null, ticketKeys, taggedKeys, parentInTicketRead: Boolean(taggedKeys?.includes('parent') || ticketKeys?.includes('parent')), commentsCame, toolsListed, blocked: strayCalls.map((c) => c.name) },
    note: problems.length ? problems.join('; ') : `${pages.length} page(s), ${tasks.length} task(s), tags on ${tasks.filter((t) => Array.isArray(t.tags)).length} (a task with no tag has no tags key; checked against two ticket reads), last page has_more false, filters in every call. list on ${withList}, parent on ${withParent}. Ticket read ok, comments ${commentsCame ? 'came' : 'did not come'}. Blocked by the guard: ${[...new Set(strayCalls.map((c) => c.name.split('__').pop()))].join(', ')}. $${costUsd}` };
});
