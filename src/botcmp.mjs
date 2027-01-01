// So sánh các bản máy đánh hộ trên CÙNG các bộ bài (so cặp, ít may rủi).
// Máy đánh hộ ở đây giống hệt wk.mjs trong game (đua loại nước, bộ bài giả định theo lịch sử, đánh thử tới hết ván),
// chỉ giới hạn theo số bộ bài thay cho số giây. Đối thủ = mô hình thói quen riêng của Việt / VA / Duy (giả lập người thật,
// + quy tắc chiến thuật), cố định cho mọi bản.
//
// Các biến thể (ghép bằng dấu +):
//   base   — như game hiện tại
//   exact  — cuối ván giải chính xác trên từng bộ bài giả định (thay cho đánh thử theo quy tắc)
//   plan   — khi đánh thử, các nước sau của chính máy đi theo bot chiến thuật (thay cho thói quen chung của bàn)
//   W<n>   — số bộ bài giả định tối đa mỗi nước (mặc định CMP_W)
//   noeps  — bỏ bước coi hai nước sát nhau (< 0,03 cây) là ngang (bản trước 31/12)
//   w@<file>  — dùng bộ thông số (shared + personal) trong <file> (json {shared, personal}) cho máy đánh hộ
// Cách chạy: node src/botcmp.mjs <số bộ bài> <biếnthểA> <biếnthểB> [file ra] [số luồng]
//   VD: node src/botcmp.mjs 400 base exact out/cmp.json
// Chỉ in số tổng hợp (không in bài, tên ván): an toàn để chạy trên GitHub Actions (log công khai).
import { readFileSync, writeFileSync } from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { makeDeck } from '../engines/20261216a/engine.mjs';
import { applyN, makeStateN, movesAt, solveN, newCtx } from './sim/solver.mjs';
import { rng, playout2, hybridPick } from './sim/rollout.mjs';
import { determinize, stateFor } from './grade-core.mjs';
import { plannerState } from './bot/planner.mjs';
import { RuleEngine as RE } from '../engines/20261216a/engine.mjs';

const ENV = process.env;
const MAX_W = +(ENV.CMP_W || 256); // số bộ bài giả định tối đa mỗi nước (game: tới 1536 trong 9 giây; máy yếu ít hơn)
const STEP = 32, MIN_W = 64, Z = 2.2, LOT_M = 384, LOT_K = 96, EPS = 0.03;
export const EXACT_AT = { 2: +(ENV.EXACT2 || 12), 3: +(ENV.EXACT3 || 10), 4: +(ENV.EXACT4 || 12) };
const EXACT_BUDGET = +(ENV.EXACT_BUDGET || 30000);
// Chỉ bật giải chính xác cho nước đi khi ván đã vào giai đoạn cuối (tổng số lá còn ≤ ngưỡng này): đầu ván mỗi lần đánh thử
// đều chạm đoạn cuối, giải ở đó làm chậm ~5 lần mà gần như không đổi nước chọn.
export const EXACT_ROOT = { 2: +(ENV.ROOT2 || 20), 3: +(ENV.ROOT3 || 18), 4: +(ENV.ROOT4 || 22) };
const OPPS = ['Việt', 'VA', 'Duy'];
const total = (s) => s.h.reduce((t, h) => t + h.length, 0);

