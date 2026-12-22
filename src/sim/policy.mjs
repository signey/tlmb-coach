// Chính sách "bắt chước": mô hình lựa chọn của giai đoạn 2 (src/features.py + src/model.py) viết lại bằng JS
// để chạy nhanh trong mô phỏng. Đặc trưng phải giống hệt bản Python (test/check-policy.mjs kiểm tra).
const R = (c) => c >> 2, S = (c) => c & 3, RED = (c) => (c & 3) >= 2, TWO = (c) => c >> 2 === 12, ACE = (c) => c >> 2 === 11;

export const FEATS = ['single', 'pair', 'triple', 'straight', 'quad',
  'n_cards', 'top_rank', 'use_2', 'use_A', 'lowest_of_type', 'broke', 'junk_played', 'junk_after', 'win_now',
  'lead_single', 'lead_ncards', 'lead_top', 'lead_junk_single', 'danger_top', 'danger_single', 'chop',
  'pass', 'pass_need2', 'pass_needbreak', 'pass_table2', 'pass_danger', 'pass_owner_low', 'pass_late', 'pass_np3',
  'eq_hi', 'eq_hi_boss'];
const FI = Object.fromEntries(FEATS.map((f, i) => [f, i]));
export const NF = FEATS.length;

// Tập lá nằm trong ít nhất một bộ nhiều lá (đôi cùng màu / đôi 2, sám, tứ quý, sảnh đồng chất ≥ 3).
// Trả về đối tượng có .has(lá). Viết bằng mảng cờ, không Set/Map/sort (hàm này chạy rất nhiều trong mô phỏng).
class CardFlags { constructor() { this.a = new Uint8Array(52); } has(c) { return this.a[c] === 1; } }
export function comboCards(hand) {
  const out = new CardFlags(), a = out.a;
  const cnt = new Int8Array(13), red = new Int8Array(13), sm = new Int32Array(4);
  for (let i = 0; i < hand.length; i++) { const c = hand[i], r = c >> 2, s = c & 3; cnt[r]++; if (s >= 2) red[r]++; if (r < 12) sm[s] |= 1 << r; }
  for (let i = 0; i < hand.length; i++) {
    const c = hand[i], r = c >> 2, n = cnt[r];
    if (n >= 3 || (n === 2 && (r === 12 || red[r] !== 1))) a[c] = 1; // sám/tứ quý; đôi cùng màu hoặc đôi 2
  }
  for (let s = 0; s < 4; s++) {
    const m = sm[s]; if (!m) continue;
    let st = -1;
    for (let r = 0; r <= 12; r++) {
      const on = r < 12 && (m >> r) & 1;
      if (on) { if (st < 0) st = r; } else if (st >= 0) { if (r - st >= 3) for (let q = st; q < r; q++) a[q * 4 + s] = 1; st = -1; }
    }
  }
  return out;
}
const ctype = (cards) => {
  const n = cards.length;
  if (n === 1) return 'single';
  if (new Set(cards.map(R)).size === 1) return n === 2 ? 'pair' : n === 3 ? 'triple' : 'quad';
  return n === 8 ? 'quad' : 'straight';
};
const maxOf = (a) => { let m = -1; for (const x of a) if (x > m) m = x; return m; };

