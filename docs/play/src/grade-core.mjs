// Chấm một ván: với mỗi quyết định thật, tính tiền kỳ vọng (cây = 10k) của từng lựa chọn.
//
// 1. Bài ẩn: rút M bộ bài cho đối thủ từ những lá người chơi chưa thấy, cân theo mức khớp với các lần đối thủ
//    đã bỏ lượt trong ván (theo mô hình thói quen riêng của đối thủ), rồi rút lại K bộ theo trọng số.
// 2. Mỗi bộ bài, mỗi lựa chọn: đánh nước đó rồi mô phỏng tới hết ván, mọi người đánh theo thói quen của chính họ
//    (cùng một dãy số ngẫu nhiên cho mọi lựa chọn để so cho công bằng). Cuối ván (ít bài) thì giải chính xác.
// 3. Nước tốt nhất = tiền kỳ vọng cao nhất. Mất = tốt nhất − nước đã chọn, kèm sai số để biết chắc hay chưa.
import { RuleEngine as RE } from '../engines/20261216a/engine.mjs';
import { applyN, legalMoves, makeStateN, evalMovesN, newCtx } from './sim/solver.mjs';
import { features, probs, comboCards } from './sim/policy.mjs';
import { playout, playout2, rng } from './sim/rollout.mjs';
import { plannerDecision } from './bot/planner.mjs';

export const GRADE_V = 'g5'; // g5: đoán bài ẩn rút 512 bộ (trước 128), dùng thêm TỐC ĐỘ bỏ lượt (làm mềm 0,5) và thói quen hai lá liền nhau (đặc trưng eq_hi, eq_hi_boss). Kiểm trên ván test: test/infer-eval.mjs. g4: đoán bài ẩn từ mọi lần bỏ lượt VÀ mọi nước đã đánh, làm mềm tau=0.5 (kiểm bằng độ khớp). g3: thêm lần bỏ lượt không có bài. g2: mọi người đánh tiếp bằng thói quen + quy tắc chiến thuật (không tự kẹt 2, đếm bài, đường về…)
// chạy được cả trong trình duyệt (trang đánh thử): không có process / node:fs thì bỏ qua
const ENV = globalThis.process?.env ?? {};
export const CFG = { M: +(ENV.GRADE_M ?? 512), K: 64, maxCands: 7, playLik: +(ENV.PLAY_LIK ?? 0), tau: +(ENV.TAU ?? 0.5), exactAt: { 2: 12, 3: 10, 4: 9 }, exactBudget: 250000,
  // tốc độ bỏ lượt: bảng P(nhanh/vừa/lâu | người, giai đoạn, loại bài trên tay) học từ biên bản (src/speed.mjs). SPEED=0 để tắt.
  speed: null, tauS: +(ENV.TAU_S ?? 0.5) };
if (globalThis.process?.versions?.node && (ENV.SPEED ?? '1') !== '0') {
  const { existsSync, readFileSync } = await import('node:fs');
  const f = ENV.SPEED_FILE || new URL('../out/speed.json', import.meta.url).pathname;
  if (existsSync(f)) CFG.speed = JSON.parse(readFileSync(f));
}
const TWO = (c) => c >> 2 === 12;
export const speedBucket = (t) => (t < 1500 ? 0 : t < 3000 ? 1 : 2);
export const stageOf = (n) => (n >= 9 ? 0 : n >= 6 ? 1 : 2);
// loại bài lúc bỏ lượt: 0 không chặn được · 1 chỉ chặn được bằng 2 · 2 phải phá bộ · 3 có lá/bộ rời chặn được
export function passClass(hand, legal) {
  if (!legal.length) return 0;
  const no2 = legal.filter((c) => !c.some(TWO));
  if (!no2.length) return 1;
  const inc = comboCards(hand);
  return no2.some((c) => c.length > 1 || !inc.has(c[0])) ? 3 : 2;
}
function speedP(T, name, stage, cls, b) {
  const t = (T.p[name] || T.p['*'])[stage][cls];
  return t[b];
}

const real = (d) => !d.forced && d.why === 'manual';
const key = (cards) => (cards ? [...cards].sort((a, b) => a - b).join('.') : 'pass');

function shuffleInPlace(a, rnd) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