// Giải chính xác bàn 2 người (tổng tiền luôn bằng 0 → cắt tỉa alpha-beta, nhanh hơn nhiều so với maxn chung).
// Trả về tiền của ghế 0 từ thế s về sau, hai bên đánh hoàn hảo, biết bài nhau. ctx.tt lưu cả cận trên/dưới.
const M2 = (cards) => { let m = 0; for (const c of cards) m += 2 ** c; return m; };
function key2(s) {
  const ch = s.ch;
  let k = M2(s.h[0]) + ',' + M2(s.h[1]) + (s.t ? '#' + M2(s.t.c.cards) + '@' + s.t.by : '#') + '#' + (s.turn | (s.passed << 2) | (s.played << 6) | (s.opens << 10));
  if (ch.qc || ch.sc || ch.list.length) k += '#' + ch.qc + ',' + ch.sc + ',' + ch.list.map((x) => x.a + ':' + x.to).join(';');
  return k;
}
function ab2(s, alpha, beta, ctx) {
  const key = key2(s), e = ctx.tt.get(key);
  if (e) { if (e.f === 0) return e.v; if (e.f > 0 && e.v >= beta) return e.v; if (e.f < 0 && e.v <= alpha) return e.v; }
  if (++ctx.nodes > ctx.max) throw new Error('budget');
  const p = s.turn, a0 = alpha;
  const moves = movesAt(s).sort((x, y) => (y ? y.cards.length : -1) - (x ? x.cards.length : -1)); // nước nhiều lá trước, bỏ lượt sau cùng
  let best = -Infinity;
  for (const mv of moves) {
    const r = applyN(s, mv);
    let v = r.gain ? r.gain[p] : 0;
    if (!r.s2) v += r.end[p];
    else if (r.s2.turn === p) v += ab2(r.s2, alpha - v, beta - v, ctx);
    else v -= ab2(r.s2, -(beta - v), -(alpha - v), ctx);
    if (v > best) best = v;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  ctx.tt.set(key, { v: best, f: best <= a0 ? -1 : best >= beta ? 1 : 0 });
  return best;
}
export function solve2(s, ctx) { const v = ab2(s, -Infinity, Infinity, ctx); return s.turn === 0 ? v : -v; }
const solveAny = (s, ctx) => (s.n === 2 ? solve2(s, ctx) : solveN(s, ctx)[0]);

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

// Đánh thử tới hết ván; với exact: tới lúc tổng số lá còn ít thì giải chính xác (mọi người đánh hoàn hảo, biết bài nhau
// TRONG bộ bài giả định này). ctx dùng chung cho mọi nước thử trên cùng một bộ bài (các nhánh trùng nhau nhiều).
export function playoutX(s, Wseat, sd, seen, exact, ctx, plan = false) {
  let cur = s, money = 0;
  const rnd = rng(sd);
  for (let steps = 0; cur && steps < 400; steps++) {
    if (exact && total(cur) <= EXACT_AT[cur.n]) {
      try { return money + solveAny(cur, ctx); } catch { exact = false; } // quá ngân sách: đánh tiếp theo quy tắc
    }
    let mv;
    if (plan && cur.turn === 0) { const cards = plannerState(cur, seen); mv = cards ? RE.classify(cards) : null; }
    else mv = hybridPick(cur, Wseat, rnd, seen);
    if (mv) for (const c of mv.cards) seen[c] = 1;
    const r = applyN(cur, mv);
    if (r.gain) money += r.gain[0];
    if (!r.s2) return money + r.end[0];
    cur = r.s2;
  }
  return money;
}

export function runOneX(d, Wseat, st, mv, sd, exact, ctx, plan = false) {
  const r = applyN(st, mv);
  const v = r.gain ? r.gain[0] : 0;
  if (!r.s2) return v + r.end[0];
  const sn = new Uint8Array(52); d.pub.forEach((c) => { sn[c] = 1; });
  if (mv) for (const c of mv.cards) sn[c] = 1;
  if (!exact && !plan) return v + playout2(r.s2, Wseat, rng(sd), { selfIdx: 0, seen: sn, oppMode: 'hybrid' })[0];
  return v + playoutX(r.s2, Wseat, sd, sn, exact, ctx, plan);
}

// Giống pickMove của game (wk.mjs), giới hạn theo số bộ bài.
// par<k>: chạy k cuộc đua độc lập (như k luồng máy trên điện thoại), gộp trung bình theo số bộ bài của từng nước,
// chọn nước tốt nhất trong các nước còn trụ lại ở ít nhất một luồng.
function pick(s, hist, seen, W, rnd, opt) {
  const moves = movesAt(s);
  if (moves.length === 1) return moves[0];
  const fin = moves.find((m) => m && m.cards.length === s.h[s.turn].length);
  if (fin) return fin; // về luôn
  const k = opt.par || 1;
  if (k === 1) { const r = race(s, hist, seen, W, rnd, opt, moves); return moves[r.alive[0]]; }
  const sum = moves.map(() => 0), n = moves.map(() => 0), alive = new Set();
  for (let i = 0; i < k; i++) {
    const r = race(s, hist, seen, W, rng(Math.floor(rnd() * 2 ** 31)), opt, moves);
    r.vals.forEach((v, a) => { for (const x of v) sum[a] += x; n[a] += v.length; });
    r.alive.forEach((a) => alive.add(a));
  }
  let best = -1; for (const a of alive) if (best < 0 || sum[a] / n[a] > sum[best] / n[best]) best = a;
  return moves[best];
}
function race(s, hist, seen, W, rnd, opt, moves) {
  const d = decisionOf(s, hist, seen);
  const Wby = Object.fromEntries(W.map((w, i) => [i, w]));
  const Wseat = d.seats.map((x) => W[x]);
  const dets = [], more = () => { for (const x of determinize(d, hist, Wby, rnd, { M: LOT_M, K: LOT_K })) dets.push({ hands: x.hands, sd: Math.floor(rnd() * 2 ** 31) }); };
  const vals = moves.map(() => []);
  let alive = moves.map((_, a) => a), w = 0;
  const maxW = opt.nW || MAX_W, exact = opt.exact && total(s) <= (opt.root || EXACT_ROOT)[s.n];
  while (w < maxW) {
    while (dets.length < w + STEP) more();
    for (let j = w; j < w + STEP; j++) {
      const st = stateFor(d, dets[j].hands), ctx = exact ? newCtx(EXACT_BUDGET) : null;
      for (const a of alive) vals[a].push(runOneX(d, Wseat, st, moves[a], dets[j].sd, exact, ctx, opt.plan));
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
        return m <= Z * se && Math.abs(m) + Z * se >= (opt.noeps ? 0 : EPS);
      });
    }
    if (alive.length === 1) break;
  }
  return { vals, alive };
}

