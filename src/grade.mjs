// Chấm mọi ván (song song nhiều luồng), giữ kết quả cũ cho ván đã chấm cùng phiên bản → chỉ chấm ván mới.
// Cách chạy: node src/grade.mjs [số luồng]   → out/grades.jsonl.gz
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { gradeGame, GRADE_V, CFG } from './grade-core.mjs';

const rd = (f) => gunzipSync(readFileSync(f)).toString().trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));

if (isMainThread) {
  const nw = +process.argv[2] || availableParallelism();
  const M = JSON.parse(readFileSync('out/model.json'));
  const games = rd('out/games.jsonl.gz');
  // Dấu kết quả chấm: chỉ đổi khi đổi máy chấm (GRADE_V) hoặc số thế giới (K). Không gắn với lambda của mô hình:
  // lambda chọn lại mỗi lần học và hay nhảy qua lại, mỗi lần nhảy lại phải chấm lại toàn bộ (~2 giờ).
  // Trọng số vẫn thay đổi nhẹ mỗi ngày theo dữ liệu mới; muốn chấm lại tất cả thì tăng GRADE_V.
  const stamp = `${GRADE_V}:${CFG.K}`;
  const okStamp = (x) => x === stamp || (typeof x === 'string' && x.startsWith(stamp + ':')); // nhận cả dấu cũ có lambda
  const old = existsSync('out/grades.jsonl.gz') ? new Map(rd('out/grades.jsonl.gz').filter((g) => okStamp(g.stamp)).map((g) => [g.id, g])) : new Map();
  // ván có máy đánh hộ: kết quả chấm cũ (trước khi tách) ghi tên người thật cho ghế đó → chấm lại
  for (const g of games) { const o = old.get(g.id); if (o && g.assist && (!o.names || o.names.join() !== g.names.join())) old.delete(g.id); }
  const todo = games.filter((g) => !old.has(g.id));
  console.log(`Ván: ${games.length} · đã chấm: ${old.size} · cần chấm: ${todo.length} · luồng: ${nw}`);
  const D = rd('out/decisions.jsonl.gz');
  const by = new Map(); for (const d of D) (by.get(d.g) || by.set(d.g, []).get(d.g)).push(d);
  const queue = todo.map((g) => ({ g, d: by.get(g.id) || [] }));
  const done = [...old.values()];
  const t0 = Date.now();
  let left = queue.length;
  const save = () => writeFileSync('out/grades.jsonl.gz', gzipSync(done.map((x) => JSON.stringify(x)).join('\n') + '\n'));
  if (!left) { save(); process.exit(0); }
  for (let w = 0; w < Math.min(nw, queue.length); w++) {
    const wk = new Worker(new URL(import.meta.url), { workerData: { weights: M.weights } });
    const feed = () => { const job = queue.shift(); if (job) wk.postMessage(job); else wk.terminate(); };
    wk.on('message', (r) => {
      r.stamp = stamp; r.names = r.names || null; done.push(r); left--;
      if (left % 50 === 0) { save(); console.log(`còn ${left} ván · ${((Date.now() - t0) / 60000).toFixed(1)} phút`); }
      if (!left) { save(); console.log(`Xong sau ${((Date.now() - t0) / 60000).toFixed(1)} phút`); }
      feed();
    });
    wk.on('error', (e) => { console.error(e); process.exitCode = 1; });
    feed();
  }
} else {
  const { weights } = workerData;
  parentPort.on('message', ({ g, d }) => {
    const Wby = Object.fromEntries(g.names.map((n, s) => [s, weights.personal[n] || weights.shared]));
    parentPort.postMessage({ ...gradeGame(g, d, Wby, weights.shared), names: g.names });
  });
}
