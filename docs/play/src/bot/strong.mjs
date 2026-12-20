// Bot mạnh dùng cho trang đánh thử (chạy được cả trong trình duyệt lẫn Node).
// Cách nghĩ giống máy chấm: đoán bài đối thủ từ mọi nước họ đã đánh / bỏ (theo thói quen của từng người),
// rút K bộ bài giả định, thử từng nước, mô phỏng tới hết ván (mình đánh tiếp bằng bot chiến thuật,
// đối thủ bằng thói quen + quy tắc chiến thuật), chọn nước được nhiều tiền nhất trung bình.
import { applyN, movesAt } from '../sim/solver.mjs';
import { rng, playout2, hybridPick } from '../sim/rollout.mjs';
import { determinize, stateFor } from '../grade-core.mjs';

const pubOf = (seen) => { const a = []; for (let c = 0; c < 52; c++) if (seen[c]) a.push(c); return a; };
const oppOf = (s, p) => { const o = []; for (let k = 1; k < s.n; k++) { const i = (p + k) % s.n; o.push({ s: i, n: s.h[i].length, out: !!((s.passed >> i) & 1) }); } return o; };

// Góc nhìn của người đang đi (ghế s.turn): bài mình, bài đã ra, số lá đối thủ…
export function viewFor(s, seen, k) {
  const p = s.turn, opp = oppOf(s, p);
  return {
    k, s: p, h: s.h[p], pub: pubOf(seen), opp, np: s.n, lead: !s.t, tbl: s.t ? { c: s.t.c.cards, by: s.t.by } : null,
    seats: [p, ...opp.map((o) => o.s)], played: [p, ...opp.map((o) => o.s)].map((i) => !!((s.played >> i) & 1)),
    chain: { qc: s.ch.qc, sc: s.ch.sc, list: s.ch.list.map((x) => ({ a: x.a, to: x.to })) }, opens: s.opens,
  };
}

// Ghi lại một nước (trước khi áp dụng) theo đúng dạng biên bản để bot khác suy luận ngược.
export function histEntry(s, mv, k, seen, must = null) {
  const p = s.turn;
  return {
    s: p, k, ch: mv ? 0 : -1, why: 'manual', forced: movesAt(s).length === 1, must, lead: !s.t, tbl: s.t ? { c: s.t.c.cards, by: s.t.by } : null,
    legal: mv ? [mv.cards] : [], opp: oppOf(s, p), np: s.n, pub: pubOf(seen),
  };
}

// Tìm nước tốt nhất cho ghế s.turn. W: trọng số thói quen theo ghế (mảng). moves: danh sách nước được phép (mặc định: mọi nước).
// Trả về { mv, stats: [{ mv, ev }] } — ev: tiền kỳ vọng (cây) của người đi, tính từ lúc này tới hết ván.
export function searchMove(s, hist, seen, W, seed, { K = 24, moves = null } = {}) {
  const ms = moves || movesAt(s);
  if (ms.length === 1) return { mv: ms[0], stats: [{ mv: ms[0], ev: null }] };
  const rnd = rng(seed);
  const d = viewFor(s, seen, hist.length);
  const Wby = Object.fromEntries(W.map((w, i) => [i, w]));
  const dets = determinize(d, hist, Wby, rnd, { M: Math.max(128, 4 * K), K });
  const Wseat = d.seats.map((x) => W[x]);
  const val = ms.map(() => 0);
  for (const det of dets) {
    const st = stateFor(d, det.hands);
    const sd = Math.floor(rnd() * 2 ** 31);
    ms.forEach((mv, a) => {
      const r = applyN(st, mv);
      let v = r.gain ? r.gain[0] : 0;
      if (!r.s2) v += r.end[0];
      else { const sn = Uint8Array.from(seen); if (mv) for (const c of mv.cards) sn[c] = 1; v += playout2(r.s2, Wseat, rng(sd), { selfIdx: 0, seen: sn, oppMode: 'hybrid' })[0]; }
      val[a] += v;
    });
  }
  let b = 0; val.forEach((v, a) => { if (v > val[b]) b = a; });
  return { mv: ms[b], stats: ms.map((mv, a) => ({ mv, ev: val[a] / dets.length })).sort((x, y) => y.ev - x.ev) };
}

// Bot "giống người thật": thói quen của người đó + quy tắc chiến thuật cơ bản (không tự kẹt 2, chặn người sắp về).
export function imitMove(s, seen, W, seed, { moves = null } = {}) {
  if (moves) return searchMove(s, [], seen, W, seed, { K: 8, moves }).mv; // nước đầu bắt buộc có lá nhỏ nhất: chọn nhanh
  return hybridPick(s, W, rng(seed), seen);
}