function playGame(deal, bot, Wbot, P, opt) {
  const rnd = rng(deal.seed), oppRnd = rng(deal.seed ^ 0x5bd1e995);
  let s = makeStateN(deal.hands, { played: 0 });
  const hist = [], seen = new Uint8Array(52);
  // W theo ghế: máy đánh hộ dùng bộ thông số của nó (shared cho chính nó, personal cho đối thủ) để đoán và đánh thử;
  // người thật (giả lập) luôn là mô hình riêng hiện tại
  let o = 0; const Wplay = deal.hands.map((_, i) => (i === bot ? null : P[deal.opps[o++]]));
  o = 0; const Wmodel = deal.hands.map((_, i) => (i === bot ? Wbot.shared : (Wbot.personal[deal.opps[o++]] || Wbot.shared)));
  let money = 0, steps = 0;
  while (s && steps++ < 400) {
    const p = s.turn;
    const mv = p === bot ? pick(s, hist, seen, Wmodel, rnd, opt) : hybridPick(s, Wplay, oppRnd, seen);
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

// Đối đầu trực tiếp (bàn 2 người): ghế 0 đánh theo bản A, ghế 1 theo bản B (mỗi bản coi đối phương là "Việt"
// — đoán bài, đánh thử theo thói quen Việt), rồi đổi ghế trên cùng bộ bài. Đo tiền của B. Đối thủ mạnh, KHÔNG phải
// chính mô hình thói quen mà máy dùng để đánh thử → đỡ thiên vị hơn kiểu đấu với người giả lập.
function playH2H(deal, optBySeat) {
  const rnd = [rng(deal.seed), rng(deal.seed ^ 0x2545f491)];
  let s = makeStateN(deal.hands.slice(0, 2), { played: 0 });
  const hist = [], seen = new Uint8Array(52);
  const Wm = optBySeat.map((o) => [o.W.shared, o.W.personal['Việt'] || o.W.shared]);
  let money = [0, 0], steps = 0;
  while (s && steps++ < 400) {
    const p = s.turn, o = optBySeat[p];
    const W = p === 0 ? Wm[0] : [Wm[1][1], Wm[1][0]]; // W theo ghế: máy ở ghế p dùng shared cho mình, "Việt" cho đối phương
    const mv = pick(s, hist, seen, W, rnd[p], o);
    const opp = [{ s: 1 - p, n: s.h[1 - p].length, out: !!((s.passed >> (1 - p)) & 1) }];
    hist.push({ s: p, k: hist.length, ch: mv ? 0 : -1, why: 'manual', forced: false, lead: !s.t, tbl: s.t ? { c: s.t.c.cards, by: s.t.by } : null,
      legal: mv ? [mv.cards] : movesAt(s).filter(Boolean).map((m) => m.cards), opp, np: 2, must: null });
    if (mv) for (const c of mv.cards) seen[c] = 1;
    const r = applyN(s, mv);
    if (r.gain) { money[0] += r.gain[0]; money[1] += r.gain[1]; }
    if (!r.s2) { money[0] += r.end[0]; money[1] += r.end[1]; break; }
    s = r.s2;
  }
  return money;
}

// Bàn thật đa số 2 người: 75% tay đôi, 15% bàn 3, 10% bàn 4
function dealOf(i, base) {
  const r = rng(base * 1000003 + i * 7919);
  const x = r(), np = x < 0.75 ? 2 : x < 0.9 ? 3 : 4;
  const deck = makeDeck();
  for (let k = deck.length - 1; k > 0; k--) { const j = Math.floor(r() * (k + 1)); [deck[k], deck[j]] = [deck[j], deck[k]]; }
  const hands = Array.from({ length: np }, (_, k) => deck.slice(k * 13, k * 13 + 13));
  const bot = Math.floor(r() * np);
  const opps = [...OPPS]; for (let k = opps.length - 1; k > 0; k--) { const j = Math.floor(r() * (k + 1)); [opps[k], opps[j]] = [opps[j], opps[k]]; }
  return { np, hands, bot, opps: opps.slice(0, np - 1), seed: Math.floor(r() * 2 ** 31) };
}

function variant(spec, M) {
  const o = { exact: false, noeps: false, plan: false, W: { shared: M.weights.shared, personal: M.weights.personal } };
  for (const part of spec.split('+')) {
    if (part === 'exact') o.exact = true;
    else if (part === 'ex12') { o.exact = true; o.root = { 2: 12, 3: 0, 4: 0 }; } // chỉ bàn 2, chỉ khi còn ≤12 lá (đoạn cuối thật)
    else if (part === 'noeps') o.noeps = true;
    else if (part === 'plan') o.plan = true;
    else if (/^par\d+$/.test(part)) o.par = +part.slice(3);
    else if (/^W\d+$/.test(part)) o.nW = +part.slice(1);
    else if (part.startsWith('w@')) { const j = JSON.parse(readFileSync(part.slice(2))); o.W = { shared: j.shared, personal: j.personal || {} }; }
    else if (part !== 'base') throw new Error('biến thể lạ: ' + part);
  }
  return o;
}

const RUN = process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop());
if (isMainThread && RUN) {
  const [nStr, specA, specB, out = 'out/botcmp.json', nwStr] = process.argv.slice(2);
  const M = JSON.parse(readFileSync('out/model.json'));
  const N = +nStr, nw = +nwStr || availableParallelism(), base = +(ENV.CMP_SEED || 12345);
  const A = variant(specA, M), B = variant(specB, M), P = M.weights.personal;
  const t0 = Date.now(), res = [];
  await Promise.all(Array.from({ length: nw }, (_, w) => new Promise((ok, bad) => {
    const ids = []; for (let i = w; i < N; i += nw) ids.push(i);
    const wk = new Worker(new URL(import.meta.url), { workerData: { ids, base, P, A, B } });
    wk.on('message', (m) => { res.push(m); if (res.length % 50 === 0) console.log(`${res.length}/${N} bộ bài · ${((Date.now() - t0) / 60000).toFixed(1)} phút`); });
    wk.on('error', bad); wk.on('exit', ok);
  })));
  const stat = (f) => { const d = res.map(f), n = d.length, m = d.reduce((t, x) => t + x, 0) / n; return { n, m: +m.toFixed(3), se: +Math.sqrt(d.reduce((t, x) => t + (x - m) ** 2, 0) / Math.max(1, n - 1) / n).toFixed(3) }; };
  const byNp = {}; for (const np of [2, 3, 4]) { const sub = res.filter((r) => r.np === np); if (sub.length) { const d = sub.map((r) => r.b - r.a), m = d.reduce((t, x) => t + x, 0) / d.length; byNp[np] = { n: sub.length, diff: +m.toFixed(3) }; } }
  const o = { A: specA, B: specB, W: MAX_W, exactAt: EXACT_AT, exactRoot: EXACT_ROOT, a: stat((r) => r.a), b: stat((r) => r.b), diff: stat((r) => r.b - r.a), byNp, minutes: +((Date.now() - t0) / 60000).toFixed(1) };
  writeFileSync(out, JSON.stringify(o));
  console.log(`${specB} − ${specA} = ${o.diff.m} ± ${o.diff.se} cây/ván (n=${o.diff.n}; A ${o.a.m}, B ${o.b.m}) · theo số người ${JSON.stringify(byNp)} · ${o.minutes} phút`);
} else if (!isMainThread && workerData && workerData.ids) {
  const { ids, base, P, A, B } = workerData;
  for (const i of ids) {
    const deal = dealOf(i, base);
    if (ENV.CMP_MODE === 'h2h') { // mỗi bộ bài 2 ván đổi ghế; a/b = tiền trung bình của A/B
      const x = playH2H(deal, [A, B]), y = playH2H(deal, [B, A]);
      parentPort.postMessage({ a: (x[0] + y[1]) / 2, b: (x[1] + y[0]) / 2, np: 2 });
      continue;
    }
    const a = playGame(deal, deal.bot, A.W, P, A), b = playGame(deal, deal.bot, B.W, P, B);
    parentPort.postMessage({ a, b, np: deal.np });
  }
}
