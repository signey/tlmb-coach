// Mã hoá file kết quả bằng khoá trong link trang (#k=…): gzip → AES-GCM 256, khoá dẫn xuất bằng PBKDF2-SHA256.
// Trang (docs/index.html) giải mã đúng theo cách này. Ai không có khoá chỉ thấy dữ liệu vô nghĩa.
import { webcrypto as C } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';

export const ITER = 200000;
const b64 = (u) => Buffer.from(u).toString('base64');

async function keyOf(pass, salt) {
  const base = await C.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  return C.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITER }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function seal(obj, pass) {
  const salt = C.getRandomValues(new Uint8Array(16)), iv = C.getRandomValues(new Uint8Array(12));
  const ct = await C.subtle.encrypt({ name: 'AES-GCM', iv }, await keyOf(pass, salt), gzipSync(JSON.stringify(obj)));
  return { v: 1, iter: ITER, salt: b64(salt), iv: b64(iv), ct: b64(new Uint8Array(ct)) };
}

export async function open(box, pass) {
  const salt = Buffer.from(box.salt, 'base64'), iv = Buffer.from(box.iv, 'base64');
  const pt = await C.subtle.decrypt({ name: 'AES-GCM', iv }, await keyOf(pass, salt), Buffer.from(box.ct, 'base64'));
  return JSON.parse(gunzipSync(Buffer.from(pt)).toString());
}
