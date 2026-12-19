// Đọc bài qua hành vi: mỗi hành động người ta làm trên bàn (bỏ lượt, nghĩ lâu hay nhanh, đè 2, nhảy cóc, mở vòng bằng gì…)
// để lộ ra điều gì về bài trên tay họ?
//
// Cách đo cho từng hành động của người chơi A:
//   - Người quan sát O = người đi ngay sau A (thấy đúng những gì O thấy: bài trên tay O + mọi lá đã ra, kể cả nước vừa rồi của A).
//   - "Thực tế": bài của A ngay sau hành động (lấy từ biên bản ván, A không biết mình bị lộ).
//   - "Chỉ đếm bài": O chỉ đếm bài, coi bài A là ngẫu nhiên trong những lá O chưa thấy (rút 160 bộ).
//   - Chênh lệch = thông tin mà hành động để lộ, vượt trên việc đếm bài. |z| lớn = thật, không phải may rủi.
// Kết quả: out/tells.json (gộp theo hành động × bối cảnh × người).
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { legalMoves } from './sim/solver.mjs';
import { decompose } from './bot/analyze.mjs';
import { rng } from './sim/rollout.mjs';
import { RuleEngine as RE } from '../engines/20261216a/engine.mjs';

const R = (c) => c >> 2, S = (c) => c & 3, TWO = (c) => R(c) === 12, RED = (c) => S(c) >= 2;
const NS = +(process.env.TELL_SAMPLES || 160);
const rd = (f) => gunzipSync(readFileSync(f)).toString().trim().split('\n').map((l) => JSON.parse(l));
const D = rd('out/decisions.jsonl.gz');
const by = new Map(); for (const d of D) (by.get(d.g) || by.set(d.g, []).get(d.g)).push(d);
for (const ds of by.values()) ds.sort((a, b) => a.k - b.k);

const stage = (n) => (n >= 9 ? 'đầu' : n >= 6 ? 'giữa' : 'cuối');
const thinkB = (t) => (t == null ? null : t < 1500 ? 'nhanh' : t < 3000 ? 'vừa' : 'lâu');
const comboSet = (hand) => { const s = new Set(); for (const p of decompose(hand)) if (p.length > 1) for (const c of p) s.add(c); return s; };
const turns = (hand) => decompose(hand).length;

// ---- các thuộc tính của bài A (tính trên một tay bài: thật hoặc rút ngẫu nhiên) ----
// mỗi hàm nhận (rest = bài A sau hành động, ctx) → số (0/1 hoặc giá trị)
const PROPS = {
  two: (rest) => (rest.some(TWO) ? 1 : 0), // còn giữ 2
  beat: (rest, x) => (legalMoves(rest, x.tblC).length > 0 ? 1 : 0), // có bài chặn được bộ trên bàn (lúc bỏ lượt)
  beatNo2: (rest, x) => (legalMoves(rest, x.tblC).some((m) => !m.cards.some(TWO)) ? 1 : 0), // chặn được mà không cần 2
  below: (rest, x) => (x.below != null && rest.includes(x.below) ? 1 : 0), // giữ lá "liền dưới" lá vừa đánh
  higher: (rest, x) => (rest.some((c) => S(c) === x.suit && !TWO(c) && R(c) > x.rank) ? 1 : 0), // còn lá cùng chất to hơn
  between: (rest, x) => (rest.some((c) => S(c) === x.suit && !TWO(c) && R(c) > x.tRank && R(c) < x.rank) ? 1 : 0), // có lá rẻ hơn mà vẫn chặn được
  turns: (rest) => turns(rest), // số lượt tối thiểu để về
  close: (rest) => (turns(rest) <= 2 ? 1 : 0), // còn ≤ 2 lượt là về
  pair: (rest) => (decompose(rest).some((p) => p.length === 2) ? 1 : 0),
  straight: (rest) => (decompose(rest).some((p) => p.length >= 3 && R(p[0]) !== R(p[1])) ? 1 : 0),
  // lá lẻ (không nằm trong bộ, không phải 2) nhỏ hơn lá vừa mở
  lowerJunk: (rest, x) => { const cs = comboSet(rest); return rest.some((c) => !cs.has(c) && !TWO(c) && R(c) < x.rank) ? 1 : 0; },
  // cuối ván: lá cuối / 2 lá cuối / 3 lá cuối
  oBeat: (rest, x) => (x.oh.some((c) => TWO(c) || (S(c) === S(rest[0]) && R(c) > R(rest[0]))) && !TWO(rest[0]) ? 1 : 0), // người quan sát chặn được lá cuối
  lastHigh: (rest) => (!TWO(rest[0]) && R(rest[0]) >= 9 ? 1 : 0),
  lastLow: (rest) => (R(rest[0]) <= 5 ? 1 : 0),
  lastTwo: (rest) => (rest.some(TWO) ? 1 : 0),
  isPair: (rest) => (rest.length === 2 && R(rest[0]) === R(rest[1]) && (RED(rest[0]) === RED(rest[1]) || TWO(rest[0])) ? 1 : 0),
  oneCombo: (rest) => (decompose(rest).length === 1 ? 1 : 0),
};

