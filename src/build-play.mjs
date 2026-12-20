// Chép các module bot (đã kiểm chứng) sang docs/play/ để trang đánh thử chạy thẳng trong trình duyệt.
// Giữ nguyên cấu trúc thư mục để các đường import tương đối vẫn đúng. Chỉ là mã, không có dữ liệu ván.
import { mkdirSync, copyFileSync } from 'node:fs';
import { dirname } from 'node:path';

const FILES = [
  'engines/20261216a/engine.mjs',
  'src/sim/solver.mjs', 'src/sim/rollout.mjs', 'src/sim/policy.mjs',
  'src/bot/planner.mjs', 'src/bot/analyze.mjs', 'src/bot/strong.mjs',
  'src/grade-core.mjs',
];
for (const f of FILES) {
  const to = 'docs/play/' + f;
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(f, to);
}
console.log(`đã chép ${FILES.length} module sang docs/play/`);
