// Kiểm tra: phát lại mọi ván, tiền tính lại phải khớp đúng tiền đã ghi.
import { readFileSync } from 'node:fs';
import { engineFor, replay, allGames } from '../src/replay.mjs';

const file = process.argv[2] || new URL('../data/export-20261218.json', import.meta.url);
const ex = JSON.parse(readFileSync(file, 'utf8'));
let n = 0, ok = 0, instant = 0, moves = 0;
const bad = [], byV = {};
for (const { room, rec } of allGames(ex)) {
  n++;
  const { E, version } = await engineFor(rec.v);
  let r;
  try { r = replay(E, rec); } catch (e) { r = { ok: false, err: 'lỗi: ' + e.message }; }
  const want = rec.result && rec.result.delta;
  const same = r.ok && want && r.delta && r.delta.every((x, i) => x === want[i]);
  const b = (byV[rec.v] ||= { n: 0, ok: 0, engine: version });
  b.n++;
  if (same) { ok++; b.ok++; if (r.instant) instant++; moves += r.moves; }
  else bad.push({ room, no: rec.no, v: rec.v, err: r.err || `tiền lệch: tính lại ${JSON.stringify(r.delta)} / ghi ${JSON.stringify(want)}` });
}
console.log(`Ván: ${n} · khớp: ${ok} (tới trắng ${instant}) · nước đi: ${moves}`);
console.table(byV);
for (const x of bad.slice(0, 40)) console.log(x.room, '#' + x.no, x.v, '→', x.err);
if (bad.length) { console.log('Lệch:', bad.length); process.exitCode = 1; }
