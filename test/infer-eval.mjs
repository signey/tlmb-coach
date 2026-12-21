// Đo độ chính xác của việc đoán bài ẩn trên các ván TEST (mô hình chưa học những ván này).
// Với mỗi quyết định được chọn, với mỗi đối thủ và mỗi lá người chơi chưa thấy: máy đoán xác suất lá đó nằm trong tay
// đối thủ đó (= tỉ lệ bộ bài giả định chứa lá), so với bài thật. Thước đo: Brier (càng thấp càng tốt) và mức cải thiện
// so với chỉ đếm bài (mọi lá chưa thấy chia đều).
// node test/infer-eval.mjs <model.json> <ra.json>   (SPEED_FILE=… hoặc SPEED=0 để bật/tắt tốc độ bỏ lượt)
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { determinize, CFG } from '../src/grade-core.mjs';
if (process.env.EVAL_M) CFG.M = +process.env.EVAL_M;
import { rng } from '../src/sim/rollout.mjs';

const MODEL = process.argv[2] || 'out/model.json', OUT = process.argv[3] || 'out/infer-eval.json';
const N = +(process.env.EVAL_N || 900);
const rd = (f) => gunzipSync(readFileSync(f)).toString().trim().split('\n').map((l) => JSON.parse(l));
const M = JSON.parse(readFileSync(MODEL));
const test = new Set(M.split_test);
const games = new Map(rd('out/games.jsonl.gz').map((g) => [g.id, g]));
const D = rd('out/decisions.jsonl.gz');
const by = new Map(); for (const d of D) (by.get(d.g) || by.set(d.g, []).get(d.g)).push(d);
// chọn quyết định: tự chọn, có ít nhất 1 lần đối thủ bỏ lượt hoặc đánh trước đó, rải đều qua các ván test
const pool = [];
for (const [gid, ds] of by) {
  if (!test.has(gid)) continue;
  for (const d of ds) if (d.why === 'manual' && !d.forced && d.k >= 4) pool.push([gid, d]);
}
const step = Math.max(1, Math.floor(pool.length / N));
const pick = pool.filter((_, i) => i % step === 0).slice(0, N);
const rows = [];
for (const [gid, d] of pick) {
  const g = games.get(gid), ds = by.get(gid);
  const Wby = Object.fromEntries(g.names.map((nm, s) => [s, M.weights_tv.personal[nm] || M.weights.shared]));
  const dets = determinize(d, ds, Wby, rng(d.k * 31 + gid.length));
  const known = new Set([...d.h, ...d.pub]);
  const unseen = []; for (let c = 0; c < 52; c++) if (!known.has(c)) unseen.push(c);
  let b = 0, b0 = 0, ll = 0, ll0 = 0, n = 0, bs = 0, bs0 = 0, ns = 0;
  for (const o of d.opp) {
    const truth = new Set(d.hidden[o.s] || []);
    if (truth.size !== o.n) continue;
    const cnt = new Map(); for (const x of dets) for (const c of x.hands[o.s]) cnt.set(c, (cnt.get(c) || 0) + 1);
    for (const c of unseen) {
      const y = truth.has(c) ? 1 : 0;
      const p = (cnt.get(c) || 0) / dets.length, p0 = o.n / unseen.length;
      // làm mềm nhẹ cho log (tránh log 0 vì chỉ có 64 bộ)
      const ps = (p * dets.length + 0.5 * p0) / (dets.length + 0.5);
      b += (p - y) ** 2; b0 += (p0 - y) ** 2;
      ll += -Math.log(y ? ps : 1 - ps); ll0 += -Math.log(y ? p0 : 1 - p0); n++;
      if (o.n <= 2) { bs += (p - y) ** 2; bs0 += (p0 - y) ** 2; ns++; }
    }
  }
  if (n) rows.push({ bs, bs0, ns, ess: dets.ess || null, g: gid, k: d.k, stage: d.h.length >= 9 ? 0 : d.h.length >= 6 ? 1 : 2, b: b / n, b0: b0 / n, ll: ll / n, ll0: ll0 / n });
}
const mean = (a, f) => a.reduce((t, x) => t + f(x), 0) / a.length;
const B = mean(rows, (r) => r.b), B0 = mean(rows, (r) => r.b0), L = mean(rows, (r) => r.ll), L0 = mean(rows, (r) => r.ll0);
const res = { model: MODEL, speed: process.env.SPEED === '0' ? null : process.env.SPEED_FILE || 'out/speed.json', n: rows.length, brier: +B.toFixed(5), brier0: +B0.toFixed(5), skill: +(1 - B / B0).toFixed(4), logloss: +L.toFixed(5), logloss0: +L0.toFixed(5), rows };
writeFileSync(OUT, JSON.stringify(res));
console.log(`${OUT}: ESS TB ${mean(rows.filter((r) => r.ess), (r) => r.ess).toFixed(1)} · ${rows.length} quyết định · Brier ${res.brier} (đếm bài ${res.brier0}) · cải thiện ${(res.skill * 100).toFixed(2)}% · log-loss ${res.logloss} (đếm bài ${res.logloss0})`);