// ---- gom số liệu ----
const acc = new Map();
function add(ev, ctx, p, prop, truth, prior) {
  for (const who of [p, 'Tất cả']) {
    const key = `${ev}|${ctx}|${who}|${prop}`;
    let a = acc.get(key);
    if (!a) acc.set(key, (a = { ev, ctx, who, prop, n: 0, t: 0, q: 0, dd: 0 }));
    a.n++; a.t += truth; a.q += prior; a.dd += (truth - prior) ** 2;
  }
}

function sampleHands(pool, n, rnd, ns = NS) {
  const out = [];
  const a = pool.slice();
  for (let s = 0; s < ns; s++) {
    for (let i = 0; i < n; i++) { const j = i + Math.floor(rnd() * (a.length - i)); const t = a[i]; a[i] = a[j]; a[j] = t; }
    out.push(a.slice(0, n).sort((x, y) => x - y));
  }
  return out;
}

let nev = 0; const t0 = Date.now();
for (const [gid, ds] of by) {
  for (let i = 0; i < ds.length - 1; i++) {
    const d = ds[i];
    if (!['manual', 'auto'].includes(d.why)) continue;
    const o = ds.slice(i + 1).find((x) => x.s !== d.s && x.k === d.k + 1) || null;
    if (!o) continue;
    const played = d.ch >= 0 ? d.legal[d.ch] : [];
    const rest = d.h.filter((c) => !played.includes(c));
    if (!rest.length) continue;
    const seenO = new Set([...o.h, ...o.pub, ...played]);
    // mọi lá O chưa thấy (gồm bài A và bài những người còn lại)
    const poolO = []; for (let c = 0; c < 52; c++) if (!seenO.has(c)) poolO.push(c);
    const rnd = rng((gid.length * 131 + d.k * 7919) >>> 0);
    let SH = null;
    const samples = () => (SH ||= sampleHands(poolO, rest.length, rnd));
    const st = stage(d.h.length), tb = thinkB(d.think);
    const evs = []; // [tên hành động, bối cảnh, [thuộc tính], ctx]

    if (d.ch === -1 && !d.lead && d.tbl) {
      // ---------- bỏ lượt ----------
      const tblC = RE.classify(d.tbl.c);
      const ty = d.tbl.c.length === 1 ? (TWO(d.tbl.c[0]) ? 'lá 2' : 'lá đơn') : RE.classify(d.tbl.c).type === 'pair' ? (TWO(d.tbl.c[0]) ? 'đôi 2' : 'đôi') : 'bộ khác';
      const x = { tblC };
      const props = ['beat', 'beatNo2', 'two'];
      evs.push(['bỏ lượt', `giai đoạn ${st}`, props, x]);
      evs.push(['bỏ lượt', `bàn: ${ty}`, props, x]);
      if (tb) evs.push(['bỏ lượt', `nghĩ ${tb}`, props, x]);
      if (tb) evs.push(['bỏ lượt', `nghĩ ${tb} · ${st}`, props, x]);
      const owner = d.opp.find((q) => q.s === d.tbl.by);
      if (owner && owner.n <= 3) evs.push(['bỏ lượt', 'chủ bàn còn ≤3 lá', props, x]);
    } else if (d.ch >= 0 && d.why === 'manual' && !d.forced) {
      const ty = RE.classify(played).type;
      if (!d.lead && d.tbl && d.tbl.c.length === 1 && played.length === 1) {
        const T = d.tbl.c[0], X = played[0];
        if (TWO(X) && !TWO(T)) {
          // ---------- đè 2 lên lá đơn ----------
          const x = { suit: S(T), rank: 12, tRank: R(T) };
          const tR = R(T) >= 9 ? 'lá to (Q–A)' : 'lá nhỏ (≤J)';
          evs.push(['đè 2 lên lá đơn', `${tR} · ${st}`, ['two', 'between', 'turns', 'close'], x]);
          evs.push(['đè 2 lên lá đơn', `${tR}`, ['two', 'between', 'turns', 'close'], x]);
        } else if (!TWO(X)) {
          // ---------- chặn lá đơn bằng lá thường: chặn sát hay nhảy cóc? ----------
          const gap = []; for (let r = R(T) + 1; r < R(X); r++) { const c = r * 4 + S(X); if (!seenO.has(c)) gap.push(c); }
          const x = { suit: S(X), rank: R(X), tRank: R(T) };
          const kind = gap.length === 0 ? 'chặn sát (không có lá nào O chưa thấy ở giữa)' : gap.length <= 2 ? 'nhảy 1–2 lá' : 'nhảy ≥3 lá';
          evs.push(['chặn lá đơn', kind, ['between', 'higher'], x]);
          evs.push(['chặn lá đơn', `${kind} · ${st}`, ['between', 'higher'], x]);
        }
      }
      if (played.length === 1 && !TWO(played[0])) {
        // ---------- đánh lá to nhất còn lại của chất (ví dụ A♥ khi mọi lá to hơn trừ 2 đã ra): có giữ lá liền dưới không? ----------
        const X = played[0];
        let boss = true; for (let r = R(X) + 1; r < 12; r++) if (!seenO.has(r * 4 + S(X))) boss = false;
        let below = null; for (let r = R(X) - 1; r >= 0; r--) { const c = r * 4 + S(X); if (!seenO.has(c)) { below = c; break; } }
        if (boss && below != null && R(X) >= 7) {
          const x = { suit: S(X), rank: R(X), below };
          evs.push(['đánh lá to nhất chất (10–A)', d.lead ? 'mở vòng' : 'chặn', ['below'], x]);
        }
        if (!boss) {
          const x = { suit: S(X), rank: R(X), below };
          evs.push(['đánh lá đơn chưa phải to nhất chất', d.lead ? 'mở vòng' : 'chặn', ['higher', 'below'], x]);
        }
      }
      if (d.lead) {
        // ---------- mở vòng bằng gì ----------
        const what = played.length === 1 ? (TWO(played[0]) ? 'lá 2' : R(played[0]) >= 9 ? 'lá đơn to (Q–A)' : R(played[0]) >= 6 ? 'lá đơn vừa (9–J)' : 'lá đơn nhỏ (3–8)')
          : ty === 'pair' ? (TWO(played[0]) ? 'đôi 2' : 'đôi') : ty === 'triple' ? 'sám' : ty === 'quad' ? 'tứ quý' : 'sảnh';
        const props = ['turns', 'close', 'two', 'pair', 'straight'];
        evs.push(['mở vòng', `${what} · ${st}`, props, {}]);
        evs.push(['mở vòng', what, props, {}]);
        if (tb) evs.push(['mở vòng', `nghĩ ${tb} · ${st}`, props, {}]);
        if (played.length === 1 && !TWO(played[0])) {
          const rk = R(played[0]) >= 9 ? 'Q–A' : R(played[0]) >= 6 ? '9–J' : '3–8';
          evs.push(['mở vòng lá đơn', `lá ${rk} · ${st}`, ['lowerJunk'], { rank: R(played[0]) }]);
          evs.push(['mở vòng lá đơn', `lá ${rk}`, ['lowerJunk'], { rank: R(played[0]) }]);
        }
      } else if (d.tbl) {
        // ---------- chặn (mọi loại) theo thời gian nghĩ ----------
        if (tb) evs.push(['chặn', `nghĩ ${tb} · ${st}`, ['turns', 'close', 'two'], {}]);
      }
    }
    // ---------- vừa xuống còn 1–3 lá: còn lại gì? ----------
    if (d.ch >= 0 && rest.length <= 3) {
      const how = d.lead ? 'sau khi mở vòng' : 'sau khi chặn';
      const x = { oh: o.h };
      if (rest.length === 1) { evs.push(['còn 1 lá', how, ['oBeat', 'lastHigh', 'lastLow', 'lastTwo'], x]); evs.push(['còn 1 lá', 'mọi lúc', ['oBeat', 'lastHigh', 'lastLow', 'lastTwo'], x]); }
      if (rest.length === 2) { evs.push(['còn 2 lá', how, ['isPair', 'lastTwo'], x]); evs.push(['còn 2 lá', 'mọi lúc', ['isPair', 'lastTwo'], x]); }
      if (rest.length === 3) { evs.push(['còn 3 lá', 'mọi lúc', ['oneCombo', 'lastTwo'], x]); }
    }
    if (!evs.length) continue;
    nev++;
    const SS = samples();
    const cache = new Map();
    for (const [ev, ctx, props, x] of evs) {
      for (const pr of props) {
        const ck = pr + '|' + (x.below ?? '') + '|' + (x.tRank ?? '') + '|' + (x.rank ?? '');
        let prior = cache.get(ck);
        if (prior == null) { prior = 0; for (const h of SS) prior += PROPS[pr](h, x); prior /= SS.length; cache.set(ck, prior); }
        add(ev, ctx, d.p, pr, PROPS[pr](rest, x), prior);
      }
    }
  }
}