// Xác suất người o bỏ lượt (theo mô hình của o) khi cầm `hand` trước bàn `table`, kèm các nước chặn được.
function passInfo(hand, e, W) {
  const tc = RE.classify(e.tbl.c);
  const legal = legalMoves(hand, tc).map((c) => c.cards);
  if (!legal.length) return { p: 1, legal };
  const st = { hand, legal, canPass: true, lead: false, table: e.tbl.c, oppN: e.opp.map((x) => x.n), ownerN: (e.opp.find((x) => x.s === e.tbl.by) || { n: 13 }).n, np: e.np, seen: e.pub };
  const p = probs(features(st), W);
  return { p: p[p.length - 1], legal };
}

// Xác suất (theo thói quen của o) người o chọn đúng nước `cards` khi cầm `hand` ở tình huống e.
function playProb(hand, e, cards, W) {
  const tc = e.tbl ? RE.classify(e.tbl.c) : null;
  const legal = legalMoves(hand, tc).map((c) => c.cards);
  if (legal.length <= 1 && !e.tbl) return 1;
  const k = key(cards);
  const i = legal.findIndex((c) => key(c) === k);
  if (i < 0) return 1e-6;
  const st = { hand, legal, canPass: !!e.tbl, lead: !e.tbl, table: e.tbl ? e.tbl.c : null, oppN: e.opp.map((x) => x.n), ownerN: e.tbl ? (e.opp.find((x) => x.s === e.tbl.by) || { n: 13 }).n : null, np: e.np, seen: e.pub };
  return probs(features(st), W)[i];
}

// Rút K bộ bài ẩn có trọng số. Trả về [{ hands: {ghế: [lá]}, w }]
// Trọng số = khả năng (theo thói quen của từng đối thủ) để họ có đúng những lần bỏ lượt và những nước đã đánh trong ván,
// nếu họ cầm bộ bài giả định đó. Nước đánh chỉ xét CFG.playLik nước tự chọn gần nhất của mỗi người (cho nhanh).
export function determinize(d, history, Wby, rnd, { M = CFG.M, K = CFG.K } = {}) {
  const known = new Set([...d.h, ...d.pub]);
  const pool = []; for (let c = 0; c < 52; c++) if (!known.has(c)) pool.push(c);
  // các lần bỏ lượt của đối thủ trước nước này + lá họ đánh sau đó
  const obs = d.opp.map((o) => {
    const mine = history.filter((e) => e.s === o.s && e.k < d.k);
    // mọi lần bỏ lượt tự nguyện hoặc tự động vì không có bài (bỏ qua hết giờ / mất mạng):
    // không chặn được thì bộ bài giả định nào chặn được bị loại; chặn được mà vẫn bỏ thì cân theo thói quen
    const passes = mine.filter((e) => e.ch === -1 && (e.why === 'manual' || e.why === 'auto') && !e.lead && e.tbl)
      .map((e) => ({ e, after: mine.filter((x) => x.k > e.k && x.ch >= 0).flatMap((x) => x.legal[x.ch]) }));
    const plays = mine.filter((e) => e.ch >= 0 && e.why === 'manual' && !e.forced && e.must == null).slice(CFG.playLik > 0 ? -CFG.playLik : 0) // playLik ≤ 0: mọi nước
      .map((e) => ({ e, cards: e.legal[e.ch], after: mine.filter((x) => x.k >= e.k && x.ch >= 0).flatMap((x) => x.legal[x.ch]) }));
    return { s: o.s, n: o.n, passes, plays };
  });
  const sm = [];
  for (let m = 0; m < M; m++) {
    const p = shuffleInPlace(pool.slice(), rnd);
    let at = 0, w = 1;
    const hands = {};
    for (const o of obs) {
      hands[o.s] = p.slice(at, at + o.n).sort((a, b) => a - b); at += o.n;
      // mô hình thói quen hơi quá tự tin → làm mềm bằng số mũ tau (chọn bằng kiểm tra độ khớp, xem out/calibration.json)
      for (const { e, after } of o.passes) {
        const hand = [...hands[o.s], ...after].sort((a, b) => a - b);
        const { p: pp, legal } = passInfo(hand, e, Wby[o.s]);
        w *= pp ** CFG.tau;
        // tốc độ bỏ lượt (người khác nhìn thấy): bỏ nhanh thì bộ bài giả định "có bài chặn" bị giảm trọng số
        if (CFG.speed && e.why === 'manual' && e.think != null) w *= speedP(CFG.speed, e.p, stageOf(hand.length), passClass(hand, legal), speedBucket(e.think)) ** CFG.tauS;
      }
      for (const { e, cards, after } of o.plays) w *= playProb([...hands[o.s], ...after].sort((a, b) => a - b), e, cards, Wby[o.s]) ** CFG.tau;
    }
    sm.push({ hands, w });
  }
  const tot = sm.reduce((t, x) => t + x.w, 0);
  if (!(tot > 0)) return sm.slice(0, K).map((x) => ({ ...x, w: 1 }));
  // rút lại có hệ thống theo trọng số
  const out = [], step = tot / K;
  let u = rnd() * step, acc = 0, i = 0;
  for (let k = 0; k < K; k++) {
    while (acc + sm[i].w < u && i < sm.length - 1) { acc += sm[i].w; i++; }
    out.push(sm[i]); u += step;
  }
  const ess = tot * tot / sm.reduce((t, x) => t + x.w * x.w, 0);
  out.ess = ess;
  return out;
}

