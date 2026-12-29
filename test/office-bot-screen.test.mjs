import test from 'node:test';
import assert from 'node:assert/strict';
import { botScreen, typed, typingChars, wrap, typeFrom, tookWords, tokens, langOf, badgeOf, actWords } from '../office/js/bot-screen.js';

const bot = (o = {}) => ({ id: 'senior-1', title: 'Senior Software Engineer', nickname: 'JC', role: 'senior', status: 'working', step: 'plan', ...o });
const feed = (o = {}) => ({ step: 'plan', code: 'OE-9', startedAt: 1000, say: 'I have what I need.', think: ' Checking the filters. ', thinking: true, acts: [], edits: [], ...o });

test('a working bot shows its step, its ticket, its thought and what it said', () => {
  const s = botScreen({ bot: bot(), ticket: { code: 'OE-9', title: 'A made-up ticket' }, feed: feed() });
  assert.deepEqual([s.name, s.role, s.step, s.ticket, s.state, s.startedAt], ['JC', 'Senior Software Engineer', 'plan', 'OE-9', 'working', 1000]);
  assert.equal(s.think, 'Checking the filters.'); assert.equal(s.thinking, true); assert.equal(s.say, 'I have what I need.'); assert.equal(s.code, null); assert.deepEqual(s.files, []);
});
test('only the nine newest actions are on the screen, oldest first, each on one line', () => {
  const acts = Array.from({ length: 12 }, (_, i) => ({ tool: 'Bash', summary: `Read\n  file ${i}`, at: 100 + i }));
  const s = botScreen({ bot: bot(), feed: feed({ acts }) });
  assert.equal(s.done, 12); assert.deepEqual(s.acts.map((a) => a.summary), [3, 4, 5, 6, 7, 8, 9, 10, 11].map((i) => `Read file ${i}`)); assert.equal(s.acts[0].at, 103); assert.deepEqual(Object.keys(s.acts[0]), ['at', 'tool', 'summary']);
});
test('the newest change is the code on the screen: removed lines, then added ones', () => {
  const edits = [{ file: 'a.ts', change: 'edit', removed: 'old', added: 'new', at: 1 }, { file: 'src/b.tsx', change: 'edit', removed: 'const a = 1;\n', added: 'const a = 2;\n\tconst b = 3;\n', at: 2 }];
  const s = botScreen({ bot: bot({ role: 'junior', step: 'implement' }), feed: feed({ edits }) });
  assert.equal(s.code.file, 'src/b.tsx'); assert.equal(s.code.change, 'edited'); assert.deepEqual(s.code.lines, [{ mark: '-', text: 'const a = 1;' }, { mark: '+', text: 'const a = 2;' }, { mark: '+', text: '  const b = 3;' }]);
  assert.deepEqual(s.files.map((f) => f.file), ['src/b.tsx', 'a.ts']); assert.equal(s.changed, 2);
  const next = botScreen({ bot: bot(), feed: feed({ edits: [...edits, { file: 'src/b.tsx', change: 'edit', added: 'x', at: 2 }] }) }); assert.notEqual(next.code.key, s.code.key); // the same file a moment later is a new change
});
test('a change with no text to show still names its file', () => {
  const s = botScreen({ bot: bot(), feed: feed({ edits: [{ file: 'src/x.ts', change: 'command', at: 5 }, { file: '.env', change: 'write', hidden: true, at: 6 }] }) });
  assert.deepEqual(s.code.lines, []); assert.equal(s.code.hidden, true); assert.deepEqual(s.files, [{ file: '.env', change: 'written' }, { file: 'src/x.ts', change: 'changed by a command' }]);
  const only = botScreen({ bot: bot(), feed: feed({ acts: [{ tool: 'Bash', summary: 'npm run gen', at: 4 }], edits: [{ file: 'src/x.ts', change: 'command', at: 5 }] }) });
  assert.equal(only.code, null); assert.equal(only.hands, 'terminal'); assert.equal(only.changed, 1); // a file a command changed has no text: the hands stay on the terminal
});
test('a turn that is starting, one that has ended, and a bot with nothing to show', () => {
  assert.equal(botScreen({ bot: bot(), feed: null }).state, 'starting'); assert.equal(botScreen({ bot: bot({ status: 'idle', step: null }), feed: feed() }).state, 'ended');
  const idle = botScreen({ bot: bot({ status: 'idle', step: null }), feed: null }); assert.equal(idle.state, 'idle'); assert.equal(idle.thinking, false); assert.deepEqual(idle.acts, []);
  assert.equal(botScreen(null).state, 'idle'); assert.equal(botScreen({ bot: bot({ status: 'idle' }), feed: feed() }).thinking, false);
});
test('code is typed letter by letter: removed lines at once, added ones as far as the letters go', () => {
  const lines = [{ mark: '-', text: 'old' }, { mark: '+', text: 'abc' }, { mark: '+', text: '' }, { mark: '+', text: 'xyz' }];
  assert.equal(typingChars(lines), 9);
  assert.deepEqual(typed(lines, 0), { lines: [{ mark: '-', text: 'old' }, { mark: '+', text: '', caret: true }], done: false });
  assert.deepEqual(typed(lines, 2).lines.at(-1), { mark: '+', text: 'ab', caret: true });
  assert.deepEqual(typed(lines, 4).lines, [{ mark: '-', text: 'old' }, { mark: '+', text: 'abc' }, { mark: '+', text: '', caret: true }]);
  assert.deepEqual(typed(lines, 7).lines.at(-1), { mark: '+', text: 'xy', caret: true }); assert.equal(typed(lines, 8).done, false);
  assert.deepEqual(typed(lines, 9), { lines, done: true }); assert.deepEqual(typed(lines, 500), { lines, done: true }); assert.deepEqual(typed([], 3), { lines: [], done: true }); assert.equal(typed(lines, NaN).done, false);
});
test('text is broken at words, a word too long for a line is cut, and paragraphs stay apart', () => {
  const m = (s) => s.length; // one unit a letter
  assert.deepEqual(wrap('one two three four', 9, m), ['one two', 'three', 'four']); assert.deepEqual(wrap('abcdefghijkl mn', 5, m), ['abcde', 'fghij', 'kl mn']);
  assert.deepEqual(wrap('first one\n\nsecond', 20, m), ['first one', 'second']); assert.deepEqual(wrap('', 5, m), []); assert.deepEqual(wrap('  spaced   out  ', 20, m), ['spaced out']);
});

