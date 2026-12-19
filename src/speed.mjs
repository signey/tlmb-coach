// Bảng tốc độ bỏ lượt: P(nhanh <1,5 giây / vừa 1,5–3 giây / lâu >3 giây | người, giai đoạn, loại bài trên tay lúc bỏ).
// Loại bài: 0 không chặn được · 1 chỉ chặn được bằng 2 · 2 phải phá bộ mới chặn · 3 có lá/bộ rời chặn được.
// Dùng trong đoán bài ẩn (src/grade-core.mjs): người khác thấy được ai bỏ lượt nhanh hay chậm.
// node src/speed.mjs [ra=out/speed.json] [file danh sách ván bỏ ra (để kiểm tra trên ván chưa học)]
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { passClass, speedBucket, stageOf } from './grade-core.mjs';

const out = process.argv[2] || 'out/speed.json';
const skip = new Set(process.argv[3] ? JSON.parse(readFileSync(process.argv[3])) : []);
const D = gunzipSync(readFileSync('out/decisions.jsonl.gz')).toString().trim().split('\n').map((l) => JSON.parse(l));
const zero = () => [0, 1, 2].map(() => [0, 1, 2, 3].map(() => [0, 0, 0]));
const C = { '*': zero() };
let n = 0;
for (const d of D) {
  if (skip.has(d.g) || d.ch !== -1 || d.lead || !d.tbl || d.why !== 'manual' || d.think == null) continue;
  const st = stageOf(d.h.length), cl = passClass(d.h, d.legal), b = speedBucket(d.think);
  for (const k of [d.p, '*']) { (C[k] ||= zero())[st][cl][b]++; }
  n++;
}
// làm trơn: cả bàn co về đều (α=3), từng người co về cả bàn (α=30)
const norm = (c, prior, a) => { const N = c[0] + c[1] + c[2]; return c.map((x, i) => +((x + a * prior[i]) / (N + a)).toFixed(4)); };
const P = { '*': C['*'].map((s) => s.map((c) => norm(c, [1 / 3, 1 / 3, 1 / 3], 3))) };
for (const k of Object.keys(C)) if (k !== '*') P[k] = C[k].map((s, i) => s.map((c, j) => norm(c, P['*'][i][j], 30)));
writeFileSync(out, JSON.stringify({ buckets: [1500, 3000], n, p: P, counts: C }));
console.log(`${n} lần bỏ lượt → ${out}`);
for (const [k, s] of Object.entries(P)) console.log(k, ['đầu', 'giữa', 'cuối'].map((g, i) => g + ': ' + s[i].map((c) => c.map((x) => Math.round(x * 100)).join('/')).join(' ')).join(' | '));
