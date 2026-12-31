// Điểm bài và 5 nhóm bài (rất xấu → rất đẹp): chấm nhanh một tay 13 lá, chỉ nhìn bài của mình.
//
// Điểm = 3 × lá 2 + 1,5 × lá A + 1 × lá K + 2 nếu có tứ quý − 0,5 × lá rác + 0,5 × số chất được phủ
//   - lá rác: lá 3 → 10 đứng lẻ, không nằm trong bộ nào (đôi cùng màu, sám, tứ quý, sảnh cùng chất ≥ 3 lá)
//   - chất được phủ: trong ♠♣♦♥, số chất có ít nhất một lá Q, K hoặc A (lá 2 không tính, vì 2 chặn mọi chất).
//     Luật Miền Bắc phải chặn cùng chất: lá to dồn vào một chất dễ nằm chết trên tay.
// Trọng số học từ kết quả thật của bàn (12/2026, ~8.000 tay). Chỉ nhìn bài mình, điểm này xếp đúng tay thắng/thua
// khoảng 83% (ván 2 người) — ngang mô hình 11 đặc trưng; biết thêm bài đối thủ mới lên ~91% (xem "phần do bài").
//
// Nhóm: mỗi nhóm khoảng 1/5 số tay chia ra (ngũ phân vị). Tỉ lệ thắng thật (ván 2 người / 3 người):
//   Rất xấu  ≤ 1      ~16%   8% /  8%
//   Xấu      1,5 – 3  ~19%  23% / 14%
//   TB       3,5 – 5  ~24%  45% / 29%
//   Đẹp      5,5 – 7  ~20%  69% / 45%
//   Rất đẹp  ≥ 7,5    ~21%  89% / 70%

const RK = (c) => c >> 2, SU = (c) => c & 3, RED = (c) => SU(c) >= 2;

export function handParts(h) {
  const byR = Array.from({ length: 13 }, () => []);
  for (const c of h) byR[RK(c)].push(c);
  const used = new Set();
  let quad = 0;
  for (let r = 0; r < 12; r++) {
    const g = byR[r];
    if (g.length === 4) { quad++; g.forEach((c) => used.add(c)); }
    else if (g.length === 3) g.forEach((c) => used.add(c));
    else if (g.length === 2 && RED(g[0]) === RED(g[1])) g.forEach((c) => used.add(c));
  }
  for (let s = 0; s < 4; s++) { // sảnh cùng chất, không có 2
    let run = [];
    const flush = () => { if (run.length >= 3) run.forEach((c) => used.add(c)); run = []; };
    for (let r = 0; r < 12; r++) { const c = r * 4 + s; if (h.includes(c)) run.push(c); else flush(); }
    flush();
  }
  const twos = byR[12].length, aces = byR[11].length, kings = byR[10].length;
  const junk = h.filter((c) => !used.has(c) && RK(c) <= 7).length;
  const cover = [0, 1, 2, 3].filter((s) => h.some((c) => SU(c) === s && RK(c) >= 9 && RK(c) !== 12)).length;
  return { twos, aces, kings, quad: quad > 0 ? 1 : 0, junk, cover };
}

export function handScore(h) {
  const p = handParts(h);
  return 3 * p.twos + 1.5 * p.aces + p.kings + 2 * p.quad - 0.5 * p.junk + 0.5 * p.cover;
}

export const GROUPS = [
  { key: 'rx', name: 'Rất xấu', max: 1 },
  { key: 'x', name: 'Xấu', max: 3 },
  { key: 'tb', name: 'Trung bình', max: 5 },
  { key: 'd', name: 'Đẹp', max: 7 },
  { key: 'rd', name: 'Rất đẹp', max: Infinity },
];

export function handGroup(score) {
  return GROUPS.find((g) => score <= g.max + 1e-9);
}