const PN = { two: 'còn giữ 2', beat: 'thực ra chặn được', beatNo2: 'chặn được mà không cần 2', below: 'giữ lá liền dưới', higher: 'còn lá cùng chất to hơn', between: 'có lá rẻ hơn vẫn chặn được', turns: 'số lượt còn lại để về', close: 'còn ≤2 lượt là về', pair: 'còn đôi', straight: 'còn sảnh', lowerJunk: 'còn lá lẻ nhỏ hơn', oBeat: 'người sau chặn được lá cuối', lastHigh: 'lá cuối là Q–A', lastLow: 'lá cuối là 3–8', lastTwo: 'còn giữ 2 (kẹt)', isPair: '2 lá cuối là một đôi', oneCombo: '3 lá cuối là một bộ (sám/sảnh)' };
const rows = [...acc.values()].map((a) => {
  const t = a.t / a.n, q = a.q / a.n;
  const sd = Math.sqrt(Math.max(1e-9, a.dd / a.n - (t - q) ** 2));
  const se = sd / Math.sqrt(a.n);
  return { ev: a.ev, ctx: a.ctx, who: a.who, prop: a.prop, pn: PN[a.prop], n: a.n, real: +t.toFixed(3), count: +q.toFixed(3), diff: +(t - q).toFixed(3), se: +se.toFixed(4), z: +((t - q) / se).toFixed(1) };
});

