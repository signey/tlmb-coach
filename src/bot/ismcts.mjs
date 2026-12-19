// Tìm kiếm sâu nhiều bước (ISMCTS, góc nhìn một người chơi).
//
// Mỗi vòng lặp:
//   1. Lấy một bộ bài ẩn giả định (đã cân theo thói quen đối thủ, xem determinize trong grade-core.mjs).
//   2. Đi xuống cây: ở lượt của mình chọn nước theo UCB (chỉ trong các nước hợp lệ với bộ bài này);
//      ở lượt đối thủ, đối thủ đánh theo thói quen của họ + quy tắc chiến thuật (không dựng nhánh cho họ).
//      Nút của mình được phân biệt theo "điều mình quan sát được" khi tới lượt: đang mở vòng hay phải chặn bộ nào,
//      và đối thủ ít bài nhất còn mấy lá. Nhờ vậy nước sau của mình tuỳ theo đối thủ đã làm gì (kế hoạch có điều kiện).
//   3. Gặp nút mới thì mô phỏng nốt tới hết ván (mọi người đánh bằng thói quen + quy tắc), cộng tiền.
//   4. Cập nhật giá trị ngược lên.
// Kết quả: giá trị (tiền kỳ vọng, cây) của từng nước ở gốc, số lần thử, độ lệch chuẩn.
import { RuleEngine as RE } from '../../engines/20261216a/engine.mjs';
import { applyN, movesAt } from '../sim/solver.mjs';
import { rng, playout2, hybridPick } from '../sim/rollout.mjs';
import { determinize, stateFor } from '../grade-core.mjs';

const mkey = (mv) => (mv ? mv.cards.join('.') : 'pass');
function obsKey(s) {
  // điều người chơi 0 thấy khi tới lượt: bàn đang có gì, đối thủ ít bài nhất còn mấy lá (gom nhóm)
  let mn = 13;
  for (let i = 1; i < s.n; i++) mn = Math.min(mn, s.h[i].length);
  const b = mn <= 1 ? 1 : mn <= 2 ? 2 : mn <= 4 ? 4 : 9;
  return (s.t ? s.t.c.cards.join('.') : 'L') + '|' + b;
}
const node = () => ({ n: 0, kids: new Map() }); // kids: nước → { n, sum, sq, avail, next: Map(quan sát → node) }

// d: dòng quyết định (người ra quyết định là chỉ số 0 sau stateFor). Wby: trọng số thói quen theo ghế.
export function deepSearch(d, history, Wby, rnd, { iters = 800, K = 64, M = 128, c = 12, minRoot = 16, dets: given = null } = {}) {
  const dets = given || determinize(d, history, Wby, rnd, { M, K });
  const W = d.seats.map((x) => Wby[x]);
  const root = node();
  const baseSeen = new Uint8Array(52); for (const x of d.pub) baseSeen[x] = 1;
  const roots = dets.map((det) => stateFor(d, det.hands));
  const rootMoves = movesAt(roots[0]); // nước của mình không phụ thuộc bài ẩn
  const rootKeys = rootMoves.map(mkey);
  for (let it = 0; it < iters; it++) {
    let s = roots[it % roots.length];
    const seen = Uint8Array.from(baseSeen);
    let nd = root, money = 0, expanded = false;
    const path = []; // các cạnh (của mình) đã đi qua
    while (s) {
      if (s.turn === 0) {
        const moves = nd === root ? rootMoves : movesAt(s);
        let pick = -1;
        if (moves.length === 1) pick = 0;
        else {
          // tăng "có mặt" cho mọi nước hợp lệ ở đây (ISMCTS)
          let total = 0, unvisited = -1, best = -Infinity;
          const needMin = nd === root;
          for (let i = 0; i < moves.length; i++) {
            const k = mkey(moves[i]);
            let e = nd.kids.get(k);
            if (!e) { e = { n: 0, sum: 0, sq: 0, avail: 0, next: new Map() }; nd.kids.set(k, e); }
            e.avail++;
            if (e.n === 0 || (needMin && e.n < minRoot)) { if (unvisited < 0 || e.n < nd.kids.get(mkey(moves[unvisited])).n) unvisited = i; }
            total += e.n;
          }
          if (unvisited >= 0) pick = unvisited;
          else for (let i = 0; i < moves.length; i++) {
            const e = nd.kids.get(mkey(moves[i]));
            const u = e.sum / e.n + c * Math.sqrt(Math.log(e.avail) / e.n);
            if (u > best) { best = u; pick = i; }
          }
        }
        const mv = moves[pick], e = nd.kids.get(mkey(mv)) || (() => { const x = { n: 0, sum: 0, sq: 0, avail: 1, next: new Map() }; nd.kids.set(mkey(mv), x); return x; })();
        const fresh = e.n === 0;
        path.push(e);
        if (mv) for (const x of mv.cards) seen[x] = 1;
        const r = applyN(s, mv);
        if (r.gain) money += r.gain[0];
        if (!r.s2) { money += r.end[0]; s = null; break; }
        s = r.s2;
        if (fresh || expanded) { expanded = true; break; } // nước mới: dừng đi xuống, mô phỏng tiếp
        // đối thủ đánh tới lượt mình (hoặc hết ván)
        while (s && s.turn !== 0) {
          const om = hybridPick(s, W, rnd, seen);
          if (om) for (const x of om.cards) seen[x] = 1;
          const r2 = applyN(s, om);
          if (r2.gain) money += r2.gain[0];
          if (!r2.s2) { money += r2.end[0]; s = null; break; }
          s = r2.s2;
        }
        if (!s) break;
        const ok = obsKey(s);
        let nx = e.next.get(ok);
        if (!nx) { nx = node(); e.next.set(ok, nx); }
        nd = nx;
      } else {
        // gốc không phải lượt mình (không xảy ra khi chấm) → để đối thủ đánh
        const om = hybridPick(s, W, rnd, seen);
        if (om) for (const x of om.cards) seen[x] = 1;
        const r2 = applyN(s, om);
        if (r2.gain) money += r2.gain[0];
        if (!r2.s2) { money += r2.end[0]; s = null; break; }
        s = r2.s2;
      }
    }
    if (s) money += playout2(s, W, rng(Math.floor(rnd() * 2 ** 31)), { selfIdx: 0, seen })[0];
    for (const e of path) { e.n++; e.sum += money; e.sq += money * money; }
  }
  const stats = rootKeys.map((k, i) => {
    const e = root.kids.get(k) || { n: 0, sum: 0, sq: 0 };
    const m = e.n ? e.sum / e.n : null, v = e.n > 1 ? (e.sq - e.n * m * m) / (e.n - 1) : null;
    return { key: k, mv: rootMoves[i], n: e.n, ev: m, se: v != null ? Math.sqrt(Math.max(0, v) / e.n) : null };
  });
  let best = 0; stats.forEach((x, i) => { if (x.ev != null && (stats[best].ev == null || x.ev > stats[best].ev)) best = i; });
  return { stats, best, dets };
}
