// Kiểm tra tính nhất quán của bảng quyết định.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const read = (f) => gunzipSync(readFileSync(f)).toString().trim().split('\n').map((l) => JSON.parse(l));
const games = new Map(read('out/games.jsonl.gz').map((g) => [g.id, g]));
const D = read('out/decisions.jsonl.gz');
const fail = [];
const err = (d, msg) => fail.push(`${d.g} #${d.k}: ${msg}`);
for (const d of D) {
  const g = games.get(d.g);
  if (!g) { err(d, 'không thấy ván'); continue; }
  // 1. nước đã đánh phải nằm trong danh sách hợp lệ; bỏ lượt chỉ khi được phép
  if (d.ch === -1 && !d.canPass && d.why !== 'offline') err(d, 'bỏ lượt khi không được phép'); // offline hết giờ được nhường cả lúc mở vòng
  if (d.ch >= d.legal.length) err(d, 'chỉ số nước ngoài danh sách');
  // 2. bài trên tay + bài ẩn đối thủ + bài đã ra = toàn bộ bài chia cho các ghế đang chơi
  const all = [...d.h, ...Object.values(d.hidden).flat(), ...d.pub].sort((a, b) => a - b);
  const dealt = g.hands0.flat().sort((a, b) => a - b);
  if (all.join() !== dealt.join()) err(d, `bài không khớp (${all.length} / ${dealt.length})`);
  // 3. số lá đối thủ khớp bài ẩn
  for (const o of d.opp) if (d.hidden[o.s].length !== o.n) err(d, 'số lá đối thủ lệch');
  // 4. người ra quyết định đúng là người đang chơi
  if (!g.active[d.s]) err(d, 'ghế không chơi');
}
// 5. quyết định đầu ván: đủ 13 lá
for (const d of D.filter((x) => x.k === 0)) if (d.h.length !== 13) err(d, 'nước đầu không đủ 13 lá');
console.log(`${D.length} quyết định · ${games.size} ván · lỗi: ${fail.length}`);
fail.slice(0, 20).forEach((x) => console.log(' ', x));
if (fail.length) process.exitCode = 1;
