// Cho 4 "máy" giống hệt nhau đánh lại mọi ván với đúng bài đã chia → tiền của từng người chỉ còn do bài (và chỗ ngồi).
// Mỗi người ở mỗi lượt: rút bài ẩn của đối thủ, thử từng nước bằng mô phỏng (mọi người đánh tiếp bằng bot chiến thuật), chọn nước lời nhất.
// Không ai dùng thói quen riêng: cả 4 máy dùng chung thói quen trung bình của bàn.
// Cách chạy: node src/selfplay.mjs [K] [số luồng] [số lần đánh lại mỗi ván] → out/selfplay.json
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { applyN, makeStateN, movesAt } from './sim/solver.mjs';
import { rng, playout2, hybridPick } from './sim/rollout.mjs';
import { determinize, stateFor } from './grade-core.mjs';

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

function machinePick(s, hist, seen, W, rnd, K) {
  const moves = movesAt(s);
  if (moves.length === 1) return moves[0];
  const d = decisionOf(s, hist, seen);
  const Wby = Object.fromEntries(W.map((w, i) => [i, w]));
  const dets = determinize(d, hist, Wby, rnd, { M: 2 * K, K });
  const Wseat = d.seats.map((x) => W[x]);
  const val = moves.map(() => 0);
  for (const det of dets) {
    const st = stateFor(d, det.hands);
    const seed = Math.floor(rnd() * 2 ** 31);
    moves.forEach((mv, a) => {
      const r = applyN(st, mv);
      let v = r.gain ? r.gain[0] : 0;
      if (!r.s2) v += r.end[0];
      else { const sn = Uint8Array.from(seen); if (mv) for (const c of mv.cards) sn[c] = 1; v += playout2(r.s2, Wseat, rng(seed), { selfIdx: 0, seen: sn })[0]; }
      val[a] += v;
    });
  }
  let b = 0; val.forEach((v, a) => { if (v > val[b]) b = a; });
  return moves[b];
}

// mode: 'machine' (tìm kiếm) hoặc 'bot' (bot chiến thuật, không tìm kiếm)
function playGame(hands, mode, W, seed, K) {
  const rnd = rng(seed);
  let s = makeStateN(hands, { played: 0 });
  const money = new Array(hands.length).fill(0), hist = [], seen = new Uint8Array(52);
  while (s) {
    const p = s.turn;
    const mv = mode === 'machine' ? machinePick(s, hist, seen, W, rnd, K) : hybridPick(s, W, rnd, seen);
    const opp = []; for (let k = 1; k < s.n; k++) { const i = (p + k) % s.n; opp.push({ s: i, n: s.h[i].length, out: !!((s.passed >> i) & 1) }); }
    hist.push({ s: p, k: hist.length, ch: mv ? 0 : -1, why: 'manual', forced: false, lead: !s.t, tbl: s.t ? { c: s.t.c.cards, by: s.t.by } : null,
      legal: mv ? [mv.cards] : movesAt(s).filter(Boolean).map((m) => m.cards), opp, np: s.n, must: null });
    if (mv) for (const c of mv.cards) seen[c] = 1;
    const r = applyN(s, mv);
    if (r.gain) r.gain.forEach((v, i) => (money[i] += v));
    if (!r.s2) { r.end.forEach((v, i) => (money[i] += v)); break; }
    s = r.s2;
  }
  return money;
}

const order = (g) => { const o = g.order.filter((s) => g.active[s]); const k = o.indexOf(g.opener); return [...o.slice(k), ...o.slice(0, k)]; };

if (isMainThread) {
  const K = +process.argv[2] || 12, nw = +process.argv[3] || availableParallelism(), R = +process.argv[4] || 1, limit = +process.argv[5] || Infinity;
  const M = JSON.parse(readFileSync('out/model.json'));
  const games = gunzipSync(readFileSync('out/games.jsonl.gz')).toString().trim().split('\n').map((l) => JSON.parse(l)).slice(0, limit);
  const jobs = games.filter((g) => !g.instant);
  const res = new Map();
  let left = jobs.length; const t0 = Date.now();
  const finish = () => {
    const PL = ['Tùng', 'Việt', 'VA', 'Duy', ...(games.some((g) => g.names.includes('Máy')) ? ['Máy'] : [])], tot = {};
    for (const p of PL) tot[p] = { games: 0, real: 0, machine: 0, bot: 0, instant: 0, perGame: [] };
    for (const g of games) for (let s = 0; s < 4; s++) {
      if (!g.active[s]) continue;
      const t = tot[g.names[s]]; t.games++; t.real += g.delta[s] / 1000;
      if (g.instant) { t.machine += g.delta[s] / 1000; t.bot += g.delta[s] / 1000; t.instant += g.delta[s] / 1000; continue; }
      const r = res.get(g.id); t.machine += r.machine[s] * 10; t.bot += r.bot[s] * 10; t.perGame.push(r.machine[s] * 10);
    }
    const out = { K, repeats: R, games: games.length, players: {} };
    for (const p of PL) {
      const t = tot[p], m = t.perGame.reduce((a, b) => a + b, 0) / t.perGame.length;
      const sd = Math.sqrt(t.perGame.reduce((a, b) => a + (b - m) ** 2, 0) / (t.perGame.length - 1));
      out.players[p] = { games: t.games, real: Math.round(t.real), machine: Math.round(t.machine), bot: Math.round(t.bot), instant: Math.round(t.instant), margin: Math.round(1.645 * sd * Math.sqrt(t.perGame.length) / Math.sqrt(R)) };
      console.log(p, JSON.stringify(out.players[p]));
    }
    writeFileSync('out/selfplay.json', JSON.stringify(out, null, 1));
    console.log(`Xong sau ${((Date.now() - t0) / 60000).toFixed(1)} phút`);
  };
  const chunks = Array.from({ length: nw }, (_, w) => jobs.filter((_, j) => j % nw === w));
  chunks.forEach((chunk) => {
    const wk = new Worker(new URL(import.meta.url), { workerData: { chunk, W: M.weights.shared, K, R } });
    wk.on('message', (r) => { res.set(r.id, r); if (--left % 100 === 0) console.log(`còn ${left} ván · ${((Date.now() - t0) / 60000).toFixed(1)} phút`); if (!left) finish(); });
    wk.on('error', (e) => { console.error(e); process.exitCode = 1; });
  });
} else {
  const { chunk, W, K, R } = workerData;
  for (const g of chunk) {
    const seats = order(g), hands = seats.map((s) => g.hands0[s]), Ws = seats.map(() => W);
    const machine = [0, 0, 0, 0], bot = [0, 0, 0, 0];
    let seed = 1; for (const ch of g.id) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
    for (let r = 0; r < R; r++) {
      const a = playGame(hands, 'machine', Ws, seed + r * 7919, K), b = playGame(hands, 'bot', Ws, seed + r * 7919, K);
      seats.forEach((s, i) => { machine[s] += a[i] / R; bot[s] += b[i] / R; });
    }
    parentPort.postMessage({ id: g.id, machine, bot });
  }
}
