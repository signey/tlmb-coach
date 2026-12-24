// Tự đấu để rèn "bản năng" của máy đánh hộ (expert iteration).
// Máy đánh hộ chọn nước bằng cách chơi thử từng nước tới hết ván; trong lúc chơi thử, các nước sau của chính nó đi theo
// một chính sách nhanh (trọng số W_self, ban đầu = thói quen chung của bàn). Ở đây:
//   gen  — cho máy (tìm kiếm đầy đủ) đánh nhiều ván giả với 2–3 đối thủ là mô hình thói quen riêng của Việt / VA / Duy,
//          ghi lại ở mỗi lượt: đặc trưng các nước + giá trị tìm kiếm của từng nước → out/expert-data-<i>.jsonl
//   eval — cùng các bộ bài, cùng hạt ngẫu nhiên: máy dùng W_self cũ vs W_self mới, đo chênh lệch tiền (cây/ván) của máy.
// Phần học (khớp chính sách nhanh vào lựa chọn của tìm kiếm) ở src/expert.py.
// Cách chạy:
//   node src/expert.mjs gen  <số ván> <file trọng số self|shared> <file ra> [số luồng]
//   node src/expert.mjs eval <số ván> <file trọng số A|shared> <file trọng số B> <file ra> [số luồng]
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { makeDeck } from '../engines/20261216a/engine.mjs';
import { applyN, makeStateN, movesAt } from './sim/solver.mjs';
import { rng, playout2, hybridPick, policyState } from './sim/rollout.mjs';
import { features } from './sim/policy.mjs';
import { tactical, viewOf } from './bot/planner.mjs';
import { determinize, stateFor } from './grade-core.mjs';

const ENV = process.env;
const GEN_W = +(ENV.EXPERT_GEN_W || 96), EVAL_W = +(ENV.EXPERT_EVAL_W || 192); // số bộ bài giả định tối đa mỗi nước
const STEP = 16, MIN_W = 32, Z = 2.2, LOT_M = 128, LOT_K = 48;
const OPPS = ['Việt', 'VA', 'Duy'];

function decisionOf(s, hist, seen) {
  const p = s.turn, n = s.n, opp = [];
  for (let k = 1; k < n; k++) { const i = (p + k) % n; opp.push({ s: i, n: s.h[i].length, out: !!((s.passed >> i) & 1) }); }
  const pub = []; for (let c = 0; c < 52; c++) if (seen[c]) pub.push(c);
  return {
    k: hist.length, s: p, h: s.h[p], pub, opp, np: n, lead: !s.t, tbl: s.t ? { c: s.t.c.cards, by: s.t.by } : null,
    seats: [p, ...opp.map((o) => o.s)], played: [p, ...opp.map((o) => o.s)].map((i) => !!((s.played >> i) & 1)),
    chain: { qc: s.ch.qc, sc: s.ch.sc, list: s.ch.list.map((x) => ({ a: x.a, to: x.to })) }, opens: s.opens,
  };
}

// Giống máy đánh hộ trong game (wk.mjs, kiểu "đua loại"), nhưng giới hạn theo số bộ bài thay vì theo giây.
function race(s, hist, seen, W, rnd, maxW) {
  const moves = movesAt(s);
  if (moves.length === 1) return { moves, means: [0], best: 0 };
  const d = decisionOf(s, hist, seen);
  const Wby = Object.fromEntries(W.map((w, i) => [i, w]));
  const Wseat = d.seats.map((x) => W[x]);
  const dets = [], more = () => { for (const x of determinize(d, hist, Wby, rnd, { M: LOT_M, K: LOT_K })) dets.push({ hands: x.hands, sd: Math.floor(rnd() * 2 ** 31) }); };
  const vals = moves.map(() => []);
  let alive = moves.map((_, a) => a), w = 0;
  while (w < maxW) {
    while (dets.length < w + STEP) more();
    for (let j = w; j < w + STEP; j++) {
      const st = stateFor(d, dets[j].hands);
      for (const a of alive) {
        const mv = moves[a], r = applyN(st, mv);
        let v = r.gain ? r.gain[0] : 0;
        if (!r.s2) v += r.end[0];
        else { const sn = Uint8Array.from(seen); if (mv) for (const c of mv.cards) sn[c] = 1; v += playout2(r.s2, Wseat, rng(dets[j].sd), { selfIdx: 0, seen: sn, oppMode: 'hybrid' })[0]; }
        vals[a].push(v);
      }
    }
    w += STEP;
    const sum = (a) => { let t = 0; for (let j = 0; j < w; j++) t += vals[a][j]; return t; };
    alive.sort((p, q) => sum(q) - sum(p));
    if (w >= MIN_W) {
      const L = alive[0];
      alive = alive.filter((a) => {
        if (a === L) return true;
        let t = 0, t2 = 0; for (let j = 0; j < w; j++) { const x = vals[L][j] - vals[a][j]; t += x; t2 += x * x; }
        const m = t / w, se = Math.sqrt(Math.max(1e-9, t2 / w - m * m) / w);
        return m <= Z * se;
      });
    }
    if (alive.length === 1) break;
  }
  const means = vals.map((v) => v.reduce((t, x) => t + x, 0) / Math.max(1, v.length));
  return { moves, means, best: alive[0] };
}