test('the hands are on the code after a change, and on the terminal after a command', () => {
  const edit = { file: 'a.ts', change: 'edit', added: 'x', at: 50 }; const at = (acts, edits, more = {}) => botScreen({ bot: bot(), feed: feed({ acts, edits, thinking: false, ...more }) });
  assert.equal(at([], []).hands, 'none'); assert.equal(at([{ tool: 'Edit', summary: 'a.ts', at: 40 }], [edit]).hands, 'code'); assert.equal(at([], [edit]).hands, 'code');
  const later = at([{ tool: 'Edit', summary: 'a.ts', at: 40 }, { tool: 'Bash', summary: 'npm test', at: 60 }], [edit]); assert.equal(later.hands, 'terminal'); assert.equal(later.code.file, 'a.ts'); assert.equal(later.running, true);
});
test('a command runs until the company says how long it took', () => {
  const run = (acts, more = {}) => botScreen({ bot: bot(), feed: feed({ acts, thinking: false, ...more }) });
  const done = run([{ tool: 'Read', summary: 'a', at: 1, took: 20, ok: true }, { tool: 'Bash', summary: 'npm test', at: 60, took: 8000, ok: false }]); assert.equal(done.running, false); assert.deepEqual(done.acts[1], { at: 60, tool: 'Bash', summary: 'npm test', took: 8000, ok: false });
  assert.equal(run([{ tool: 'Read', summary: 'a', at: 1, took: 20, ok: true }, { tool: 'Bash', summary: 'npm test', at: 60 }]).running, true);
  assert.equal(run([{ tool: 'Read', summary: 'a', at: 1, took: 20, ok: true }, { tool: 'Bash', summary: 'npm test', at: 60 }], { thinking: true }).running, true); // timed: thinking does not end it
  // a company that does not say it yet: running while the bot is not thinking
  assert.equal(run([{ tool: 'Bash', summary: 'npm test', at: 60 }]).running, true); assert.equal(run([{ tool: 'Bash', summary: 'npm test', at: 60 }], { thinking: true }).running, false);
  assert.equal(botScreen({ bot: bot({ status: 'idle' }), feed: feed({ acts: [{ tool: 'Bash', summary: 'x', at: 1 }], thinking: false }) }).running, false); // a turn that ended runs nothing
});
test('a text that grew is typed on from where it stood, another text from its start', () => {
  assert.equal(typeFrom('I read the', 10, 'I read the plan.'), 10); assert.equal(typeFrom('I read the', 4, 'I read the plan.'), 4); assert.equal(typeFrom('Something else', 14, 'I read the plan.'), 0);
  assert.equal(typeFrom('', 0, 'abc'), 0); assert.equal(typeFrom(null, NaN, 'abc'), 0); assert.equal(typeFrom('abc', 99, 'abc'), 3);
});
test('how long a call took, in a few letters', () => assert.deepEqual([0, 400, 8000, 59499, 60000, 125000].map(tookWords), ['0 s', '0 s', '8 s', '59 s', '1 min 00 s', '2 min 05 s']));