// ---- hai lá cùng chất "liền nhau" (mọi lá ở giữa đã ra hoặc nằm trên tay mình), cả hai đều đánh được: chọn lá nào? ----
const EQ = new Map();
for (const d of D) {
  if (d.forced || d.why !== 'manual' || d.ch < 0) continue;
  const c = d.legal[d.ch];
  if (c.length !== 1 || TWO(c[0])) continue;
  const x = c[0], h = new Set(d.h), seen = new Set([...d.pub, ...d.h]), cs = comboSet(d.h);
  if (cs.has(x)) continue;
  for (const l of d.legal) {
    if (l.length !== 1 || l[0] === x || TWO(l[0]) || cs.has(l[0]) || S(l[0]) !== S(x)) continue;
    const lo = Math.min(x, l[0]), hi = Math.max(x, l[0]);
    let eq = true; for (let r = R(lo) + 1; r < R(hi); r++) if (!seen.has(r * 4 + S(x))) eq = false;
    if (!eq) {
      for (const k of [d.p, 'Tất cả']) { const key = k + '|cách xa'; const a = EQ.get(key) || { who: k, ctx: 'cách xa', n: 0, hi: 0 }; a.n++; a.hi += x === hi ? 1 : 0; EQ.set(key, a); }
      continue;
    }
    let boss = true; for (let r = R(hi) + 1; r < 12; r++) if (!seen.has(r * 4 + S(x))) boss = false;
    const ctx = (d.lead ? 'mở vòng' : 'chặn') + (boss ? ' · hai lá to nhất chất' : ' · lá thường');
    for (const k of [d.p, 'Tất cả']) for (const cx of [ctx, 'mọi lúc']) {
      const key = k + '|' + cx; const a = EQ.get(key) || { who: k, ctx: cx, n: 0, hi: 0 }; a.n++; a.hi += x === hi ? 1 : 0; EQ.set(key, a);
    }
  }
}
const equiv = [...EQ.values()].map((a) => ({ ...a, rate: +(a.hi / a.n).toFixed(3) }));

// ---- thời gian nghĩ khi bỏ lượt: không có bài chặn vs có bài chặn ----
const med = (a) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const TH = {};
for (const d of D) {
  if (d.ch !== -1 || d.lead || !d.tbl || d.why !== 'manual' || d.think == null) continue;
  for (const k of [d.p, 'Tất cả']) { const t = (TH[k] ||= { none: [], hold: [] }); (d.legal.length ? t.hold : t.none).push(d.think); }
}
const think = Object.fromEntries(Object.entries(TH).map(([k, t]) => [k, { none: med(t.none), hold: med(t.hold), nNone: t.none.length, nHold: t.hold.length }]));

writeFileSync('out/tells.json', JSON.stringify({ samples: NS, events: nev, rows, equiv, think }));
console.log(`${nev} hành động · ${rows.length} dòng · ${((Date.now() - t0) / 1000).toFixed(0)} giây`);
