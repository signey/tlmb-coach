// Một vòng tự đấu: lấy bản năng đang dùng (docs/data/self.json, mã hoá) → tự đấu → học → đấu kiểm tra cũ vs mới
// → chỉ nhận bản mới nếu hơn rõ → ghi lại docs/data/self.json (mã hoá bằng COACH_KEY).
// Cần out/model.json (thói quen mới nhất). Cách chạy: COACH_KEY=... node src/expert-run.mjs [số ván tự đấu] [số ván kiểm tra] [số vòng]
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { seal, open } from './crypto.mjs';

const KEY = process.env.COACH_KEY;
if (!KEY) throw new Error('Thiếu COACH_KEY');
const GAMES = +process.argv[2] || 2000, EVALS = +process.argv[3] || 1500, ROUNDS = +process.argv[4] || 1;
const Z_ACCEPT = 1.28; // nhận bản mới khi hơn bản cũ ở mức tin cậy ~90% (một phía)
const FILE = 'docs/data/self.json';
const run = (cmd, args, env = {}) => execFileSync(cmd, args, { stdio: 'inherit', env: { ...process.env, ...env } });

const prev = existsSync(FILE) ? await open(JSON.parse(readFileSync(FILE)), KEY) : { w: null, history: [] };
let cur = 'shared';
if (prev.w) { writeFileSync('out/self-cur.json', JSON.stringify({ w: prev.w })); cur = 'out/self-cur.json'; }
const history = prev.history || [];
console.log(`Bắt đầu từ: ${prev.w ? 'bản năng đã học (' + history.filter((h) => h.accepted).length + ' lần nhận)' : 'thói quen chung'}`);

for (let r = 1; r <= ROUNDS; r++) {
  const seed = String(Date.now() % 100000);
  run('node', ['src/expert.mjs', 'gen', String(GAMES), cur, `out/expert-data-${r}.jsonl`], { EXPERT_SEED: seed });
  run('python3', ['src/expert.py', cur, `out/self-new-${r}.json`, `out/expert-data-${r}.jsonl`]);
  run('node', ['src/expert.mjs', 'eval', String(EVALS), cur, `out/self-new-${r}.json`, `out/expert-eval-${r}.json`], { EXPERT_SEED: String(+seed + 1) });
  const fitR = JSON.parse(readFileSync(`out/self-new-${r}.json`)), ev = JSON.parse(readFileSync(`out/expert-eval-${r}.json`));
  const accepted = ev.diff > Z_ACCEPT * ev.se;
  history.push({ at: new Date().toISOString(), games: GAMES, evals: ev.n, diff: ev.diff, se: ev.se, agreeOld: +fitR.agree_w0.toFixed(3), agreeNew: +fitR.agree_new.toFixed(3), accepted });
  console.log(`Vòng ${r}: mới − cũ = ${ev.diff} ± ${ev.se} cây/ván → ${accepted ? 'NHẬN' : 'giữ bản cũ'}`);
  if (accepted) { cur = `out/self-new-${r}.json`; prev.w = fitR.w; }
}

writeFileSync(FILE, JSON.stringify(await seal({ w: prev.w, history }, KEY)));
console.log('Đã ghi', FILE);
