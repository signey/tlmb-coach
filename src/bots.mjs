// Kiểm chứng máy tìm nước: cho "máy" đấu với bot bắt chước từng đối thủ trên bàn 2 người.
// Mỗi bộ bài chia được đánh 2 lần đổi tay (giảm may rủi). So với "bot bắt chước Tùng" đánh đúng các bộ bài đó:
// nếu máy lời hơn bot bắt chước Tùng rõ ràng thì làm theo gợi ý của máy là có lợi thật.
// Cách chạy: node src/bots.mjs [số bộ bài mỗi đối thủ] [người được dạy]  → out/bots.json
import { readFileSync, writeFileSync } from 'node:fs';
import { RuleEngine as RE, makeDeck } from '../engines/20261216a/engine.mjs';
import { applyN, makeStateN, movesAt } from './sim/solver.mjs';
import { policyPick, rng } from './sim/rollout.mjs';
import { determinize, stateFor, CFG } from './grade-core.mjs';
import { playout } from './sim/rollout.mjs';

const M = JSON.parse(readFileSync('out/model.json'));
const N = +process.argv[2] || 60;
const ME = process.argv[3] || 'Tùng';
const SEARCH_K = 24;

// Máy: ở mỗi lượt, rút bài ẩn của đối thủ theo thói quen của họ, thử từng nước bằng mô phỏng, chọn nước lời nhất.
function searchPick(s, hist, pub, Wby, rnd) {
  const moves = movesAt(s);
  if (moves.length === 1) return moves[0];
  const p = s.turn, n = s.n, opp = [];
  for (let k = 1; k < n; k++) { const i = (p + k) % n; opp.push({ s: i, n: s.h[i].length, out: !!((s.passed >> i) & 1) }); }
  const d = {
    k: hist.length, s: p, h: s.h[p], pub, opp, np: n, lead: !s.t, tbl: s.t ? { c: s.t.c.cards, by: s.t.by } : null,
    seats: [p, ...opp.map((o) => o.s)], played: [p, ...opp.map((o) => o.s)].map((i) => !!((s.played >> i) & 1)),
    chain: { qc: s.ch.qc, sc: s.ch.sc, list: s.ch.list.map((x) => ({ a: x.a, to: x.to })) }, opens: s.opens,
  };
  const dets = determinize(d, hist, Wby, rnd, { M: 64, K: SEARCH_K });
  const W = d.seats.map((x) => Wby[x]);
  const val = moves.map(() => 0);
  for (const det of dets) {
    const st = stateFor(d, det.hands);
    const seed = Math.floor(rnd() * 2 ** 31);
    moves.forEach((mv, a) => {
      const r = applyN(st, mv);
      let v = r.gain ? r.gain[0] : 0;
      v += r.s2 ? playout(r.s2, W, rng(seed), { exact: false })[0] : r.end[0];
      val[a] += v;
    });
  }
  let b = 0; val.forEach((v, a) => { if (v > val[b]) b = a; });
  return moves[b];
}

function playGame(hands, kinds, Wby, seed) {
  const rnd = rng(seed);
  let s = makeStateN(hands, { played: 0 });
  const money = new Array(hands.length).fill(0), hist = [], pub = [];
  while (s) {
    const p = s.turn;
    const mv = kinds[p] === 'search' ? searchPick(s, hist, pub.slice(), Wby, rnd) : policyPick(s, [Wby[0], Wby[1]], rnd);
    // ghi lại như một dòng quyết định (để máy rút bài ẩn theo các lần đối thủ bỏ lượt)
    hist.push({ s: p, k: hist.length, ch: mv ? 0 : -1, why: 'manual', lead: !s.t, tbl: s.t ? { c: s.t.c.cards, by: s.t.by } : null,
      legal: mv ? [mv.cards] : movesAt(s).filter(Boolean).map((m) => m.cards), opp: [{ s: 1 - p, n: s.h[1 - p].length }], np: 2 });
    if (mv) pub.push(...mv.cards);
    const r = applyN(s, mv);
    if (r.gain) r.gain.forEach((v, i) => (money[i] += v));
    if (!r.s2) { r.end.forEach((v, i) => (money[i] += v)); break; }
    s = r.s2;
  }
  return money;
}

function deal(seed) {
  const r = rng(seed), d = makeDeck();
  for (let i = d.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [d[i], d[j]] = [d[j], d[i]]; }
  const h = [0, 1].map((k) => d.slice(k * 13, k * 13 + 13).sort((a, b) => a - b));
  if (h.some((x) => x.filter((c) => c >> 2 === 12).length === 4)) return null; // tới trắng: bỏ
  return h;
}

const res = { me: ME, deals: N, searchK: SEARCH_K, vs: {} };
const t0 = Date.now();
for (const opp of ['Tùng', 'Việt', 'VA', 'Duy'].filter((x) => x !== ME)) {
  const Wme = M.weights.personal[ME], Wop = M.weights.personal[opp];
  const search = [], imit = [];
  let seed = 1000;
  for (let i = 0; i < N; i++) {
    let h; do { h = deal(seed++); } while (!h);
    for (const flip of [0, 1]) {
      const hands = flip ? [h[1], h[0]] : h;
      // người được dạy ngồi ghế 0, đi trước ở ván lẻ, đi sau ở ván chẵn (đổi thứ tự bằng cách xoay ghế)
      const first = (i + flip) % 2;
      const order = first ? [1, 0] : [0, 1];
      const H = order.map((x) => hands[x]), meAt = order.indexOf(0);
      const W2 = order.map((x) => (x === 0 ? Wme : Wop));
      const kindsS = order.map((x) => (x === 0 ? 'search' : 'imit')), kindsI = order.map(() => 'imit');
      search.push(playGame(H, kindsS, W2, seed * 3 + flip)[meAt]);
      imit.push(playGame(H, kindsI, W2, seed * 3 + flip)[meAt]);
    }
  }
  const diff = search.map((v, j) => v - imit[j]);
  const mean = (a) => a.reduce((t, x) => t + x, 0) / a.length;
  const se = (a) => { const m = mean(a); return Math.sqrt(a.reduce((t, x) => t + (x - m) ** 2, 0) / (a.length - 1) / a.length); };
  res.vs[opp] = { games: search.length, search: +mean(search).toFixed(3), imit: +mean(imit).toFixed(3), gain: +mean(diff).toFixed(3), se: +se(diff).toFixed(3) };
  console.log(opp, res.vs[opp], `${((Date.now() - t0) / 60000).toFixed(1)} phút`);
}
writeFileSync('out/bots.json', JSON.stringify(res, null, 1));
