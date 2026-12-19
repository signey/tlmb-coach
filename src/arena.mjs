// Đấu trường kiểm chứng (bàn 2 người): "người được dạy" đánh theo nhiều cách khác nhau trên CÙNG các bộ bài,
// trước bot bắt chước từng đối thủ (không tự kẹt 2). Mỗi bộ bài đánh 2 lần đổi tay để giảm may rủi.
//   imit     — bot bắt chước thói quen của người được dạy (mốc so sánh)
//   planner  — bot chiến thuật
//   search1  — máy chấm cũ: thử từng nước, người được dạy đánh tiếp bằng bot bắt chước
//   search2  — máy chấm mới: thử từng nước, người được dạy đánh tiếp bằng bot chiến thuật
// Cách chạy: node src/arena.mjs <số bộ bài mỗi đối thủ> <cách1,cách2,...> [người được dạy] [số luồng]  → out/arena.json
import { readFileSync, writeFileSync } from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { RuleEngine as RE, makeDeck } from '../engines/20261216a/engine.mjs';
import { applyN, makeStateN, movesAt } from './sim/solver.mjs';
import { rng, policyPickGuarded, playout, playout2, hybridPick } from './sim/rollout.mjs';
import { plannerState } from './bot/planner.mjs';
import { determinize, stateFor } from './grade-core.mjs';
import { deepSearch } from './bot/ismcts.mjs';
const DEEP_ITERS = +(process.env.DEEP_ITERS || 800);

const SEARCH_K = +(process.env.SEARCH_K || 24);
const OPP = process.env.ARENA_OPP || 'hybrid'; // đối thủ: hybrid (thói quen + quy tắc chiến thuật) hoặc imit

function deepPick(s, hist, seen, W, rnd) {
  const moves = movesAt(s);
  if (moves.length === 1) return moves[0];
  const p = s.turn, n = s.n, opp = [];
  for (let k = 1; k < n; k++) { const i = (p + k) % n; opp.push({ s: i, n: s.h[i].length, out: !!((s.passed >> i) & 1) }); }
  const pub = []; for (let c = 0; c < 52; c++) if (seen[c]) pub.push(c);
  const d = {
    k: hist.length, s: p, h: s.h[p], pub, opp, np: n, lead: !s.t, tbl: s.t ? { c: s.t.c.cards, by: s.t.by } : null,
    seats: [p, ...opp.map((o) => o.s)], played: [p, ...opp.map((o) => o.s)].map((i) => !!((s.played >> i) & 1)),
    chain: { qc: s.ch.qc, sc: s.ch.sc, list: s.ch.list.map((x) => ({ a: x.a, to: x.to })) }, opens: s.opens,
  };
  const Wby = Object.fromEntries(W.map((w, i) => [i, w]));
  const r = deepSearch(d, hist, Wby, rnd, { iters: DEEP_ITERS, K: 64, M: 128 });
  return r.stats[r.best].mv;
}

