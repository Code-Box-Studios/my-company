// By hand, not part of the suite: JB's real screenshot tool through the company's own code, on a commit of a real repository.
//   node test/pictures-real.mjs <repository> <commit> <scenes file> <folder for the pictures> [scene,scene]
// It takes the settings of the company for the repository, and keeps its record and its files in the folder it is given.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { loadConfig } from '../src/config.mjs';
import { createPictures } from '../src/pictures.mjs';
import { modulesAt } from '../src/git.mjs';
import { repoGit } from '../src/gitrun.mjs';
import { readPc } from '../src/capacity.mjs';

const [name, commit, scenes, given, only] = process.argv.slice(2); if (!given) { console.error('node test/pictures-real.mjs <repository> <commit> <scenes file> <folder> [scene,scene]'); process.exit(2); }
const cfg = loadConfig(); const repo = cfg.repos.find((r) => r.name === name); repo.pictures ??= { tool: path.join(cfg.skillsDir, 'double-check-and-show'), env: { VITE_BOT_API_URL: 'http://localhost:9', VITE_BOT_API_KEY: 'made-up' } };
const head = repoGit(repo.path, ['rev-parse', `${commit}^{commit}`]).out; const dir = path.resolve(given); const worktree = path.join(dir, 'worktree'); const preview = path.join(worktree, '.superpowers/company/OE-0/preview'); fs.mkdirSync(preview, { recursive: true });
const p = createPictures({ cfg: { ...cfg, stateDir: path.join(dir, 'state') }, headOf: () => head, modulesOf: () => modulesAt(repo, head, cfg.stateDir), readPc, log: console.error });
console.log('ready', p.ready(repo), 'packages', Boolean(modulesAt(repo, head, cfg.stateDir)), 'commit', head);
const attempt = `real-${process.pid}`; const s = p.begin({ worktree, code: 'OE-0', repo, head, attempt }); fs.copyFileSync(scenes, path.join(preview, 'scenes.mjs')); s.open(); const at = Date.now();
const code = await new Promise((r) => { spawn(process.execPath, [path.join(preview, 'take.mjs'), ...(only ? [only] : [])], { stdio: 'inherit' }).on('close', r); });
await s.close(); console.log(`exit ${code}, ${Math.round((Date.now() - at) / 1000)} s, counts:`, p.evidence({ worktree, code: 'OE-0', attempt, head, shots: null })?.sheets.map((x) => x.file) ?? 'nothing');
