// What each turn used, read from the company's own log: a report, and nothing decides by it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readTurn, rowsOf, table } from '../scripts/usage.mjs';

const lines = (...l) => l.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join('\n');
const thread = (id) => ({ type: 'thread.started', thread_id: id }); const command = { type: 'item.completed', item: { type: 'command_execution', command: 'ls' } };
const done = (input, cached, output) => ({ type: 'turn.completed', usage: { input_tokens: input, cached_input_tokens: cached, cache_write_input_tokens: 0, output_tokens: output, reasoning_output_tokens: 1 } });
const said = (id, usage, tools = 0) => ({ type: 'assistant', message: { id, usage, content: Array.from({ length: tools }, () => ({ type: 'tool_use', name: 'Bash' })) } });
const u = (input, read, made, output) => ({ input_tokens: input, cache_read_input_tokens: read, cache_creation_input_tokens: made, output_tokens: output });
const claude = lines({ type: 'system', subtype: 'init', session_id: 's1' }, said('m1', u(4, 1000, 200, 3), 1), said('m1', u(4, 1000, 200, 3), 1), said('m2', u(6, 2000, 0, 2)), { type: 'result', subtype: 'success', session_id: 's1', usage: u(10, 3000, 200, 900) });

test('a Claude turn: what was sent new, read from the cache and written to it, and its commands', () => {
  assert.deepEqual(readTurn(claude), { engine: 'claude', thread: 's1', commands: 2, input: 3210, cached: 3000, output: 900 });
  assert.deepEqual(readTurn(claude.split('\n').slice(0, -1).join('\n')), { engine: 'claude', thread: 's1', commands: 2, input: 3210, cached: 3000, output: null }, 'cut off: each message says what was sent, and nothing says what came out in all');
});
test('what Claude did not report is unknown, and not zero', () => {
  const r = readTurn(lines({ type: 'system', subtype: 'init', session_id: 's' }, { type: 'result', usage: {} })); assert.deepEqual([r.input, r.cached, r.output], [null, null, null]); const part = readTurn(lines({ type: 'system', subtype: 'init', session_id: 's' }, { type: 'result', usage: { input_tokens: 5, output_tokens: 2 } })); assert.deepEqual([part.input, part.cached, part.output], [null, null, 2]);
});
test('a Codex turn gives the total of its conversation, and a broken or a missing usage gives nothing', () => {
  assert.deepEqual(readTurn(lines(thread('t1'), command, 'not json', command, done(100, 80, 5))), { engine: 'codex', thread: 't1', commands: 2, input: 100, cached: 80, output: 5 });
  assert.deepEqual(readTurn(lines(thread('t1'), command)), { engine: 'codex', thread: 't1', commands: 1, input: null, cached: null, output: null });
  assert.equal(readTurn(lines(thread('t1'), { type: 'turn.completed', usage: { input_tokens: 'many' } })).input, null); assert.deepEqual(readTurn(''), { engine: null, thread: null, commands: 0, input: null, cached: null, output: null }); assert.equal(readTurn(null).input, null);
});
const T0 = Date.UTC(2026, 11, 29, 8);
const turn = (n, resume, bot = 'taqa-1', step = 'double-check') => [{ type: 'turn', at: new Date(T0 + n * 600_000).toISOString(), ticket: 'x', bot, step, attempt: `a${n}`, resume }, { type: 'turn-ended', at: new Date(T0 + n * 600_000 + 90_000).toISOString(), ticket: 'x', bot, step, attempt: `a${n}`, ok: true }];
const rows = (list, logs) => rowsOf(list.flat(), { logOf: (e) => logs[e.attempt] ?? null, codeOf: () => 'OE-1' });

test('a Codex turn that went on in a conversation gives the difference, and says what it is a difference of', () => {
  const r = rows([turn(1, false), turn(2, true), turn(3, true), turn(4, true), turn(5, true), turn(6, true)], { a1: lines(thread('t'), done(100, 80, 10)), a2: lines(thread('t'), command, done(260, 200, 25)), a3: lines(thread('t')), a4: lines(thread('t'), done(500, 420, 40)), a5: lines(thread('t'), done(50, 40, 4)), a6: lines(thread('other'), done(70, 60, 6)) });
  assert.deepEqual(r.map((x) => [x.input, x.cached, x.output, x.note]), [[100, 80, 10, ''], [160, 120, 15, '≈'], [null, null, null, 'unknown'], [240, 220, 15, '≈ over 2 turns'], [50, 40, 4, 'total of the conversation'], [70, 60, 6, 'total of the conversation']]);
  assert.deepEqual([r[1].ticket, r[1].step, r[1].bot, r[1].how, r[1].commands, r[1].minutes], ['OE-1', 'double-check', 'taqa-1', 'resumed', 1, 1.5]); assert.equal(r[0].how, 'new');
});
test('a lost log between two readings makes the difference uncertain, for that bot on that ticket only', () => {
  const list = [turn(1, false), turn(2, true), turn(3, true)]; const logs = { a1: lines(thread('t'), done(100, 80, 10)), a3: lines(thread('t'), done(300, 200, 20)) };
  assert.deepEqual(rows(list, logs).map((x) => [x.input, x.note]), [[100, ''], [null, 'unknown'], [200, '≈ over up to 2 turns']]);
  assert.equal(rows([turn(1, false), turn(2, true, 'taqa-2'), turn(3, true)], logs)[2].note, '≈');
});
test('a Claude turn is its own number, also when it went on in a conversation; a turn without a log or an end is unknown', () => {
  const list = [turn(1, true, 'senior-1', 'plan'), [turn(2, true, 'senior-1', 'plan')[0]]]; const r = rows(list, { a1: claude }); assert.deepEqual([r[0].input, r[0].note], [3210, '']); assert.deepEqual([r[1].input, r[1].minutes, r[1].note], [null, null, 'unknown']);
});
test('the table has one line for each turn, in columns, and adds nothing up', () => {
  const out = table(rows([turn(1, false), turn(2, true)], { a1: lines(thread('t'), done(1_234_567, 1_000_000, 10)) })).split('\n'); assert.equal(out.length, 3); assert.match(out[0], /ticket +step +bot +conversation +commands +minutes +input +cached +output/); assert.match(out[1], /OE-1 +double-check +taqa-1 +new +0 +1\.5 +1,234,567 +1,000,000 +10/); assert.match(out[2], /unknown/); assert.equal(table([]), 'No turn has run yet.');
});
test('a job about a ticket is in the table like a turn, and one about none is not', () => {
  const at = (n) => new Date(T0 + n * 60_000).toISOString(); const events = [{ type: 'job', at: at(0), ticket: 'x', bot: 'senior-1', step: 'write', attempt: 'j1', resume: true }, { type: 'job-ended', at: at(3), ticket: 'x', bot: 'senior-1', attempt: 'j1' }, { type: 'job', at: at(4), ticket: null, bot: 'dev-branch', step: 'solve', attempt: 'j2', resume: false }];
  const r = rowsOf(events, { logOf: () => claude, codeOf: () => 'OE-1' }); assert.equal(r.length, 1); assert.deepEqual([r[0].step, r[0].how, r[0].minutes, r[0].input], ['write', 'resumed', 3, 3210]);
});
