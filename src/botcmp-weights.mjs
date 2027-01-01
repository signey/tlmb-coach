// Lấy bộ thông số máy đánh hộ (shared + personal) từ docs/data/results.json ở một commit cũ (giải mã bằng COACH_KEY),
// để so bot các ngày. Chỉ ghi ra file trong out/ (không in nội dung). Bỏ qua nếu bộ đặc trưng khác bản hiện tại.
// Cách chạy: COACH_KEY=... node src/botcmp-weights.mjs <commit> <file ra>
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { open } from './crypto.mjs';
const [sha, out] = process.argv.slice(2);
const box = JSON.parse(execFileSync('git', ['show', `${sha}:docs/data/results.json`], { maxBuffer: 1 << 28 }).toString());
const res = await open(box, process.env.COACH_KEY);
const cur = JSON.parse(readFileSync('out/model.json')).weights.feats;
if (JSON.stringify(res.bots.feats) !== JSON.stringify(cur)) { console.log(`${sha}: bộ đặc trưng khác bản hiện tại → bỏ qua`); process.exit(3); }
writeFileSync(out, JSON.stringify({ shared: res.bots.shared, personal: res.bots.personal }));
console.log(`${sha}: đã lấy thông số (${Object.keys(res.bots.personal).length} mô hình riêng)`);
