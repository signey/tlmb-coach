// Bot chiến thuật: đánh theo kế hoạch về, chỉ dùng thông tin người chơi thật sự có
// (bài mình, bài đã ra, số lá từng đối thủ, ai đã bỏ vòng). Không nhìn bài người khác.
//
// Nguyên tắc (mỗi cái đều có thế bài kiểm tra trong test/tactics-cases.mjs):
//  1. Về được ngay thì về. Có đường về chắc (mọi bộ trừ bộ cuối đều không ai chặn được) thì đi theo đường đó.
//  2. Không bao giờ tự để trên tay chỉ còn 2 (không về bằng 2 được): lá không phải 2 cuối cùng phải để về sau cùng.
//  3. Đối thủ còn 1 lá: mở bằng bộ nhiều lá; không có thì mở lá đơn khó bị chặn nhất. Chủ bàn còn 1–2 lá: phải chặn.
//  4. Bình thường: mở bộ yếu nhất trong kế hoạch, chặn bằng lá rác rẻ nhất, không phá bộ, giữ 2 tới lúc cần.
//  5. Chặt được 2 bằng tứ quý (hoặc đôi 2 bằng 2 tứ quý) thì chặt.
import { RuleEngine as RE } from '../../engines/20261216a/engine.mjs';
import { legalMoves } from '../sim/solver.mjs';
import { plan, runOut, beatProb, beatProbOneCard, RISKY } from './analyze.mjs';

const R = (c) => c >> 2, TWO = (c) => c >> 2 === 12;
// Ngưỡng có thể chỉnh (đã thử trên đấu trường, xem README)
export const CFG = { twoMinOpp: 4, twoHand: 6, twoTop: 10, brkMinOpp: 3, brkHand: 5, leadMulti: 99, cheapMax: 12, ...(globalThis.process?.env?.PLANNER_CFG ? JSON.parse(globalThis.process.env.PLANNER_CFG) : {}) };
const without = (hand, cards) => { const s = new Set(cards); return hand.filter((c) => !s.has(c)); };
const onlyTwos = (h) => h.length > 0 && h.every(TWO);
const key = (cards) => [...cards].sort((a, b) => a - b).join('.');

// view: { hand, legal: [[lá]], table: [lá] | null, ownerN, opps: [{ n, out }], unseen: [lá] }
// trả về mảng lá để đánh, hoặc null = bỏ lượt
export function choose(view) {
  const { hand, legal, table, opps, unseen } = view;
  if (!legal.length) return null;
  const all = opps.map((o) => o.n);
  const live = opps.filter((o) => !o.out).map((o) => o.n);
  const minOpp = Math.min(...all);
  const byKey = new Map(legal.map((c) => [key(c), c]));
  const legalOf = (cards) => byKey.get(key(cards));
  const winNow = legal.find((c) => c.length === hand.length);
  if (winNow) return winNow;
  const safe = legal.filter((c) => !onlyTwos(without(hand, c))); // không tự kẹt 2
  const pool = safe.length ? safe : legal;

  if (!table) return lead(view, pool, legalOf, all, minOpp);

  // ===== Theo vòng =====
  const tt = RE.classify(table);
  const chop = pool.find((c) => (TWO(tt.top) && tt.type === 'single' && c.length === 4) || (tt.type === 'pair' && TWO(tt.top) && c.length === 8));
  if (chop) return chop;
  const P0 = plan(hand, unseen, all);
  const opts = pool.map((c) => {
    const rest = without(hand, c), P = plan(rest, unseen, all);
    return { c, two: c.some(TWO), delta: P.n - (P0.n - 1), bp: beatProb(c, unseen, live), ro: runOut(P), top: Math.max(...c) };
  });
  // chủ bàn (hoặc người sắp được mở vòng) còn 1–2 lá: phải giành vòng
  if (view.ownerN != null && view.ownerN <= 2) {
    return opts.sort((a, b) => a.bp - b.bp || a.delta - b.delta || a.top - b.top)[0].c;
  }
  // chặn xong là có đường về chắc
  const win = opts.filter((o) => o.ro && o.bp < RISKY).sort((a, b) => a.delta - b.delta || a.top - b.top);
  if (win.length) return win[0].c;
  // chặn rẻ: không phá bộ, không dùng 2
  const cheap = opts.filter((o) => o.delta <= 0 && !o.two && R(o.top) <= CFG.cheapMax).sort((a, b) => a.top - b.top);
  if (cheap.length) return cheap[0].c;
  // dùng 2: khi đối thủ sắp về, khi mình còn ít bài, hoặc lá trên bàn là K, A
  const twos = opts.filter((o) => o.two && o.delta <= 0).sort((a, b) => a.top - b.top);
  if (twos.length && (minOpp <= CFG.twoMinOpp || hand.length <= CFG.twoHand || R(tt.top) >= CFG.twoTop)) return twos[0].c;
  // phá bộ để chặn: chỉ khi gấp
  const brk = opts.filter((o) => !o.two).sort((a, b) => a.delta - b.delta || a.top - b.top);
  if (brk.length && (minOpp <= CFG.brkMinOpp || hand.length <= CFG.brkHand)) return brk[0].c;
  return null;
}

