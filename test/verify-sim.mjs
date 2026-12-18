// Kiểm tra bộ mô phỏng nhanh (src/sim/solver.mjs): đánh lại đúng các nước thật, tiền phải khớp engine.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { RuleEngine as RE } from '../engines/20261216a/engine.mjs';
import { makeStateN, applyN } from '../src/sim/solver.mjs';

const games = gunzipSync(readFileSync('out/games.jsonl.gz')).toString().trim().split('\n').map((l) => JSON.parse(l));
const ex = JSON.parse(readFileSync(process.argv[2] || 'data/export-20261218.json', 'utf8'));
const recs = new Map();
for (const r of ex.rooms) for (const g of r.games) recs.set(`${r.room}/${String(g.no).padStart(4, '0')}`, g);

export function turnOrder(g) {
  const o = g.order.filter((s) => g.active[s]);
  const k = o.indexOf(g.opener);
  return [...o.slice(k), ...o.slice(0, k)];
}
let ok = 0, bad = [], skip = 0;
for (const g of games) {
  if (g.instant) { skip++; continue; }
  const rec = recs.get(g.id), seats = turnOrder(g), idx = Object.fromEntries(seats.map((s, i) => [s, i]));
  let s = makeStateN(seats.map((x) => g.hands0[x]), { played: 0 });
  const money = new Array(seats.length).fill(0);
  let done = false;
  for (const m of rec.moves) {
    if (!s) break;
    if (s.turn !== idx[m.s]) { bad.push(`${g.id}: lệch lượt`); done = true; break; }
    const mv = m.k === 'x' ? null : RE.classify(m.c);
    const r = applyN(s, mv);
    if (r.gain) r.gain.forEach((v, i) => (money[i] += v));
    if (!r.s2) { r.end.forEach((v, i) => (money[i] += v)); s = null; break; }
    s = r.s2;
  }
  if (done) continue;
  const want = seats.map((x) => g.delta[x] / 10000);
  if (s) bad.push(`${g.id}: chưa hết ván`);
  else if (money.every((v, i) => v === want[i])) ok++;
  else bad.push(`${g.id} (${g.v}): mô phỏng ${money} / thật ${want}`);
}
console.log(`Mô phỏng khớp tiền: ${ok} ván · lệch ${bad.length} · bỏ qua tới trắng ${skip}`);
bad.slice(0, 15).forEach((x) => console.log(' ', x));
if (bad.length) process.exitCode = 1;
