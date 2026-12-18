// Mã hoá rồi giải mã lại phải ra đúng dữ liệu; sai khoá phải bị từ chối.
import { seal, open } from '../src/crypto.mjs';
const obj = { a: 1, b: 'Tiến Lên ♥', c: [1, 2, 3] };
const box = await seal(obj, 'khoa-thu');
const back = await open(box, 'khoa-thu');
if (JSON.stringify(back) !== JSON.stringify(obj)) throw new Error('giải mã sai');
let refused = false; try { await open(box, 'sai'); } catch { refused = true; }
if (!refused) throw new Error('sai khoá mà vẫn mở được');
console.log('Mã hoá: ok');
