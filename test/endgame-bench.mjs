// Kiểm tra kế hoạch nhiều bước trên thế cuối ván THẬT, có đáp án tính chính xác.
// Lấy các quyết định thật mà tổng số lá còn lại đủ ít để giải trọn (mọi nhánh, mọi bộ bài giả định),
// tay còn ≥ 3 lá (phải tính nhiều nước), và nước tốt nhất hơn hẳn nước kém nhất ≥ 1 cây.
// Rồi xem từng bot (không được giải trọn) chọn nước gần đáp án tới đâu.
// node test/endgame-bench.mjs [số thế] [vòng lặp deep]
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { gradeDecision, determinize, CFG } from '../src/grade-core.mjs';
import { deepSearch } from '../src/bot/ismcts.mjs';
import { plannerDecision } from '../src/bot/planner.mjs';
import { rng } from '../src/sim/rollout.mjs';

const N = +(process.argv[2] || 150), ITERS = +(process.argv[3] || 800);
const rd = (f) => gunzipSync(readFileSync(f)).toString().trim().split('\n').map((l) => JSON.parse(l));
const M = JSON.parse(readFileSync('out/model.json'));
const games = rd('out/games.jsonl.gz'), D = rd('out/decisions.jsonl.gz');
const by = new Map(); for (const d of D) (by.get(d.g) || by.set(d.g, []).get(d.g)).push(d);
const key = (c) => (c ? [...c].sort((a, b) => a - b).join('.') : 'pass');
const EXACT = { 2: 12, 3: 10, 4: 9 };

// chọn thế: rải đều qua các ván, cố định thứ tự để chạy lại ra cùng kết quả
const pool = [];
for (const g of games) {
  const ds = by.get(g.id) || [];
  for (const d of ds) {
    if (d.forced || d.why !== 'manual' || d.h.length < 3) continue;
    const nc = d.legal.length + (d.canPass && !d.lead ? 1 : 0);
    if (nc < 2) continue;
    const total = d.h.length + d.opp.reduce((t, o) => t + o.n, 0);
    if (total > EXACT[d.np] || total < EXACT[d.np] - 3) continue;
    pool.push({ g, d, ds });
  }
}
const r0 = rng(20261219); pool.sort(() => r0() - 0.5);

const res = { planner: [], g4: [], deep: [], chosen: [] }; let used = 0, scanned = 0; const t0 = Date.now();
const rows = [];
for (const { g, d, ds } of pool) {
  if (used >= N) break;
  scanned++;
  const Wby = Object.fromEntries(g.names.map((nm, s) => [s, M.weights.personal[nm] || M.weights.shared]));
  const ex = gradeDecision(d, ds, Wby, 7 + d.k);
  if (!ex || !ex.exact || ex.cands.length < 2) continue;
  const ev = new Map(ex.cands.map((c) => [c.m, c.ev]));
  const vals = [...ev.values()], best = Math.max(...vals), worst = Math.min(...vals);
  if (best - worst < 1) continue; // không có gì để phân biệt
  // ex.cands có thể không đủ mọi nước: chỉ chấm bot khi nước bot chọn có trong bảng đáp án
  const pk = key(plannerDecision(d));
  const dets = determinize(d, ds, Wby, rng(99 + d.k));
  const R = deepSearch(d, ds, Wby, rng(5 + d.k), { iters: ITERS, dets });
  const dk = R.stats[R.best].mv ? key(R.stats[R.best].mv.cards) : 'pass';
  const ck = key(d.ch >= 0 ? d.legal[d.ch] : null);
  // máy chấm hiện tại (g4) khi KHÔNG được giải trọn: thử từng nước rồi mô phỏng tiếp
  const keepX = CFG.exactAt; CFG.exactAt = { 2: 0, 3: 0, 4: 0 };
  const g4 = gradeDecision(d, ds, Wby, 7 + d.k); CFG.exactAt = keepX;
  const gk = g4 ? g4.cands[g4.best].m : 'pass';
  const loss = (k) => (ev.has(k) ? best - ev.get(k) : null);
  const lp = loss(pk), ld = loss(dk), lc = loss(ck), lg = loss(gk);
  if (lp == null || ld == null || lg == null) continue;
  used++;
  res.planner.push(lp); res.g4.push(lg); res.deep.push(ld); if (lc != null) res.chosen.push(lc);
  rows.push({ g: g.id, k: d.k, p: d.p, np: d.np, n: d.h.length, best: +best.toFixed(2), planner: +lp.toFixed(2), g4: +lg.toFixed(2), deep: +ld.toFixed(2), chosen: lc == null ? null : +lc.toFixed(2) });
  if (used % 25 === 0) console.log(`${used}/${N} · ${((Date.now() - t0) / 60000).toFixed(1)} phút`);
}
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const sd = (a) => { const m = mean(a); return Math.sqrt(a.reduce((t, x) => t + (x - m) ** 2, 0) / (a.length - 1)); };
const sum = (name, a) => ({ name, n: a.length, hit: +(a.filter((x) => x < 0.2).length / a.length * 100).toFixed(1), loss: +mean(a).toFixed(3), se: +(sd(a) / Math.sqrt(a.length)).toFixed(3) });
const diff = res.deep.map((x, i) => res.planner[i] - x), diffG = res.deep.map((x, i) => res.g4[i] - x);
const out = {
  n: used, scanned, iters: ITERS,
  planner: sum('planner', res.planner), g4: sum('chấm g4', res.g4), deep: sum('deep', res.deep), chosen: sum('người chơi', res.chosen),
  deepBetter: { mean: +mean(diff).toFixed(3), se: +(sd(diff) / Math.sqrt(diff.length)).toFixed(3) },
  deepVsG4: { mean: +mean(diffG).toFixed(3), se: +(sd(diffG) / Math.sqrt(diffG.length)).toFixed(3) }, rows,
};
writeFileSync('out/endgame-bench.json', JSON.stringify(out));
for (const k of ['planner', 'g4', 'deep', 'chosen']) console.log(`${out[k].name.padEnd(12)} trúng ${out[k].hit}% · mất TB ${out[k].loss} ± ${out[k].se} cây`);
console.log(`deep tốt hơn máy chấm g4: ${out.deepVsG4.mean} ± ${out.deepVsG4.se} cây/thế`);
console.log(`deep tốt hơn planner: ${out.deepBetter.mean} ± ${out.deepBetter.se} cây/thế · ${((Date.now() - t0) / 60000).toFixed(1)} phút`);
