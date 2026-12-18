// Rà các nước máy chấm khuyên (nước "tốt nhất") trên toàn bộ dữ liệu, tìm lỗi cơ bản:
//  - khuyên nước làm mình chỉ còn toàn 2 (kẹt) trong khi có nước khác
//  - người đi ngay sau còn 1 lá mà khuyên mở lá đơn dễ bị chặn, trong khi có bộ nhiều lá để mở
//  - chủ bàn còn 1 lá, không còn ai khác chặn giúp, chặn được mà khuyên bỏ lượt
// Cách chạy: node src/audit.mjs [file chấm] → in ra và ghi out/audit.json
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { beatProbOneCard } from './bot/analyze.mjs';

const rd = (f) => gunzipSync(readFileSync(f)).toString().trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
const file = process.argv[2] || 'out/grades.jsonl.gz';
const G = rd(file), D = rd('out/decisions.jsonl.gz');
const dec = new Map(D.map((d) => [d.g + '#' + d.k, d]));
const TWO = (c) => c >> 2 === 12;
const cards = (m) => (m === 'pass' ? null : m.split('.').map(Number));
const res = { file, moves: 0, ket: 0, ketCases: 0, vs1: 0, vs1Cases: 0, ownerPass: 0, ownerCases: 0, best2: 0, has2: 0, examples: [] };
for (const g of G) for (const m of g.moves) {
  const d = dec.get(g.id + '#' + m.k); if (!d) continue;
  res.moves++;
  const best = cards(m.cands[m.best].m), opts = m.cands.map((c) => cards(c.m));
  const leavesKet = (c) => { if (!c) return false; const u = new Set(c); const r = d.h.filter((x) => !u.has(x)); return r.length > 0 && r.every(TWO); };
  if (opts.some(leavesKet) && opts.some((c) => !leavesKet(c))) { res.ketCases++; if (leavesKet(best)) { res.ket++; res.examples.push({ kind: 'kẹt 2', id: g.id, k: m.k }); } }
  if (d.lead && d.opp[0].n === 1 && opts.some((c) => c && c.length >= 2)) {
    const known = new Set([...d.h, ...d.pub]); const unseen = []; for (let c = 0; c < 52; c++) if (!known.has(c)) unseen.push(c);
    res.vs1Cases++;
    if (best && best.length === 1 && beatProbOneCard(best, unseen) > 0.05) { res.vs1++; res.examples.push({ kind: 'mở lá đơn khi đối thủ còn 1 lá', id: g.id, k: m.k }); }
  }
  const owner = d.tbl ? d.opp.find((o) => o.s === d.tbl.by) : null;
  if (owner && owner.n === 1 && opts.some((c) => c) && d.opp.every((o) => o.s === owner.s || o.out)) { res.ownerCases++; if (!best) { res.ownerPass++; res.examples.push({ kind: 'bỏ lượt khi chủ bàn còn 1 lá', id: g.id, k: m.k }); } }
  if (opts.some((c) => c && c.length === 1 && TWO(c[0]))) { res.has2++; if (best && best.length === 1 && TWO(best[0])) res.best2++; }
}
res.examples = res.examples.slice(0, 30);
writeFileSync('out/audit.json', JSON.stringify(res, null, 1));
console.log(`${file}: ${res.moves} nước · khuyên tự kẹt 2: ${res.ket}/${res.ketCases} · mở lá đơn dễ bị chặn khi đối thủ còn 1 lá: ${res.vs1}/${res.vs1Cases} · bỏ lượt khi chủ bàn còn 1 lá: ${res.ownerPass}/${res.ownerCases} · khuyên đánh 2 lẻ: ${res.best2}/${res.has2} (${(res.best2 / res.has2 * 100).toFixed(0)}%)`);
