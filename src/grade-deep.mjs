// Chấm một quyết định bằng tìm kiếm sâu (src/bot/ismcts.mjs).
// Chạy hai lần tìm kiếm độc lập, mỗi lần một nửa số bộ bài giả định và một nửa số vòng lặp:
//   - lần A chọn nước tốt nhất, lần B đo mức mất → mức mất không bị phóng đại vì nhiễu (lossCV);
//   - giá trị hiển thị = gộp cả hai lần.
// Cuối ván ít bài thì vẫn giải chính xác như máy chấm g4 (gradeDecision).
import { determinize, gradeDecision, CFG } from './grade-core.mjs';
import { deepSearch } from './bot/ismcts.mjs';
import { rng } from './sim/rollout.mjs';

export const DEEP = { iters: +(process.env.DEEP_ITERS || 1200), minRoot: 16 };
const key = (cards) => (cards ? [...cards].sort((a, b) => a - b).join('.') : 'pass');
const real = (d) => !d.forced && d.why === 'manual';

export function gradeDecisionDeep(d, history, Wby, seed) {
  const cands = d.legal.map((c) => c);
  if (d.canPass && !d.lead) cands.push(null);
  if (cands.length < 2) return null;
  const total = d.h.length + d.opp.reduce((t, o) => t + o.n, 0);
  if (total <= CFG.exactAt[d.np]) return gradeDecision(d, history, Wby, seed); // cuối ván: giải chính xác
  const rnd = rng(seed);
  const dets = determinize(d, history, Wby, rnd);
  const half = (par) => dets.filter((_, i) => i % 2 === par);
  const opt = (par) => ({ iters: Math.round(DEEP.iters / 2), minRoot: DEEP.minRoot, dets: half(par) });
  const A = deepSearch(d, history, Wby, rng(seed * 7 + 1), opt(0));
  const B = deepSearch(d, history, Wby, rng(seed * 7 + 2), opt(1));
  const byKey = (R) => new Map(R.stats.map((x) => [x.mv ? key(x.mv.cards) : 'pass', x]));
  const a = byKey(A), b = byKey(B);
  const keys = cands.map(key);
  const chosenKey = key(d.ch >= 0 ? d.legal[d.ch] : null);
  const comb = keys.map((k) => {
    const x = a.get(k), y = b.get(k);
    const n = (x ? x.n : 0) + (y ? y.n : 0);
    const ev = n ? ((x ? x.n * x.ev : 0) + (y ? y.n * y.ev : 0)) / n : null;
    const se = x && y && x.se != null && y.se != null ? Math.sqrt((x.se ** 2 * x.n ** 2 + y.se ** 2 * y.n ** 2)) / n : null;
    return { k, ev, se, n };
  });
  const ci = keys.indexOf(chosenKey);
  let best = 0; comb.forEach((c, i) => { if (c.ev != null && (comb[best].ev == null || c.ev > comb[best].ev)) best = i; });
  if (Math.abs(comb[best].ev - comb[ci].ev) < 1e-6) best = ci;
  // mức mất không thiên lệch: A chọn, B đo
  let bA = keys[0], bv = -Infinity;
  for (const k of keys) { const x = a.get(k); if (x && x.ev != null && x.ev > bv) { bv = x.ev; bA = k; } }
  const lossCV = (b.get(bA) ? b.get(bA).ev : 0) - (b.get(chosenKey) ? b.get(chosenKey).ev : 0);
  const loss = comb[best].ev - comb[ci].ev;
  const se = Math.sqrt((comb[best].se || 0) ** 2 + (comb[ci].se || 0) ** 2);
  // giữ tối đa 8 lựa chọn để hiển thị: nước đã chọn, nước tốt nhất, rồi theo giá trị
  const order = comb.map((c, i) => i).sort((x, y) => (comb[y].ev ?? -1e9) - (comb[x].ev ?? -1e9));
  const keep = [...new Set([ci, best, ...order])].slice(0, 8);
  return {
    k: d.k, s: d.s, p: d.p, np: d.np, lead: d.lead, n: d.h.length, minOpp: Math.min(...d.opp.map((o) => o.n)),
    cands: keep.map((i) => ({ m: comb[i].k, ev: +comb[i].ev.toFixed(3), n: comb[i].n })),
    chosen: keep.indexOf(ci), best: keep.indexOf(best), loss: +loss.toFixed(3), lossCV: +lossCV.toFixed(3), se: +se.toFixed(3),
    exact: 0, K: dets.length, ess: dets.ess ? +dets.ess.toFixed(1) : null, think: d.think, deep: DEEP.iters,
  };
}

export function gradeGameDeep(game, decisions, Wby, dealValueFn) {
  const out = { id: game.id, deal: game.instant ? null : dealValueFn(), moves: [] };
  let seed = 1;
  for (const s of game.id) seed = (seed * 31 + s.charCodeAt(0)) >>> 0;
  for (const d of decisions) {
    if (!real(d)) continue;
    const r = gradeDecisionDeep(d, decisions, Wby, seed + d.k * 101);
    if (r) out.moves.push(r);
  }
  return out;
}