function searchPick(s, hist, seen, W, rnd, cont, K = SEARCH_K) {
  const moves = movesAt(s);
  if (moves.length === 1) return moves[0];
  const p = s.turn, n = s.n, opp = [];
  for (let k = 1; k < n; k++) { const i = (p + k) % n; opp.push({ s: i, n: s.h[i].length, out: !!((s.passed >> i) & 1) }); }
  const pub = []; for (let c = 0; c < 52; c++) if (seen[c]) pub.push(c);
  const d = {
    k: hist.length, s: p, h: s.h[p], pub, opp, np: n, lead: !s.t, tbl: s.t ? { c: s.t.c.cards, by: s.t.by } : null,
    seats: [p, ...opp.map((o) => o.s)], played: [p, ...opp.map((o) => o.s)].map((i) => !!((s.played >> i) & 1)),
    chain: { qc: s.ch.qc, sc: s.ch.sc, list: s.ch.list.map((x) => ({ a: x.a, to: x.to })) }, opens: s.opens,
  };
  const Wby = Object.fromEntries(W.map((w, i) => [i, w]));
  const dets = determinize(d, hist, Wby, rnd, { M: Math.max(64, 2 * K), K });
  const Wseat = d.seats.map((x) => W[x]);
  const val = moves.map(() => 0);
  for (const det of dets) {
    const st = stateFor(d, det.hands);
    const seed = Math.floor(rnd() * 2 ** 31);
    moves.forEach((mv, a) => {
      const r = applyN(st, mv);
      let v = r.gain ? r.gain[0] : 0;
      if (!r.s2) v += r.end[0];
      else if (cont === 'imit') v += playout(r.s2, Wseat, rng(seed), { exact: false })[0];
      else { const sn = Uint8Array.from(seen); if (mv) for (const c of mv.cards) sn[c] = 1; v += playout2(r.s2, Wseat, rng(seed), { selfIdx: 0, seen: sn, oppMode: OPP })[0]; }
      val[a] += v;
    });
  }
  let b = 0; val.forEach((v, a) => { if (v > val[b]) b = a; });
  return moves[b];
}

// Một ván: ghế `hero` đánh theo `mode`, ghế kia theo thói quen (không tự kẹt). Trả về tiền (cây) của hero.
function playGame(hands, hero, mode, W, seed) {
  const rnd = rng(seed);
  let s = makeStateN(hands, { played: 0 });
  const money = [0, 0], hist = [], seen = new Uint8Array(52);
  while (s) {
    const p = s.turn;
    let mv;
    if (p !== hero) mv = OPP === 'hybrid' ? hybridPick(s, W, rnd, seen) : policyPickGuarded(s, W, rnd, seen);
    else if (mode === 'imit') mv = policyPickGuarded(s, W, rnd, seen);
    else if (mode === 'planner') { const c = plannerState(s, seen); mv = c ? RE.classify(c) : null; }
    else if (mode === 'hybrid') mv = hybridPick(s, W, rnd, seen);
    else if (mode === 'deep') mv = deepPick(s, hist, seen, W, rnd);
    else if (mode === 'search2x4') mv = searchPick(s, hist, seen, W, rnd, 'planner', SEARCH_K * 4);
    else mv = searchPick(s, hist, seen, W, rnd, mode === 'search1' ? 'imit' : 'planner');
    hist.push({ s: p, k: hist.length, ch: mv ? 0 : -1, why: 'manual', lead: !s.t, tbl: s.t ? { c: s.t.c.cards, by: s.t.by } : null,
      legal: mv ? [mv.cards] : movesAt(s).filter(Boolean).map((m) => m.cards), opp: [{ s: 1 - p, n: s.h[1 - p].length }], np: 2 });
    if (mv) for (const c of mv.cards) seen[c] = 1;
    const r = applyN(s, mv);
    if (r.gain) r.gain.forEach((v, i) => (money[i] += v));
    if (!r.s2) { r.end.forEach((v, i) => (money[i] += v)); break; }
    s = r.s2;
  }
  return money[hero];
}

function deal(seed) {
  const r = rng(seed), d = makeDeck();
  for (let i = d.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [d[i], d[j]] = [d[j], d[i]]; }
  const h = [0, 1].map((k) => d.slice(k * 13, k * 13 + 13).sort((a, b) => a - b));
  return h.some((x) => x.filter((c) => c >> 2 === 12).length === 4) ? null : h;
}

