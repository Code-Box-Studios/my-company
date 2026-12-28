// Used by test/state.test.mjs: claims the Dispatcher lock of a folder at a given moment, says GOT or REFUSED,
// and holds on until its stdin closes.
import { acquireLock } from '../../src/state.mjs';

const [dir, at] = process.argv.slice(2);
await new Promise((r) => setTimeout(r, Math.max(0, Number(at) - Date.now())));
try { await acquireLock(dir); console.log('GOT'); } catch (e) { console.log(/AlreadyRunning/.test(String(e)) ? 'REFUSED' : `ERROR ${e}`); }
process.stdin.resume();
process.stdin.on('end', () => process.exit(0));
