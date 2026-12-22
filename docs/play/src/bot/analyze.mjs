// Phân tích tay bài theo luật nhà:
//  - decompose(hand): chia bài thành các bộ sao cho cần ít lượt đánh nhất (sảnh đồng chất ≥3, đôi cùng màu / đôi 2, sám, tứ quý)
//  - beatProb(combo, unseen, opps): xác suất đối thủ chặn được một bộ, tính từ những lá mình chưa thấy (đếm bài)
//  - plan(hand, unseen, opps): kế hoạch về: các bộ, bộ nào "chắc ăn" (gần như không ai chặn), còn mấy bộ rủi ro
const R = (c) => c >> 2, S = (c) => c & 3, TWO = (c) => c >> 2 === 12, RED = (c) => (c & 3) >= 2;
const P2 = Array.from({ length: 52 }, (_, i) => 2 ** i);
export const maskOf = (cards) => { let m = 0; for (const c of cards) m += P2[c]; return m; };

export function typeOf(cards) {
  const n = cards.length;
  if (n === 1) return 'single';
  const r0 = R(cards[0]);
  if (cards.every((c) => R(c) === r0)) return n === 2 ? 'pair' : n === 3 ? 'triple' : 'quad';
  return n === 8 ? 'doubleQuad' : 'straight';
}

// ===== Chia bộ =====
const memo = new Map();
function rankGroups(cards) {
  // nhóm theo hạng: 4 lá = tứ quý, 3 = sám, 2 = đôi nếu cùng màu (hoặc đôi 2), không thì 2 lá lẻ
  const by = new Map();
  for (const c of cards) { const r = R(c); if (!by.has(r)) by.set(r, []); by.get(r).push(c); }
  const plays = [];
  for (const g of by.values()) {
    g.sort((a, b) => a - b);
    if (g.length >= 3) plays.push(g);
    else if (g.length === 2 && (RED(g[0]) === RED(g[1]) || TWO(g[0]))) plays.push(g);
    else for (const c of g) plays.push([c]);
  }
  return plays;
}
// mọi cách chọn các đoạn sảnh (dài ≥3, không chồng nhau) trong một dãy liên tiếp
function segmentations(run) {
  const out = [[]];
  const rec = (start, acc) => {
    for (let i = start; i < run.length; i++) for (let j = i + 2; j < run.length; j++) {
      const next = [...acc, run.slice(i, j + 1)];
      out.push(next);
      rec(j + 1, next);
    }
  };
  rec(0, []);
  return out;
}
const junkCost = (plays) => {
  // điểm phụ để phân định khi cùng số lượt: lá lẻ nhỏ (không phải 2) càng nhiều càng dở
  let s = 0;
  for (const p of plays) if (p.length === 1 && !TWO(p[0])) s += 12 - R(p[0]);
  return s;
};
export function decompose(hand) {
  const key = maskOf(hand);
  const hit = memo.get(key);
  if (hit) return hit;
  const runs = [];
  for (let s = 0; s < 4; s++) {
    const xs = hand.filter((c) => S(c) === s && !TWO(c)).sort((a, b) => a - b);
    let run = [];
    for (const c of xs) {
      if (run.length && R(c) !== R(run[run.length - 1]) + 1) { if (run.length >= 3) runs.push(run); run = []; }
      run.push(c);
    }
    if (run.length >= 3) runs.push(run);
  }
  let options = [[]];
  for (const run of runs) {
    const segs = segmentations(run);
    const next = [];
    for (const o of options) for (const sg of segs) { next.push([...o, ...sg]); if (next.length > 600) break; }
    options = next;
  }
  let best = null, bestScore = Infinity;
  for (const straights of options) {
    const used = new Set(straights.flat());
    const plays = [...straights, ...rankGroups(hand.filter((c) => !used.has(c)))];
    const score = plays.length * 1000 + junkCost(plays);
    if (score < bestScore) { bestScore = score; best = plays; }
  }
  best = best || [];
  if (memo.size > 300000) memo.clear();
  memo.set(key, best);
  return best;
}

// ===== Xác suất bị chặn (đếm bài) =====
// unseen: những lá người chơi chưa thấy (không ở tay mình, chưa ra). opps: số lá của từng đối thủ còn có thể đáp lại.
const lnC = (() => { const t = [0]; for (let i = 1; i <= 60; i++) t[i] = t[i - 1] + Math.log(i); return t; })();
const logC = (n, k) => (k < 0 || k > n ? -Infinity : lnC[n] - lnC[k] - lnC[n - k]);
// xác suất có ít nhất một trong `b` lá cụ thể nằm trong tay đối thủ (tổng T lá, rút từ N lá chưa thấy)
const anyOf = (b, N, T) => (b <= 0 || T <= 0 ? 0 : 1 - Math.exp(logC(N - b, T) - logC(N, T)));
// xác suất một đối thủ có n lá cầm đủ cả k lá cụ thể
const allOf = (k, N, n) => { if (k > n) return 0; let p = 1; for (let j = 0; j < k; j++) p *= (n - j) / (N - j); return p; };

