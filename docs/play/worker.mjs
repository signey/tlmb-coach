// Luồng nghĩ của bot (chạy riêng để màn hình không bị đứng).
import { RuleEngine as RE } from './engines/20261216a/engine.mjs';
import { movesAt } from './src/sim/solver.mjs';
import { searchMove, imitMove } from './src/bot/strong.mjs';

const revive = (s) => s; // trạng thái là đối tượng thường, gửi qua lại được nguyên vẹn

self.onmessage = (ev) => {
  const { id, s: s0, hist, seen: seenArr, W, kind, K, must, seed } = ev.data;
  try {
    const s = revive(s0);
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
void RE;
