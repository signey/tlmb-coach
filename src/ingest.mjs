// Đọc file xuất (hoặc dữ liệu kéo từ Firebase), kiểm tra từng ván, ghi ra:
//   out/games.jsonl.gz      — mỗi dòng một ván (id, thời gian, ai chơi, bài chia, tiền)
//   out/decisions.jsonl.gz  — mỗi dòng một quyết định
//   out/ingest-report.json  — số liệu kiểm tra
// Cách chạy: node src/ingest.mjs data/export-20261218.json
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { allGames, engineFor, replay } from './replay.mjs';
import { decisionsOf, gameId } from './decisions.mjs';

const file = process.argv[2] || 'data/export-20261218.json';
// Máy đánh hộ (b:1 trong biên bản, game từ bản 20261220): ván nào một ghế có dù chỉ một nước máy đánh hộ thì CẢ VÁN của ghế đó
// tính là của "Máy" — không tính vào tiền, trình độ, thói quen của người ngồi ghế đó. Tên thật giữ trong names0.
export const BOT_NAME = 'Máy';
const ex = JSON.parse(readFileSync(file, 'utf8'));
const games = [], decisions = [], bad = [];
for (const { room, rec } of allGames(ex)) {
  try {
    const { E } = await engineFor(rec.v);
    const chk = replay(E, rec);
    const same = chk.ok && chk.delta.every((x, i) => x === rec.result.delta[i]);
    if (!same) throw new Error(chk.err || 'tiền tính lại không khớp');
    const d = await decisionsOf(room, rec);
    const assist = [...new Set((rec.moves || []).filter((m) => m.b).map((m) => m.s))].sort();
    const names = rec.names.map((n, s) => (assist.includes(s) ? BOT_NAME : n));
    if (assist.length) for (const x of d.decisions) if (assist.includes(x.s)) { if (x.why === 'x') x.bot = 1; x.p = BOT_NAME; x.why = 'x'; } // bot = nước máy đánh thật (b:1)
    games.push({
      id: d.id, room, no: rec.no, v: rec.v, t0: rec.dealtAt, t1: rec.endAt, names, active: rec.active,
      ...(assist.length ? { assist, names0: rec.names } : {}),
      order: rec.order, opener: rec.opener, firstGame: !!rec.firstGame, redeals: rec.redeals || 0, voteBy: rec.voteBy ?? null,
      hands0: rec.hands0, winner: rec.result.winner, instant: rec.result.instant || null, delta: rec.result.delta,
      chops: rec.result.chops || [], lines: rec.result.lines || [], nMoves: rec.moves.length,
    });
    decisions.push(...d.decisions);
  } catch (e) { bad.push({ id: gameId(room, rec.no), err: e.message }); }
}
// Giờ máy sai (trước 2025) → lấy theo ván liền trước cùng phòng, đánh dấu badTime.
const BAD_T = Date.UTC(2025, 0, 1);
for (const g of games) {
  if (g.t0 >= BAD_T) continue;
  const near = games.filter((x) => x.room === g.room && x.t0 >= BAD_T).sort((x, y) => Math.abs(x.no - g.no) - Math.abs(y.no - g.no))[0];
  const dur = g.t1 >= BAD_T || !g.t1 ? 0 : Math.max(0, g.t1 - g.t0);
  const day = /(\d{4})(\d{2})(\d{2})/.exec(g.room); // phòng không còn ván nào khác → lấy ngày trong tên phòng, 12:00 giờ VN
  g.t0 = near ? near.t0 + (g.no - near.no) * 120000 : day ? Date.UTC(+day[1], +day[2] - 1, +day[3], 5) : g.t0; g.t1 = g.t0 + dur; g.badTime = true;
}
games.sort((a, b) => a.t0 - b.t0);
mkdirSync('out', { recursive: true });
const jl = (a) => gzipSync(a.map((x) => JSON.stringify(x)).join('\n') + '\n');
writeFileSync('out/games.jsonl.gz', jl(games));
writeFileSync('out/decisions.jsonl.gz', jl(decisions));
const cnt = (f) => decisions.filter(f).length;
const report = {
  source: file, games: games.length, rejected: bad, decisions: decisions.length,
  real: cnt((d) => !d.forced && d.why === 'manual'),
  forced: cnt((d) => d.forced), timeout: cnt((d) => d.why !== 'manual'),
  byPlayer: Object.fromEntries(['Tùng', 'Việt', 'VA', 'Duy'].map((p) => [p, {
    games: games.filter((g) => g.active[g.names.indexOf(p)]).length,
    decisions: cnt((d) => d.p === p && !d.forced && d.why === 'manual'),
  }])),
  bySize: Object.fromEntries([2, 3, 4].map((n) => [n, games.filter((g) => g.active.filter(Boolean).length === n).length])),
  // ván có máy đánh hộ: theo người thật ngồi ghế đó
  assisted: Object.fromEntries(['Tùng', 'Việt', 'VA', 'Duy'].map((p) => [p, games.filter((g) => g.assist && g.assist.some((s) => g.names0[s] === p)).length])),
};
writeFileSync('out/ingest-report.json', JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
