// Mô phỏng phần còn lại của ván trên trạng thái nhanh (solver.mjs), mỗi người đánh theo mô hình bắt chước của chính họ.
// Khi bài còn ít thì giải chính xác (mọi người biết bài nhau, đánh hoàn hảo) thay cho mô phỏng.
import { RuleEngine as RE } from '../../engines/20261216a/engine.mjs';
import { applyN, movesAt, solveN, newCtx } from './solver.mjs';
import { features, probs, sample } from './policy.mjs';

export function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Trạng thái cho chính sách tại lượt của người s.turn
export function policyState(s, moves) {
  const p = s.turn, n = s.n;
  const legal = [], idx = [];
  let canPass = false;
  moves.forEach((m, i) => { if (m == null) canPass = true; else { legal.push(m.cards); idx.push(i); } });
  const lead = !s.t;
  const oppN = [];
  for (let k = 1; k < n; k++) oppN.push(s.h[(p + k) % n].length);
  return {
    st: { hand: s.h[p], legal, canPass: canPass && !lead, lead, table: s.t ? s.t.c.cards : null, oppN, ownerN: s.t && s.t.by !== p ? s.h[s.t.by].length : null, np: n },
    map: canPass && !lead ? [...idx, moves.indexOf(null)] : idx,
  };
}

export function policyPick(s, W, rnd) {
  const moves = movesAt(s);
  if (moves.length === 1) return moves[0];
  const { st, map } = policyState(s, moves);
  if (!st.legal.length) return null; // chỉ còn bỏ lượt
  const p = probs(features(st), W[s.turn]);
  return moves[map[sample(p, rnd)]];
}

const total = (s) => s.h.reduce((t, h) => t + h.length, 0);
export const ENDGAME = { 2: 14, 3: 12, 4: 11 };

// Chơi tiếp tới hết ván. W[i] = trọng số chính sách của người i. Trả về vector tiền (cây) từ giờ tới cuối.
export function playout(s, W, rnd, { exact = true, budget = 60000 } = {}) {
  const money = new Array(s.n).fill(0);
  let cur = s, steps = 0;
  while (cur) {
    if (exact && total(cur) <= ENDGAME[cur.n]) {
      try {
        const v = solveN(cur, newCtx(budget));
        for (let i = 0; i < cur.n; i++) money[i] += v[i];
        return money;
      } catch { /* quá ngân sách: đánh tiếp bằng mô phỏng */ }
    }
    const mv = policyPick(cur, W, rnd);
    const r = applyN(cur, mv);
    if (r.gain) for (let i = 0; i < cur.n; i++) money[i] += r.gain[i];
    if (!r.s2) { for (let i = 0; i < cur.n; i++) money[i] += r.end[i]; return money; }
    cur = r.s2;
    if (++steps > 400) return money; // phòng vòng lặp (không nên xảy ra)
  }
  return money;
}

export const classify = (cards) => RE.classify(cards);
