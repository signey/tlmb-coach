// Cách chạy (từ thư mục gốc): node test/calibration.mjs → out/calibration.json
// Kiểm tra độ tin của việc đoán bài ẩn: khi đối thủ còn 1 lá, máy đoán xác suất lá đó chặn được từng lá đơn của mình;
// so với lá thật. Nếu máy nói 20% thì trong thực tế phải khoảng 20%.
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { RuleEngine as RE } from '../engines/20261216a/engine.mjs';
import { determinize } from '../src/grade-core.mjs';
import { rng } from '../src/sim/rollout.mjs';
const rd = (f) => gunzipSync(readFileSync(f)).toString().trim().split('\n').map((l) => JSON.parse(l));
const M = JSON.parse(readFileSync(process.env.MODEL_FILE || 'out/model.json'));
const games = new Map(rd('out/games.jsonl.gz').map((g) => [g.id, g]));
const D = rd('out/decisions.jsonl.gz');
const by = new Map(); for (const d of D) (by.get(d.g) || by.set(d.g, []).get(d.g)).push(d);
const TWO = (c) => c >> 2 === 12;
const canBeat = (mine, last) => !TWO(last) && RE.canBeat(RE.classify([mine]), RE.classify([last]));
const pairs = [], naive = [];
const HOLD = process.env.HELDOUT === '1' ? new Set(M.split_test) : null; // chỉ ván test, trọng số học trên train+val
for (const [gid, ds] of by) {
  if (HOLD && !HOLD.has(gid)) continue;
  const g = games.get(gid), Wby = Object.fromEntries(g.names.map((n, s) => [s, (HOLD ? M.weights_tv : M.weights).personal[n] || M.weights.shared]));
  for (const d of ds) {
    if (!d.lead || d.why !== 'manual') continue;
    const one = d.opp.find((o) => o.n === 1); if (!one) continue;
    const dets = determinize(d, ds, Wby, rng(d.k + 1));
    const truth = d.hidden[one.s][0];
    const known = new Set([...d.h, ...d.pub]); const unseen = []; for (let c = 0; c < 52; c++) if (!known.has(c)) unseen.push(c);
    for (const c of new Set(d.legal.filter((x) => x.length === 1).map((x) => x[0]))) {
      const p = dets.filter((x) => canBeat(c, x.hands[one.s][0])).length / dets.length;
      const p0 = unseen.filter((u) => canBeat(c, u)).length / unseen.length; // không suy luận gì, chỉ đếm bài
      pairs.push([p, canBeat(c, truth) ? 1 : 0]); naive.push([p0, canBeat(c, truth) ? 1 : 0]);
    }
  }
}
const bins = (P) => { const b = [[0, .1], [.1, .3], [.3, .5], [.5, .7], [.7, .9], [.9, 1.01]]; return b.map(([lo, hi]) => { const x = P.filter(([p]) => p >= lo && p < hi); return { bin: `${lo}-${Math.min(hi, 1)}`, n: x.length, pred: x.length ? +(x.reduce((t, [p]) => t + p, 0) / x.length).toFixed(3) : null, real: x.length ? +(x.reduce((t, [, y]) => t + y, 0) / x.length).toFixed(3) : null }; }); };
const brier = (P) => +(P.reduce((t, [p, y]) => t + (p - y) ** 2, 0) / P.length).toFixed(4);
const res = { n: pairs.length, withInference: { brier: brier(pairs), bins: bins(pairs) }, countingOnly: { brier: brier(naive), bins: bins(naive) } };
writeFileSync(process.env.CALIB_OUT || 'out/calibration.json', JSON.stringify(res, null, 1));
console.log(JSON.stringify(res, null, 1));