export function beaters(cards, unseen) {
  // các bộ trong số lá chưa thấy có thể chặn được `cards` (trừ trường hợp đơn lá, trả về danh sách lá)
  const type = typeOf(cards), top = Math.max(...cards);
  // đơn lá thường (hay gặp nhất trong mô phỏng): không cần dựng tập hợp
  if (type === 'single' && !TWO(top)) return { singles: unseen.filter((c) => (S(c) === S(top) && R(c) > R(top) && !TWO(c)) || TWO(c)), sets: [] };
  const U = new Set(unseen);
  const twos = unseen.filter(TWO);
  const quads = [];
  for (let r = 0; r < 12; r++) { const q = [r * 4, r * 4 + 1, r * 4 + 2, r * 4 + 3]; if (q.every((c) => U.has(c))) quads.push(q); }
  if (type === 'single') return { singles: twos.filter((c) => c > top), sets: quads };
  const sets = [];
  if (type === 'pair') {
    for (let i = 0; i < twos.length; i++) for (let j = i + 1; j < twos.length; j++) if (!TWO(top) || Math.max(twos[i], twos[j]) > top) sets.push([twos[i], twos[j]]);
    if (!TWO(top)) {
      const suits = cards.map(S).sort();
      for (let r = R(top) + 1; r < 12; r++) { const p = suits.map((s) => r * 4 + s); if (p.every((c) => U.has(c))) sets.push(p); }
    }
  } else if (type === 'triple') {
    if (!TWO(top)) {
      if (twos.length === 3) sets.push(twos);
      else if (twos.length === 4) for (let i = 0; i < 4; i++) sets.push(twos.filter((_, k) => k !== i));
      const suits = cards.map(S).sort();
      for (let r = R(top) + 1; r < 12; r++) { const p = suits.map((s) => r * 4 + s); if (p.every((c) => U.has(c))) sets.push(p); }
    }
  } else if (type === 'straight') {
    const L = cards.length, s = S(top);
    for (let t = R(top) + 1; t < 12; t++) { const p = []; for (let r = t - L + 1; r <= t; r++) p.push(r * 4 + s); if (p.every((c) => U.has(c))) sets.push(p); }
  } else if (type === 'quad') {
    for (const q of quads) if (R(q[0]) > R(top)) sets.push(q);
  }
  return { singles: [], sets };
}

// opps: mảng số lá của các đối thủ còn có thể đáp lại
export function beatProb(cards, unseen, opps) {
  const N = unseen.length, T = opps.reduce((t, n) => t + n, 0);
  if (!T || !N) return 0;
  const { singles, sets } = beaters(cards, unseen);
  let pNone = 1 - anyOf(singles.length, N, T);
  for (const set of sets) {
    let p = 0;
    for (const n of opps) p += allOf(set.length, N, n);
    pNone *= 1 - Math.min(1, p);
  }
  return 1 - pNone;
}
// xác suất một đối thủ chỉ còn 1 lá chặn được lá đơn `c`
export function beatProbOneCard(cards, unseen) {
  if (cards.length !== 1) return 0;
  return beaters(cards, unseen).singles.length / Math.max(1, unseen.length);
}

// ===== Kế hoạch về =====
export const RISKY = 0.2;
export function plan(hand, unseen, opps) {
  const plays = decompose(hand).map((cards) => ({ cards, bp: beatProb(cards, unseen, opps), two: cards.some(TWO) }));
  const risky = plays.filter((p) => p.bp >= RISKY);
  return { plays, n: plays.length, risky: risky.length };
}
// Có đường về chắc không: mọi bộ trừ một bộ cuối (không chứa 2) đều chắc ăn.
export function runOut(pl) {
  if (!pl.plays.length) return null;
  const fin = pl.plays.filter((p) => !p.two);
  if (!fin.length) return null; // toàn 2: không về được
  const riskyNon = pl.plays.filter((p) => p.bp >= RISKY);
  if (riskyNon.length > 1) return null;
  if (riskyNon.length === 1 && riskyNon[0].two) return null; // bộ rủi ro lại có 2 thì không để cuối được
  // bộ để về cuối: bộ rủi ro (nếu có), không thì bộ không có 2 nào đó
  const last = riskyNon[0] || fin.sort((a, b) => b.bp - a.bp)[0];
  const order = pl.plays.filter((p) => p !== last).sort((a, b) => (b.two - a.two) || (a.bp - b.bp));
  return { first: order[0] || last, last };
}