function lead(view, pool, legalOf, all, minOpp) {
  const { hand, unseen } = view;
  const P = plan(hand, unseen, all);
  const pick = (plays) => { for (const p of plays) { const m = legalOf(p.cards); if (m && pool.includes(m)) return m; } return null; };
  // 1. đường về chắc
  const ro = runOut(P);
  if (ro) { const m = pick([ro.first, ro.last]); if (m) return m; }
  // 2. lá không phải 2 duy nhất còn lại phải để về cuối: đánh 2 trước
  const non2 = P.plays.filter((p) => !p.two), withTwo = P.plays.filter((p) => p.two);
  if (non2.length === 1 && withTwo.length) {
    const m = pick([...withTwo].sort((a, b) => a.bp - b.bp));
    if (m) return m;
  }
  // 3. đối thủ còn 1 lá: mở bộ nhiều lá; không có thì lá đơn khó bị chặn nhất
  if (minOpp === 1) {
    const multi = P.plays.filter((p) => p.cards.length >= 2 && !p.two).sort((a, b) => Math.max(...a.cards) - Math.max(...b.cards));
    const m = pick(multi) || pick(P.plays.filter((p) => p.cards.length >= 2));
    if (m) return m;
    const singles = pool.filter((c) => c.length === 1).sort((a, b) => beatProbOneCard(a, unseen) - beatProbOneCard(b, unseen));
    if (singles.length) return singles[0];
  }
  // đối thủ còn 2 lá: tránh mở đôi họ có thể chặn
  const danger2 = minOpp === 2;
  // 4. bình thường: mở bộ rủi ro yếu nhất (giữ bộ chắc ăn và 2 để giành lại vòng)
  const risky = P.plays.filter((p) => !p.two && p.bp >= RISKY && !(danger2 && p.cards.length === 2 && p.bp > 0.3))
    .sort((a, b) => {
      // bộ nhiều lá có lá cao nhất không quá leadMulti thì ưu tiên mở trước (đi được nhiều lá một lượt)
      const ma = a.cards.length >= 2 && R(Math.max(...a.cards)) <= CFG.leadMulti, mb = b.cards.length >= 2 && R(Math.max(...b.cards)) <= CFG.leadMulti;
      return (mb - ma) || Math.max(...a.cards) - Math.max(...b.cards) || b.cards.length - a.cards.length;
    });
  const m = pick(risky) || pick(P.plays.filter((p) => !p.two).sort((a, b) => b.bp - a.bp)) || pick(P.plays);
  if (m) return m;
  // kế hoạch không khớp nước hợp lệ (vd. nước đầu ván phải có 3♠): lấy nước hợp lệ nhỏ nhất
  return [...pool].sort((a, b) => Math.max(...a) - Math.max(...b) || b.length - a.length)[0];
}

