import test from 'node:test';
import assert from 'node:assert/strict';
import { md, plain, esc } from '../office/js/md.js';

test('markup in a ticket is shown, not run', () => assert.ok(!md('<img src=x onerror=alert(1)>').includes('<img')));
test('only web links become links', () => { assert.ok(md('[a](https://x.y)').includes('href="https://x.y"')); assert.ok(!md('[a](javascript:alert(1))').includes('href')); });
test('a line of dashes or stars is a rule', () => { assert.ok(md('* * *').includes('<hr>')); assert.ok(md('---').includes('<hr>')); });
test('a table, a checkbox and a nested bullet', () => { assert.ok(md('| a | b |\n|---|---|\n| 1 | 2 |').includes('<th>a</th>')); assert.ok(md('- [x] done').includes('box on')); assert.ok(md('  - deep').includes('margin-left:18px')); });
test('a long line that is only code becomes a block', () => assert.ok(md('`' + 'x'.repeat(50) + '`').startsWith('<pre>')));
test('plain text keeps its marks as text and links only web addresses', () => { const h = plain('<b>x</b> see https://x.y/a?b=1. and javascript:alert(1)'); assert.ok(!h.includes('<b>')); assert.ok(h.includes('href="https://x.y/a?b=1"')); assert.ok(!h.includes('href="javascript')); });
test('a quote in a link cannot leave its attribute', () => { const h = md('[a](https://x.y/"onmouseover="alert(1))'); assert.ok(!/href="[^"]*"\s*onmouseover/.test(h)); assert.ok(!h.includes('"onmouseover="')); assert.equal(esc('<&>"\''), '&lt;&amp;&gt;&quot;&#39;'); });
test('code is shown as it was written', () => { const h = md('```\n<script>x</script>\n```'); assert.ok(h.includes('&lt;script&gt;')); assert.ok(!h.includes('<script>')); });