// Trạng thái nhanh cho quyết định d với bài ẩn `hands`; người ra quyết định là chỉ số 0.
export function stateFor(d, hands) {
  const seats = d.seats, idx = Object.fromEntries(seats.map((s, i) => [s, i]));
  const H = seats.map((s, i) => (i === 0 ? d.h : hands[s]));
  let passed = 0;
  d.opp.forEach((o, i) => { if (o.out) passed |= 1 << (i + 1); });
  let played = 0; d.played.forEach((p, i) => { if (p) played |= 1 << i; });
  const s = makeStateN(H, { table: d.tbl ? RE.classify(d.tbl.c) : null, by: d.tbl ? idx[d.tbl.by] : null, turn: 0, passed, played });
  s.ch = { qc: d.chain.qc, sc: d.chain.sc, list: d.chain.list.map((x) => ({ a: x.a, to: idx[x.to] })) };
  s.opens = d.opens || 0;
  return s;
}

// Chấm một quyết định. Wby: trọng số theo ghế. Trả về null nếu không chấm.
export function gradeDecision(d, history, Wby, seed) {
  const rnd = rng(seed);
  const cands = d.legal.map((c) => c);
  if (d.canPass && !d.lead) cands.push(null);
  if (cands.length < 2) return null;
  const me = Wby[d.s];
  // chỉ giữ các lựa chọn đáng xét: nước đã chọn + những nước mô hình của chính người đó thấy hợp lý nhất
  const stP = { hand: d.h, legal: d.legal, canPass: d.canPass && !d.lead, lead: d.lead, table: d.tbl ? d.tbl.c : null, oppN: d.opp.map((o) => o.n), ownerN: d.tbl ? (d.opp.find((o) => o.s === d.tbl.by) || { n: 13 }).n : null, np: d.np, seen: d.pub };
  const pr = probs(features(stP), me);
  const chosenIdx = d.ch >= 0 ? d.ch : cands.length - 1;
  // luôn xét: nước đã chọn, nước của bot chiến thuật, rồi các nước thói quen thấy hợp lý nhất
  const pk = (() => { const m = plannerDecision(d); return cands.findIndex((c) => key(c) === key(m)); })();
  const must = [...new Set([chosenIdx, pk].filter((i) => i >= 0))];
  const keep = [...must, ...cands.map((c, i) => i).filter((i) => !must.includes(i)).sort((a, b) => pr[b] - pr[a])].slice(0, Math.max(CFG.maxCands, must.length));
  const dets = determinize(d, history, Wby, rnd);
  const total = d.h.length + d.opp.reduce((t, o) => t + o.n, 0);
  const exact = total <= CFG.exactAt[d.np];
  const vals = keep.map(() => []);
  let usedExact = 0;
  dets.forEach((det, j) => {
    const s = stateFor(d, det.hands);
    if (exact) {
      try {
        const ev = evalMovesN(s, newCtx(CFG.exactBudget));
        const byKey = new Map(ev.map((e) => [key(e.mv && e.mv.cards), e.v[0]]));
        keep.forEach((ci, a) => vals[a].push(byKey.get(key(cands[ci]))));
        usedExact++;
        return;
      } catch { /* quá ngân sách → mô phỏng */ }
    }
    const W = d.seats.map((x) => Wby[x]);
    const seedJ = Math.floor(rnd() * 2 ** 31);
    keep.forEach((ci, a) => {
      const c = cands[ci];
      const r = applyN(s, c ? RE.classify(c) : null);
      let v = r.gain ? r.gain[0] : 0;
      if (!r.s2) v += r.end[0];
      else { const seen = new Uint8Array(52); for (const x of d.pub) seen[x] = 1; if (c) for (const x of c) seen[x] = 1; v += playout2(r.s2, W, rng(seedJ), { selfIdx: 0, seen })[0]; }
      vals[a].push(v);
    });
  });
  const mean = vals.map((v) => v.reduce((t, x) => t + x, 0) / v.length);
  const ci = keep.indexOf(chosenIdx);
  let best = 0; mean.forEach((m, a) => { if (m > mean[best]) best = a; });
  // hoà (thường gặp khi giải chính xác cuối ván): nước đã chọn ngang nước tốt nhất thì coi nước đã chọn là tốt nhất
  if (Math.abs(mean[best] - mean[ci]) < 1e-6) best = ci;
  // Ước lượng không thiên lệch: chọn nước tốt nhất trên các bộ bài chẵn, đo mức mất trên các bộ lẻ
  // (chọn và đo trên cùng dữ liệu thì mức mất luôn bị phóng đại vì nhiễu).
  const half = (par) => vals.map((v) => { const xs = v.filter((_, j) => j % 2 === par); return xs.reduce((t, x) => t + x, 0) / Math.max(1, xs.length); });
  const mA = half(0), mB = half(1);
  let bA = 0; mA.forEach((m, a) => { if (m > mA[bA]) bA = a; });
  const lossCV = mB[bA] - mB[ci];
  const diff = vals[best].map((v, j) => v - vals[ci][j]);
  const dm = diff.reduce((t, x) => t + x, 0) / diff.length;
  const sd = Math.sqrt(diff.reduce((t, x) => t + (x - dm) ** 2, 0) / Math.max(1, diff.length - 1));
  const se = sd / Math.sqrt(diff.length);
  return {
    k: d.k, s: d.s, p: d.p, np: d.np, lead: d.lead, n: d.h.length, minOpp: Math.min(...d.opp.map((o) => o.n)),
    cands: keep.map((ci2, a) => ({ m: key(cands[ci2]), ev: +mean[a].toFixed(3), pm: +pr[ci2].toFixed(3) })),
    chosen: ci, best, loss: +dm.toFixed(3), lossCV: +lossCV.toFixed(3), se: +se.toFixed(3), sure: +(diff.filter((x) => x > 0).length / diff.length).toFixed(2),
    exact: usedExact, K: dets.length, ess: dets.ess ? +dets.ess.toFixed(1) : null, think: d.think,
  };
}