// Chỉ những tình huống có đáp án rõ (về ngay, đường về chắc, tránh kẹt 2, đối thủ sắp về, chặt 2).
// Trả về undefined khi không có quy tắc nào áp dụng → để thói quen quyết định.
// Kiểm tra nhanh trước khi phân tích (để mô phỏng chạy nhanh): chỉ tính kỹ khi có thể có quy tắc áp dụng.
export const MAYBE_HAND = 7;
export function tactical(view) {
  const { hand, legal, table, opps, unseen } = view;
  if (!legal.length) return undefined;
  const all = opps.map((o) => o.n), minOpp = Math.min(...all);
  const has2 = hand.some(TWO), t2 = table && table.some(TWO);
  if (hand.length > MAYBE_HAND && minOpp > 2 && !(view.ownerN != null && view.ownerN <= 2) && !t2 && !has2) return undefined;
  const winNow = legal.find((c) => c.length === hand.length);
  if (winNow) return winNow;
  const safe = legal.filter((c) => !onlyTwos(without(hand, c)));
  if (!table) {
    if (minOpp <= 2) return choose(view);
    if (hand.length > MAYBE_HAND && !has2) return undefined;
    const P = plan(hand, unseen, all);
    if (runOut(P)) return choose(view);
    const non2 = P.plays.filter((p) => !p.two), withTwo = P.plays.filter((p) => p.two);
    if (non2.length === 1 && withTwo.length) return choose(view);
    if (safe.length < legal.length) return { avoid: legal.filter((c) => !safe.includes(c)) };
    return undefined;
  }
  const tt = RE.classify(table);
  const chop = safe.find((c) => (TWO(tt.top) && tt.type === 'single' && c.length === 4) || (tt.type === 'pair' && TWO(tt.top) && c.length === 8));
  if (chop) return chop;
  if ((view.ownerN != null && view.ownerN <= 2) || minOpp <= 1) return choose(view);
  // chặn xong có đường về chắc
  const live = opps.filter((o) => !o.out).map((o) => o.n);
  if (hand.length <= MAYBE_HAND + 1) for (const c of safe) { const rest = without(hand, c); if (runOut(plan(rest, unseen, all)) && beatProb(c, unseen, live) < RISKY) return choose(view); }
  if (safe.length < legal.length) return { avoid: legal.filter((c) => !safe.includes(c)) };
  return undefined;
}

// Từ một dòng quyết định (dữ liệu thật hoặc thế bài kiểm tra)
export function plannerDecision(d) {
  const known = new Set([...d.h, ...d.pub]);
  const unseen = []; for (let c = 0; c < 52; c++) if (!known.has(c)) unseen.push(c);
  const owner = d.tbl ? d.opp.find((o) => o.s === d.tbl.by) : null;
  return choose({ hand: d.h, legal: d.legal, table: d.tbl ? d.tbl.c : null, ownerN: owner ? owner.n : null, opps: d.opp.map((o) => ({ n: o.n, out: o.out })), unseen });
}

export function viewOf(s, seen) {
  const p = s.turn, n = s.n, hand = s.h[p];
  const tc = s.t ? s.t.c : null;
  const legal = legalMoves(hand, tc).map((m) => m.cards);
  const inHand = new Uint8Array(52); for (const c of hand) inHand[c] = 1;
  const unseen = []; for (let c = 0; c < 52; c++) if (!seen[c] && !inHand[c]) unseen.push(c);
  const opps = [];
  for (let k = 1; k < n; k++) { const i = (p + k) % n; opps.push({ n: s.h[i].length, out: !!((s.passed >> i) & 1) }); }
  return { hand, legal, table: tc ? tc.cards : null, ownerN: s.t && s.t.by !== p ? s.h[s.t.by].length : null, opps, unseen };
}

// Từ trạng thái mô phỏng nhanh (solver.mjs). seen: Uint8Array(52), 1 = lá đã ra.
export function plannerState(s, seen) {
  const p = s.turn, n = s.n, hand = s.h[p];
  const tc = s.t ? s.t.c : null;
  const legal = legalMoves(hand, tc).map((m) => m.cards);
  const inHand = new Uint8Array(52); for (const c of hand) inHand[c] = 1;
  const unseen = []; for (let c = 0; c < 52; c++) if (!seen[c] && !inHand[c]) unseen.push(c);
  const opps = [];
  for (let k = 1; k < n; k++) { const i = (p + k) % n; opps.push({ n: s.h[i].length, out: !!((s.passed >> i) & 1) }); }
  return choose({ hand, legal, table: tc ? tc.cards : null, ownerN: s.t && s.t.by !== p ? s.h[s.t.by].length : null, opps, unseen });
}