// Một ván: ghế `bot` là máy (W[bot] = trọng số bản năng đang thử), các ghế khác đánh theo thói quen riêng.
function playGame(hands, bot, W, seed, maxW, rows) {
  const rnd = rng(seed), oppRnd = rng(seed ^ 0x5bd1e995);
  let s = makeStateN(hands, { played: 0 });
  const hist = [], seen = new Uint8Array(52);
  let money = 0;
  while (s) {
    const p = s.turn;
    let mv;
    if (p === bot) {
      const r = race(s, hist, seen, W, rnd, maxW);
      mv = r.moves[r.best];
      if (rows && r.moves.length > 1) {
        const t = tactical(viewOf(s, seen));
        if (t === undefined || (t && !Array.isArray(t))) { // chỗ bản năng tự quyết trong lúc chơi thử
          const { st, map } = policyState(s, r.moves, seen);
          if (st.legal.length) rows.push({ np: s.n, X: features(st).map((x) => Array.from(x, (v) => +v.toFixed(4))), q: map.map((i) => +r.means[i].toFixed(3)) });
        }
      }
    } else mv = hybridPick(s, W, oppRnd, seen);
    const opp = []; for (let k = 1; k < s.n; k++) { const i = (p + k) % s.n; opp.push({ s: i, n: s.h[i].length, out: !!((s.passed >> i) & 1) }); }
    hist.push({ s: p, k: hist.length, ch: mv ? 0 : -1, why: 'manual', forced: false, lead: !s.t, tbl: s.t ? { c: s.t.c.cards, by: s.t.by } : null,
      legal: mv ? [mv.cards] : movesAt(s).filter(Boolean).map((m) => m.cards), opp, np: s.n, must: null });
    if (mv) for (const c of mv.cards) seen[c] = 1;
    const r = applyN(s, mv);
    if (r.gain) money += r.gain[bot];
    if (!r.s2) { money += r.end[bot]; break; }
    s = r.s2;
  }
  return money;
}

// Bộ bài + chỗ ngồi của ván thứ i (giống nhau giữa các lần chạy để so cặp)
function dealOf(i, base) {
  const r = rng(base * 1000003 + i * 7919);
  const np = r() < 0.7 ? 4 : 3; // phần lớn ván thật là bàn 4
  const deck = makeDeck();
  for (let k = deck.length - 1; k > 0; k--) { const j = Math.floor(r() * (k + 1)); [deck[k], deck[j]] = [deck[j], deck[k]]; }
  const hands = Array.from({ length: np }, (_, k) => deck.slice(k * 13, k * 13 + 13));
  const bot = Math.floor(r() * np);
  const opps = [...OPPS]; for (let k = opps.length - 1; k > 0; k--) { const j = Math.floor(r() * (k + 1)); [opps[k], opps[j]] = [opps[j], opps[k]]; }
  return { np, hands, bot, opps: opps.slice(0, np - 1), seed: Math.floor(r() * 2 ** 31) };
}

function seatW(deal, P, Wbot) { let o = 0; return deal.hands.map((_, i) => (i === deal.bot ? Wbot : P[deal.opps[o++]])); }
const loadW = (f, M) => (f === 'shared' ? M.weights.shared : JSON.parse(readFileSync(f)).w);

if (isMainThread) {
  const [mode, nStr, ...rest] = process.argv.slice(2);
  const M = JSON.parse(readFileSync('out/model.json'));
  const P = M.weights.personal, N = +nStr, base = +(ENV.EXPERT_SEED || Date.now() % 100000);
  let fA, fB, out, nw;
  if (mode === 'gen') [fA, out, nw] = rest; else [fA, fB, out, nw] = rest;
  nw = +nw || availableParallelism();
  const A = loadW(fA, M), B = fB ? loadW(fB, M) : null;
  const t0 = Date.now(), res = [];
  let done = 0;
  await Promise.all(Array.from({ length: nw }, (_, w) => new Promise((ok, bad) => {
    const ids = []; for (let i = w; i < N; i += nw) ids.push(i);
    const wk = new Worker(new URL(import.meta.url), { workerData: { mode, ids, base, P, A, B } });
    wk.on('message', (m) => { res.push(m); if (++done % 50 === 0) console.log(`${mode}: ${done}/${N} ván · ${((Date.now() - t0) / 60000).toFixed(1)} phút`); });
    wk.on('error', bad); wk.on('exit', ok);
  })));
  if (mode === 'gen') {
    writeFileSync(out, res.flatMap((r) => r.rows.map((x) => JSON.stringify(x))).join('\n') + '\n');
    console.log(`gen xong: ${N} ván, ${res.reduce((t, r) => t + r.rows.length, 0)} lượt ghi, ${((Date.now() - t0) / 60000).toFixed(1)} phút`);
  } else {
    const d = res.map((r) => r.b - r.a), n = d.length, m = d.reduce((t, x) => t + x, 0) / n;
    const se = Math.sqrt(d.reduce((t, x) => t + (x - m) ** 2, 0) / (n - 1) / n);
    const ma = res.reduce((t, r) => t + r.a, 0) / n, mb = res.reduce((t, r) => t + r.b, 0) / n;
    const o = { n, a: +ma.toFixed(3), b: +mb.toFixed(3), diff: +m.toFixed(3), se: +se.toFixed(3), minutes: +((Date.now() - t0) / 60000).toFixed(1) };
    writeFileSync(out, JSON.stringify(o));
    console.log(`eval xong: ${JSON.stringify(o)}`);
  }
} else {
  const { mode, ids, base, P, A, B } = workerData;
  for (const i of ids) {
    const deal = dealOf(i, base);
    if (mode === 'gen') {
      const rows = []; playGame(deal.hands, deal.bot, seatW(deal, P, A), deal.seed, GEN_W, rows);
      parentPort.postMessage({ rows });
    } else {
      const a = playGame(deal.hands, deal.bot, seatW(deal, P, A), deal.seed, EVAL_W, null);
      const b = playGame(deal.hands, deal.bot, seatW(deal, P, B), deal.seed, EVAL_W, null);
      parentPort.postMessage({ a, b });
    }
  }
}