// May rủi bài chia: tiền kỳ vọng của mỗi người từ lúc chia, mọi người đánh như "người chơi trung bình" của bàn.
export function dealValue(game, Wshared, n = 160, seed = 1) {
  const o = game.order.filter((s) => game.active[s]);
  const k = o.indexOf(game.opener), seats = [...o.slice(k), ...o.slice(0, k)];
  const s0 = makeStateN(seats.map((x) => game.hands0[x]), { played: 0 });
  const W = seats.map(() => Wshared), acc = new Array(seats.length).fill(0);
  for (let i = 0; i < n; i++) { const v = playout2(s0, W, rng(seed * 7919 + i), { selfIdx: -1, seen: new Uint8Array(52) }); v.forEach((x, j) => (acc[j] += x)); }
  return Object.fromEntries(seats.map((s, j) => [s, +(acc[j] / n).toFixed(3)]));
}

export function gradeGame(game, decisions, Wby, Wshared) {
  const out = { id: game.id, v: GRADE_V, deal: game.instant ? null : dealValue(game, Wshared), moves: [] };
  let seed = 1;
  for (const s of game.id) seed = (seed * 31 + s.charCodeAt(0)) >>> 0;
  for (const d of decisions) {
    if (!real(d)) continue;
    const r = gradeDecision(d, decisions, Wby, seed + d.k * 101);
    if (r) out.moves.push(r);
  }
  return out;
}