// st: { hand, legal: [[lá]], canPass, lead, table: [lá]|null, tableBy: chỉ số người đánh bàn (trong oppN) , oppN: [số lá đối thủ theo thứ tự], ownerN, np }
// Trả về mảng vector đặc trưng (lựa chọn bỏ lượt ở cuối nếu có).
export function features(st) {
  const { hand, legal, lead } = st;
  const hs = new Set(hand), inc0 = comboCards(hand);
  const junk0 = new Set(hand.filter((c) => !inc0.has(c) && !TWO(c)));
  const oppMinAll = st.oppN.length ? Math.min(...st.oppN) : 13;
  const danger = oppMinAll <= 2 ? 1 : 0;
  const byType = new Map();
  legal.forEach((c, i) => {
    const k = ctype(c) + c.length, top = maxOf(c);
    const cur = byType.get(k);
    if (!cur || top < cur[0] || (top === cur[0] && i < cur[1])) byType.set(k, [top, i]);
  });
  const lowest = new Set([...byType.values()].map((x) => x[1]));
  // hai lá đơn lẻ cùng chất "liền nhau" (mọi lá ở giữa đã ra hoặc trên tay mình): lá TO hơn được đánh dấu.
  // st.seen: lá đã ra (mảng, Set hoặc Uint8Array). Không có thì coi như không biết (đặc trưng = 0).
  const eqHi = new Map();
  if (st.seen) {
    const sn = st.seen instanceof Uint8Array ? (c) => st.seen[c] === 1 || hs.has(c) : (() => { const S0 = st.seen instanceof Set ? st.seen : new Set(st.seen); return (c) => S0.has(c) || hs.has(c); })();
    const free1 = []; for (const c of legal) if (c.length === 1 && !TWO(c[0]) && !inc0.has(c[0])) free1.push(c[0]);
    for (const xx of free1) for (const yy of free1) {
      if (yy >= xx || S(yy) !== S(xx) || eqHi.has(xx)) continue;
      let ok = true; for (let r = R(yy) + 1; r < R(xx); r++) if (!sn(r * 4 + S(xx))) { ok = false; break; }
      if (!ok) continue;
      let boss = true; for (let r = R(xx) + 1; r < 12; r++) if (!sn(r * 4 + S(xx))) { boss = false; break; }
      eqHi.set(xx, boss ? 'eq_hi_boss' : 'eq_hi');
    }
  }
  const rows = [];
  legal.forEach((c, i) => {
    const x = new Float64Array(NF), t = ctype(c), top = maxOf(c);
    x[FI[t]] = 1;
    const cs = new Set(c), rest = hand.filter((z) => !cs.has(z)), inc1 = comboCards(rest);
    x[FI.n_cards] = c.length / 4;
    x[FI.top_rank] = R(top) / 12;
    x[FI.use_2] = c.filter(TWO).length;
    x[FI.use_A] = c.filter(ACE).length;
    x[FI.lowest_of_type] = lowest.has(i) ? 1 : 0;
    let broke = 0; for (const z of rest) if (inc0.has(z) && !inc1.has(z)) broke++;
    x[FI.broke] = broke / 3;
    let jp = 0; for (const z of c) if (junk0.has(z)) jp++;
    x[FI.junk_played] = jp;
    let ja = 0; for (const z of rest) if (!inc1.has(z) && !TWO(z)) ja++;
    x[FI.junk_after] = ja / 5;
    x[FI.win_now] = rest.length ? 0 : 1;
    if (lead) {
      x[FI.lead_single] = t === 'single' ? 1 : 0;
      x[FI.lead_ncards] = c.length / 4;
      x[FI.lead_top] = R(top) / 12;
      x[FI.lead_junk_single] = t === 'single' && junk0.has(c[0]) ? 1 : 0;
    }
    x[FI.danger_top] = (danger * R(top)) / 12;
    x[FI.danger_single] = danger * (t === 'single' ? 1 : 0);
    if (st.table && TWO(maxOf(st.table)) && t === 'quad') x[FI.chop] = 1;
    if (c.length === 1 && eqHi.has(c[0])) x[FI[eqHi.get(c[0])]] = 1;
    rows.push(x);
  });
  if (st.canPass && !lead) {
    const x = new Float64Array(NF);
    x[FI.pass] = 1;
    if (legal.length) {
      const no2 = legal.filter((c) => !c.some(TWO));
      x[FI.pass_need2] = no2.length ? 0 : 1;
      const nobreak = no2.filter((c) => !c.some((z) => inc0.has(z)) || ctype(c) !== 'single');
      x[FI.pass_needbreak] = no2.length && !nobreak.length ? 1 : 0;
    }
    x[FI.pass_table2] = st.table && TWO(maxOf(st.table)) ? 1 : 0;
    x[FI.pass_danger] = danger;
    x[FI.pass_owner_low] = st.ownerN != null && st.ownerN <= 3 ? 1 : 0;
    x[FI.pass_late] = hand.length <= 5 ? 1 : 0;
    x[FI.pass_np3] = st.np >= 3 ? 1 : 0;
    rows.push(x);
  }
  return rows;
}

export function probs(rows, w) {
  const s = rows.map((x) => { let v = 0; for (let k = 0; k < NF; k++) v += x[k] * w[k]; return v; });
  const m = Math.max(...s), e = s.map((v) => Math.exp(v - m)), z = e.reduce((a, b) => a + b, 0);
  return e.map((v) => v / z);
}

export function sample(p, rnd) {
  let u = rnd(), i = 0;
  for (; i < p.length - 1; i++) { u -= p[i]; if (u <= 0) return i; }
  return i;
}
