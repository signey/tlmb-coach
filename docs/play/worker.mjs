// Luồng nghĩ của bot (chạy riêng để màn hình không bị đứng).
import { applyN, makeStateN, movesAt } from './src/sim/solver.mjs';
import { searchMove, imitMove, histEntry } from './src/bot/strong.mjs';

const same = (a, b) => a.length === b.length && a.every((c) => b.includes(c));

// Chấm lại một ván đã chơi: ở mỗi nước của ghế `me` có từ 2 lựa chọn trở lên, bot mạnh thử MỌI nước
// trên cùng các bộ bài giả định (cùng hạt giống) → tiền kỳ vọng từng nước → nước của anh kém nước tốt nhất bao nhiêu.
function analyzeGame(rec, W, K, me = 0) {
  let s = makeStateN(rec.hands0, { turn: rec.opener, played: 0 });
  const hist = [], seen = new Uint8Array(52), out = [];
  let must = rec.must;
  for (let i = 0; i < rec.moves.length; i++) {
    const m = rec.moves[i];
    let ms = movesAt(s);
    if (must != null) ms = ms.filter((x) => x && x.cards.includes(must));
    const mv = m.cards ? ms.find((x) => x && same(x.cards, m.cards)) : null;
    if (m.cards && !mv) throw new Error(`nước ${i + 1} không khớp luật`);
    if (s.turn === me && ms.length > 1) {
      const r = searchMove(s, hist, seen, W, 7919 * (i + 1) + rec.t % 100000, { K, moves: ms });
      const key = (c) => (c ? [...c].sort((a, b) => a - b).join('.') : 'pass');
      const evOf = new Map(r.stats.map((x) => [key(x.mv ? x.mv.cards : null), x.ev]));
      const best = r.stats[0];
      const evMine = evOf.get(key(m.cards));
      out.push({
        i, hand: s.h[me].slice(), table: s.t ? s.t.c.cards : null, tableBy: s.t ? s.t.by : null,
        opp: s.h.map((h) => h.length), mine: m.cards, best: best.mv ? best.mv.cards : null,
        evMine, evBest: best.ev, loss: best.ev - evMine, n: ms.length, think: m.think ?? null, hint: !!m.hint,
        top: r.stats.slice(0, 3).map((x) => ({ cards: x.mv ? x.mv.cards : null, ev: x.ev })),
      });
    }
    hist.push({ ...histEntry(s, mv, hist.length, seen, must), p: rec.names[s.turn] });
    if (mv) { for (const c of mv.cards) seen[c] = 1; must = null; }
    const res = applyN(s, mv);
    if (!res.s2) break;
    s = res.s2;
  }
  return out;
}

self.onmessage = (ev) => {
  const { id, type } = ev.data;
  try {
    if (type === 'analyze') {
      const { rec, W, K } = ev.data;
      self.postMessage({ id, rows: analyzeGame(rec, W, K) });
      return;
    }
    const { s, hist, seen: seenArr, W, kind, K, must, seed } = ev.data;
    const seen = Uint8Array.from(seenArr);
    let moves = null;
    if (must != null) moves = movesAt(s).filter((m) => m && m.cards.includes(must));
    let mv, stats = null;
    if (kind === 'strong' || kind === 'hint') {
      const r = searchMove(s, hist, seen, W, seed, { K, moves });
      mv = r.mv; stats = r.stats.slice(0, 5).map((x) => ({ cards: x.mv ? x.mv.cards : null, ev: x.ev }));
    } else {
      mv = imitMove(s, seen, W, seed, { moves });
    }
    self.postMessage({ id, cards: mv ? mv.cards : null, stats });
  } catch (e) {
    self.postMessage({ id, error: String(e && e.stack || e) });
  }
};
