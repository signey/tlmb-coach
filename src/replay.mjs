// Phát lại biên bản ván bằng đúng phiên bản engine lúc chơi.
// Mỗi ván ghi trường v = APP_V; engines/<v>/engine.mjs là bản engine của phiên bản đó (lấy từ lịch sử repo tlmb).
import { readdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ENG_DIR = join(ROOT, 'engines');
export const ENGINE_VERSIONS = readdirSync(ENG_DIR).sort();
const cache = new Map();

export async function engineFor(v) {
  // Phiên bản không có trong engines/ → dùng bản gần nhất trước nó (engine thường chỉ đổi ở giao diện).
  let pick = ENGINE_VERSIONS.filter((x) => x <= v).pop() || ENGINE_VERSIONS[0];
  if (!cache.has(pick)) cache.set(pick, await import(pathToFileURL(join(ENG_DIR, pick, 'engine.mjs')).href));
  return { E: cache.get(pick), version: pick, exact: pick === v };
}

export function setupMachine(E, rec) {
  let sm, tries = 0;
  do {
    sm = new E.RoomStateMachine('r');
    for (let i = 0; i < 4; i++) { sm.claim(i, 'u' + i); sm.setOnline(i, true, rec.dealtAt); }
    sm.seatOrder = rec.order; sm.gameNo = rec.no - 1;
    sm.deal(rec.dealtAt, E.seededRng(1000 + tries++), { active: rec.active, reseated: false, redeals: rec.redeals || 0 });
  } while (sm.phase !== 'playing' && tries < 50);
  sm.gameNo = rec.no; // deal() không tăng số ván (việc đó do bước bắt đầu ván làm)
  const g = sm.game;
  g.hands = rec.hands0.map((h) => [...h]);
  g.firstGame = rec.firstGame; g.opener = g.turn = g.lastSeat = rec.opener;
  g.mustInclude = rec.firstGame ? Math.min(...rec.hands0.flat()) : null;
  g.vote = null;
  return sm;
}

export function applyMove(sm, rec, m) {
  return m.k === 'x'
    ? sm.pass(m.s, rec.dealtAt + m.t, { reason: m.why === 'stuck' ? 'manual' : m.why })
    : sm.play(m.s, m.c, rec.dealtAt + m.t, { auto: !!m.auto });
}

// Phát lại cả ván. onBefore(sm, m, k) được gọi ngay trước mỗi nước (trạng thái đúng lúc ra quyết định).
// Trả về { ok, delta, err } — delta là tiền tính lại, so với rec.result.delta.
export function replay(E, rec, onBefore) {
  if (rec.result && rec.result.instant) return { ok: true, instant: true, delta: rec.result.delta, moves: 0 };
  const sm = setupMachine(E, rec);
  for (let k = 0; k < rec.moves.length; k++) {
    const m = rec.moves[k];
    if (sm.phase !== 'playing') return { ok: false, err: `ván đã hết trước nước ${k}` };
    if (sm.game.turn !== m.s) return { ok: false, err: `nước ${k}: tới lượt ghế ${sm.game.turn}, biên bản ghi ghế ${m.s}` };
    if (onBefore) onBefore(sm, m, k);
    const r = applyMove(sm, rec, m);
    if (r && r.ok === false) return { ok: false, err: `nước ${k}: engine từ chối (${r.code || r.error || JSON.stringify(r)})` };
  }
  const h = sm.history[sm.history.length - 1];
  if (!h || h.no !== rec.no) return { ok: false, err: 'ván chưa kết thúc sau nước cuối' };
  return { ok: true, delta: h.delta, moves: rec.moves.length, sm };
}

export function* allGames(exportJson) {
  for (const r of exportJson.rooms) for (const rec of r.games) yield { room: r.room, rec };
}