if (isMainThread) {
  const N = +process.argv[2] || 100, modes = (process.argv[3] || 'imit,planner').split(','), ME = process.argv[4] || 'Tùng';
  const nw = +process.argv[5] || availableParallelism();
  const M = JSON.parse(readFileSync('out/model.json'));
  const opps = ['Tùng', 'Việt', 'VA', 'Duy'].filter((x) => x !== ME);
  // việc: mỗi đối thủ × mỗi bộ bài; mọi cách đánh dùng cùng bộ bài và cùng hạt giống
  const jobs = [];
  for (const o of opps) { let seed = 7000; for (let i = 0; i < N; i++) { let h; do { h = deal(seed++); } while (!h); jobs.push({ o, i, h, seed }); } }
  const out = {}; for (const o of opps) out[o] = Object.fromEntries(modes.map((m) => [m, []]));
  const t0 = Date.now(); let left = jobs.length;
  const chunks = Array.from({ length: nw }, (_, w) => jobs.filter((_, j) => j % nw === w));
  chunks.forEach((chunk) => {
    const wk = new Worker(new URL(import.meta.url), { workerData: { chunk, modes, W: { me: M.weights.personal[ME], opp: Object.fromEntries(opps.map((o) => [o, M.weights.personal[o]])) } } });
    wk.on('message', (r) => {
      for (const m of modes) out[r.o][m].push(...r.res[m]);
      if (--left % 50 === 0) console.log(`còn ${left} bộ bài · ${((Date.now() - t0) / 60000).toFixed(1)} phút`);
      if (!left) {
        const mean = (a) => a.reduce((t, x) => t + x, 0) / a.length;
        const se = (a) => { const m = mean(a); return Math.sqrt(a.reduce((t, x) => t + (x - m) ** 2, 0) / (a.length - 1) / a.length); };
        const res = { me: ME, deals: N, searchK: SEARCH_K, deepIters: DEEP_ITERS, opp: OPP, vs: {} };
        for (const o of opps) {
          const base = out[o].imit;
          res.vs[o] = Object.fromEntries(modes.map((m) => {
            const a = out[o][m], diff = base ? a.map((v, j) => v - base[j]) : null;
            return [m, { games: a.length, mean: +mean(a).toFixed(3), vsImit: diff ? +mean(diff).toFixed(3) : null, se: diff ? +se(diff).toFixed(3) : null }];
          }));
          console.log(o, JSON.stringify(res.vs[o]));
        }
        // gộp cả 3 đối thủ
        res.all = Object.fromEntries(modes.map((m) => {
          const a = opps.flatMap((o) => out[o][m]), b = opps.flatMap((o) => out[o].imit || []);
          const diff = b.length ? a.map((v, j) => v - b[j]) : null;
          return [m, { games: a.length, mean: +mean(a).toFixed(3), vsImit: diff ? +mean(diff).toFixed(3) : null, se: diff ? +se(diff).toFixed(3) : null }];
        }));
        console.log('Tất cả', JSON.stringify(res.all), `${((Date.now() - t0) / 60000).toFixed(1)} phút`);
        // so từng cặp cách đánh trên cùng bộ bài (cặp đôi, giảm nhiễu)
        res.pairs = {};
        for (let i = 0; i < modes.length; i++) for (let j = i + 1; j < modes.length; j++) {
          const a = opps.flatMap((o) => out[o][modes[j]]), b = opps.flatMap((o) => out[o][modes[i]]);
          const diff = a.map((v, k) => v - b[k]);
          res.pairs[`${modes[j]}-${modes[i]}`] = { mean: +mean(diff).toFixed(3), se: +se(diff).toFixed(3) };
        }
        console.log('Từng cặp', JSON.stringify(res.pairs));
        writeFileSync(process.argv[6] || 'out/arena.json', JSON.stringify(res, null, 1));
      }
    });
    wk.on('error', (e) => { console.error(e); process.exitCode = 1; });
  });
} else {
  const { chunk, modes, W } = workerData;
  for (const { o, h, seed } of chunk) {
    const res = Object.fromEntries(modes.map((m) => [m, []]));
    // 2 ván mỗi bộ bài, đổi tay hoàn toàn: ván 1 người được dạy cầm tay A và đi trước, ván 2 cầm tay B và đi sau
    for (const hero of [0, 1]) {
      const Wseat = hero === 0 ? [W.me, W.opp[o]] : [W.opp[o], W.me];
      for (const m of modes) res[m].push(playGame(h, hero, m, Wseat, seed * 13 + hero));
    }
    parentPort.postMessage({ o, res });
  }
}