test('a file has the language an editor would name', () => {
  assert.deepEqual(['src/a.tsx', 'b.MD', 'x/y.mjs', 'Makefile', '.env', 'data.json', 'a.b.py'].map(langOf), ['TypeScript JSX', 'Markdown', 'JavaScript', 'Plain Text', 'Plain Text', 'JSON', 'Python']);
  const s = botScreen({ bot: { id: 'junior-1', status: 'working', step: 'implement', model: 'opus' }, feed: { model: 'claude-made-up-5', edits: [{ file: 'src/a.tsx', change: 'edit', added: 'x', at: 1 }], acts: [] } });
  assert.equal(s.code.lang, 'TypeScript JSX'); assert.equal(s.model, 'claude-made-up-5');
});
test('code is cut into pieces by what an editor colours', () => {
  const kinds = (line, lang) => tokens(line, lang).filter((t) => t.text.trim()).map((t) => `${t.kind}:${t.text.trim()}`); // signs and spaces next to each other are one piece
  assert.deepEqual(kinds("export const total = useMemo(() => sum(rows, 2), [rows]); // the count", 'TypeScript'), ['key:export', 'key:const', 'name:total', 'text:=', 'fn:useMemo', 'text:(() =>', 'fn:sum', 'text:(', 'name:rows', 'text:,', 'num:2', 'text:), [', 'name:rows', 'text:]);', 'com:// the count']);
  assert.deepEqual(kinds("if (!ok) return 'no \\'way\\'';", 'JavaScript'), ['flow:if', 'text:(!', 'name:ok', 'text:)', 'key:return', "str:'no \\'way\\''", 'text:;']);
  assert.deepEqual(kinds('const Tag: React.FC<Props> = `a ${b}`', 'TypeScript JSX').slice(1, 3), ['type:Tag', 'text::']);
  assert.deepEqual(kinds('x = 1  # why', 'Python'), ['name:x', 'text:=', 'num:1', 'com:# why']); assert.deepEqual(kinds('color: #fff;', 'CSS'), ['name:color', 'text:: #fff;']); // a # is a comment only where the language has such comments
  assert.deepEqual(tokens('whatever <b>', 'Plain Text'), [{ text: 'whatever <b>', kind: 'text' }]); assert.deepEqual(tokens('', 'TypeScript'), []);
  assert.equal(tokens('  const a = "x";', 'TypeScript').map((t) => t.text).join(''), '  const a = "x";'); // nothing is lost
});
test('markdown has its headings, its list marks and its code', () => {
  assert.deepEqual(tokens('## The plan', 'Markdown'), [{ text: '## The plan', kind: 'head' }]);
  assert.deepEqual(tokens('3. `npx tsc -b` must exit 0', 'Markdown'), [{ text: '3. ', kind: 'key' }, { text: '`npx tsc -b`', kind: 'str' }, { text: ' must exit 0', kind: 'text' }]);
  assert.deepEqual(tokens('- one', 'Markdown')[0], { text: '- ', kind: 'key' }); assert.deepEqual(tokens('plain words', 'Markdown'), [{ text: 'plain words', kind: 'text' }]);
});
test('a changed file has the letter a list of changes gives it', () => assert.deepEqual(['added', 'deleted', 'edited', 'written', 'changed by a command'].map(badgeOf), ['A', 'D', 'M', 'M', 'M']));

test('a command is written on the screen as it was run, and any other call keeps its tool and short words', () => {
  assert.deepEqual(actWords({ tool: 'command', summary: 'ran pnpm vitest', line: 'pnpm vitest run src/a.test.ts' }), { command: true, tool: 'command', words: 'pnpm vitest run src/a.test.ts', why: '' });
  assert.deepEqual(actWords({ tool: 'Bash', summary: 'Run the tests', line: 'npm  test' }), { command: true, tool: 'Bash', words: 'npm test', why: 'Run the tests' }); // what a Claude bot said it is for
  assert.deepEqual(actWords({ tool: 'Bash', summary: 'ran a command', line: 'npm test' }), { command: true, tool: 'Bash', words: 'npm test', why: '' });
  assert.deepEqual(actWords({ tool: 'Read', summary: 'a.ts' }), { command: false, tool: 'Read', words: 'a.ts', why: '' });
  assert.deepEqual(actWords({ tool: 'command', summary: 'ran git status' }), { command: false, tool: 'command', words: 'ran git status', why: '' }); // a company that runs older code sends no line
  assert.deepEqual(actWords(null), { command: false, tool: '', words: '', why: '' });
  const m = botScreen({ bot: { id: 'taqa-1', status: 'working' }, feed: { acts: [{ tool: 'command', summary: 'ran npm test', line: 'npm test', at: 5 }, { tool: 'Read', summary: 'a.ts', at: 6 }] } });
  assert.deepEqual(m.acts, [{ at: 5, tool: 'command', summary: 'ran npm test', line: 'npm test' }, { at: 6, tool: 'Read', summary: 'a.ts' }]);
});
