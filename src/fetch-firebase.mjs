// Kéo toàn bộ biên bản ván từ Firebase (dùng trong GitHub Actions).
// Đăng nhập ẩn danh rồi đăng ký bằng mã truy cập trang thống kê (giống stats.html), sau đó đọc nhánh games.
// Biến môi trường: STATS_KEY (bắt buộc). Kết quả: data/export-firebase.json cùng dạng với file xuất từ trang thống kê.
import { writeFileSync, mkdirSync } from 'node:fs';

const CFG = {
  apiKey: 'AIzaSyAbgG5Qkys3hscaAQBaE-x8I8tNYD1_t-Y', // khoá web công khai của project tlmb-a1a4a (không phải bí mật)
  databaseURL: 'https://tlmb-a1a4a-default-rtdb.asia-southeast1.firebasedatabase.app',
};
const KEY = process.env.STATS_KEY;
if (!KEY) { console.error('Thiếu STATS_KEY'); process.exit(1); }

async function j(url, opt) {
  const r = await fetch(url, opt);
  const t = await r.text();
  if (!r.ok) throw new Error(`${r.status} ${url.split('?')[0]}: ${t.slice(0, 200)}`);
  return t ? JSON.parse(t) : null;
}

const sign = await j(`https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${CFG.apiKey}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ returnSecureToken: true }),
});
const auth = `auth=${encodeURIComponent(sign.idToken)}`;
await j(`${CFG.databaseURL}/statsUsers/${sign.localId}.json?${auth}`, { method: 'PUT', body: JSON.stringify(KEY) });
const rooms = Object.keys((await j(`${CFG.databaseURL}/games.json?shallow=true&${auth}`)) || {}).sort();
const out = { rooms: [] };
let n = 0, bad = 0;
for (const room of rooms) {
  const val = (await j(`${CFG.databaseURL}/games/${encodeURIComponent(room)}.json?${auth}`)) || {};
  const games = [];
  for (const x of Object.values(val)) {
    try { games.push(JSON.parse(x.d)); } catch { bad++; }
  }
  games.sort((a, b) => a.no - b.no);
  if (games.length) out.rooms.push({ room, games });
  n += games.length;
}
mkdirSync('data', { recursive: true });
writeFileSync('data/export-firebase.json', JSON.stringify(out));
console.log(`Phòng: ${out.rooms.length} · ván: ${n} · lỗi đọc: ${bad}`);
