// Hồ sơ từng người: trình độ (so với máy) và lối đánh chi tiết, mỗi chỉ số so với 3 người còn lại có kiểm định.
// Dùng trong build-results.mjs. Mọi con số tính từ quyết định thật (≥2 lựa chọn, người chơi tự bấm).
import { handScore, GROUPS } from './hand-score.mjs';
import { comboCards } from './sim/policy.mjs';
import { typeOf } from './bot/analyze.mjs';

const PL = ['Tùng', 'Việt', 'VA', 'Duy'];
const R = (c) => c >> 2, TWO = (c) => c >> 2 === 12;
const RK = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2'];
const real = (d) => !d.forced && d.why === 'manual';
const keyOf = (cards) => (cards ? [...cards].sort((a, b) => a - b).join('.') : 'pass');
const mean = (a) => (a.length ? a.reduce((t, x) => t + x, 0) / a.length : null);
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const phase = (n) => (n >= 10 ? 'early' : n >= 5 ? 'mid' : 'late');

// ===== bộ đếm tỉ lệ: k/n cho từng người =====
class Rate {
  constructor() { this.k = Object.fromEntries(PL.map((p) => [p, 0])); this.n = Object.fromEntries(PL.map((p) => [p, 0])); }
  add(p, yes) { this.n[p]++; if (yes) this.k[p]++; }
  get(p) {
    const k = this.k[p], n = this.n[p];
    const ko = PL.filter((x) => x !== p).reduce((t, x) => t + this.k[x], 0), no = PL.filter((x) => x !== p).reduce((t, x) => t + this.n[x], 0);
    const pp = n ? k / n : null, po = no ? ko / no : null;
    let z = 0;
    if (n >= 15 && no >= 15) { const pool = (k + ko) / (n + no), se = Math.sqrt(pool * (1 - pool) * (1 / n + 1 / no)); z = se > 0 ? (pp - po) / se : 0; }
    // khác rõ: |z| ≥ 2 và chênh ≥ 3 điểm phần trăm
    const sig = Math.abs(z) >= 2 && Math.abs(pp - po) >= 0.03 ? (pp > po ? 1 : -1) : 0;
    return { k, n, p: pp, other: po, z: +z.toFixed(2), sig };
  }
}
// ===== bộ đếm trung bình (mức mất) =====
class Mean {
  constructor() { this.v = Object.fromEntries(PL.map((p) => [p, []])); }
  add(p, x) { this.v[p].push(x); }
  get(p) {
    const a = this.v[p], o = PL.filter((x) => x !== p).flatMap((x) => this.v[x]);
    const m = mean(a), mo = mean(o);
    const sd = (arr, mm) => Math.sqrt(arr.reduce((t, x) => t + (x - mm) ** 2, 0) / Math.max(1, arr.length - 1));
    let z = 0;
    if (a.length >= 30 && o.length >= 30) { const se = Math.sqrt(sd(a, m) ** 2 / a.length + sd(o, mo) ** 2 / o.length); z = se > 0 ? (m - mo) / se : 0; }
    return { n: a.length, mean: m, other: mo, med: median(a), otherMed: median(o), z: +z.toFixed(2), sig: Math.abs(z) >= 2.5 ? (m > mo ? 1 : -1) : 0 };
  }
}

export function buildProfiles({ games, decisions, grades, habits, players, me }) {
  const gameOf = new Map(games.map((g) => [g.id, g]));
  const gradeOf = new Map();
  for (const g of grades) for (const m of g.moves) gradeOf.set(g.id + '#' + m.k, m);

  const M = {
    // mở vòng
    leadSingle: new Rate(), leadPair: new Rate(), leadTriple: new Rate(), leadStraight: new Rate(), leadQuad: new Rate(), leadTwo: new Rate(),
    leadLowest: new Rate(), leadJunk: new Rate(), leadCombo: new Rate(), leadSingleDanger: new Rate(), leadStraightLong: new Rate(),
    leadRankEarly: new Mean(), leadCards: new Mean(),
    // chặn / bỏ
    beat: new Rate(), beatEarly: new Rate(), beatMid: new Rate(), beatLate: new Rate(), beatCheapest: new Rate(), beatWith2: new Rate(),
    beatBreak: new Rate(), beatOwnerLow: new Rate(), beatCombo: new Rate(), chop: new Rate(),
    // lá 2
    hold2: new Rate(), hold2Late: new Rate(), over2: new Rate(),
    // so với máy
    agree: new Rate(), near: new Rate(), sig: new Rate(), loss: new Mean(),
    agreeLead: new Rate(), agreeFollow: new Rate(), agreeLate: new Rate(),
    // thời gian nghĩ
    think: new Mean(), thinkLead: new Mean(), thinkFollow: new Mean(),
  };
  const sit = {}; // mức mất theo tình huống
  const SIT = {
    'mo-dau': 'Mở vòng · đầu ván (từ 10 lá)', 'mo-giua': 'Mở vòng · giữa ván (5–9 lá)', 'mo-cuoi': 'Mở vòng · cuối ván (≤4 lá)',
    'chan-don': 'Chặn lá đơn (không phải 2)', 'chan-bo': 'Chặn đôi, sám, sảnh', 'chan-2': 'Trên bàn là lá 2',
    'co-2': 'Theo vòng mà có thể đánh 2', 'sap-ve': 'Có đối thủ còn 1–2 lá', 'ban-3': 'Bàn 3–4 người', 'ban-2': 'Bàn 2 người',
  };
  for (const k of Object.keys(SIT)) sit[k] = new Mean();
  const patByCat = {}; // mẫu lỗi rõ theo tình huống
  const mistakes = Object.fromEntries(PL.map((p) => [p, []]));
  const h2h = Object.fromEntries(PL.map((p) => [p, {}]));

  for (const d of decisions) {
    if (!real(d) || !PL.includes(d.p)) continue;
    const p = d.p, hand = d.h, inc = comboCards(hand);
    const chosen = d.ch >= 0 ? d.legal[d.ch] : null;
    const minOpp = Math.min(...d.opp.map((o) => o.n));
    const gm = gradeOf.get(d.g + '#' + d.k);

    if (d.lead) {
      if (chosen) {
        const t = typeOf(chosen), has2 = chosen.some(TWO);
        M.leadSingle.add(p, t === 'single'); M.leadPair.add(p, t === 'pair'); M.leadTriple.add(p, t === 'triple');
        M.leadStraight.add(p, t === 'straight'); M.leadQuad.add(p, t === 'quad' || t === 'doubleQuad'); M.leadTwo.add(p, has2);
        M.leadCards.add(p, chosen.length);
        if (t === 'straight') M.leadStraightLong.add(p, chosen.length >= 4);
        if (t === 'single' && !has2) {
          const singles = d.legal.filter((c) => c.length === 1 && !TWO(c[0]));
          if (singles.length >= 2) M.leadLowest.add(p, chosen[0] === Math.min(...singles.map((c) => c[0])));
          M.leadJunk.add(p, !inc.has(chosen[0]));
          if (hand.length >= 10) M.leadRankEarly.add(p, R(chosen[0]));
        }
        if (hand.length >= 8) {
          const combos = d.legal.filter((c) => c.length >= 2 && !c.some(TWO)), junk = d.legal.filter((c) => c.length === 1 && !inc.has(c[0]) && !TWO(c[0]));
          if (combos.length && junk.length) M.leadCombo.add(p, chosen.length >= 2);
        }
        if (minOpp <= 2 && d.legal.some((c) => c.length >= 2)) M.leadSingleDanger.add(p, chosen.length === 1);
      }
    } else if (d.tbl && d.legal.length && d.canPass) {
      const beat = !!chosen, ph = phase(hand.length);
      M.beat.add(p, beat);
      (ph === 'early' ? M.beatEarly : ph === 'mid' ? M.beatMid : M.beatLate).add(p, beat);
      const owner = d.opp.find((o) => o.s === d.tbl.by);
      if (owner && owner.n <= 3) M.beatOwnerLow.add(p, beat);
      if (d.tbl.c.length >= 2) M.beatCombo.add(p, beat);
      const top2 = d.tbl.c.some(TWO);
      if (top2 && d.tbl.c.length === 1 && d.legal.some((c) => c.length === 4)) M.chop.add(p, !!chosen && chosen.length === 4);
      if (beat) {
        const sameType = d.legal.filter((c) => c.length === chosen.length);
        M.beatCheapest.add(p, Math.max(...chosen) === Math.min(...sameType.map((c) => Math.max(...c))));
        if (d.legal.some((c) => !c.some(TWO))) M.beatWith2.add(p, chosen.some(TWO));
        if (chosen.length === 1 && !TWO(chosen[0]) && d.legal.some((c) => c.length === 1 && !TWO(c[0]) && !inc.has(c[0]))) M.beatBreak.add(p, inc.has(chosen[0]));
      }
      // lá 2 (giống định nghĩa ở habits.py)
      if (d.tbl.c.length === 1) {
        const top = d.tbl.c[0], sing = d.legal.filter((c) => c.length === 1 && !TWO(c[0])), tw = d.legal.filter((c) => c.length === 1 && TWO(c[0]));
        const quad = d.legal.some((c) => c.length >= 4);
        if (TWO(top) && tw.length && !quad) M.over2.add(p, !!chosen && chosen.length === 1 && TWO(chosen[0]));
        else if (!TWO(top) && !sing.length && tw.length) {
          const pass = !chosen, two = chosen && chosen.length === 1 && TWO(chosen[0]);
          if (pass || two) (minOpp <= 4 ? M.hold2Late : M.hold2).add(p, pass);
        }
      }
    }

    // so với máy
    if (gm) {
      const ch = gm.cands[gm.chosen], bs = gm.cands[gm.best];
      M.agree.add(p, gm.best === gm.chosen);
      M.near.add(p, ch.ev >= bs.ev - 0.1);
      const isSig = gm.lossCV > 0 && gm.loss >= 1 && gm.loss > 2 * gm.se;
      M.sig.add(p, isSig);
      M.loss.add(p, gm.lossCV * 10);
      (d.lead ? M.agreeLead : M.agreeFollow).add(p, gm.best === gm.chosen);
      if (hand.length <= 4) M.agreeLate.add(p, gm.best === gm.chosen);
      const cats = [];
      if (d.lead) cats.push(hand.length >= 10 ? 'mo-dau' : hand.length >= 5 ? 'mo-giua' : 'mo-cuoi');
      else if (d.tbl) {
        if (d.tbl.c.some(TWO)) cats.push('chan-2'); else cats.push(d.tbl.c.length === 1 ? 'chan-don' : 'chan-bo');
        if (d.legal.some((c) => c.some(TWO))) cats.push('co-2');
      }
      if (minOpp <= 2) cats.push('sap-ve');
      cats.push(d.np >= 3 ? 'ban-3' : 'ban-2');
      for (const c of cats) sit[c].add(p, gm.lossCV * 10);
      if (isSig) {
        const kind = (k) => { if (k === 'pass') return 'pass'; const cs = k.split('.').map(Number); if (cs.length === 1) return TWO(cs[0]) ? 'two' : R(cs[0]) === 11 ? 'ace' : 'single'; return typeOf(cs); };
        let pk = `${kind(ch.m)}>${kind(bs.m)}`;
        if (pk === 'single>single') { const a = Number(ch.m), b = Number(bs.m); pk = R(b) > R(a) ? 'single>single+' : R(b) < R(a) ? 'single>single-' : 'single>single='; }
        else if (pk === 'pair>pair' || pk === 'straight>straight' || pk === 'triple>triple') { const t = pk.split('>')[0]; const a = Math.max(...ch.m.split('.').map(Number)), b = Math.max(...bs.m.split('.').map(Number)); pk = `${t}>${t}${b > a ? '+' : '-'}`; }
        for (const c of cats.slice(0, 1)) { ((patByCat[p] ||= {})[c] ||= {}); patByCat[p][c][pk] = (patByCat[p][c][pk] || 0) + gm.loss * 10; }
        mistakes[p].push({ id: d.g, k: d.k, loss: +(gm.loss * 10).toFixed(1), se: +(gm.se * 10).toFixed(1), h: hand, tbl: d.tbl ? d.tbl.c : null, lead: d.lead, np: d.np,
          opp: d.opp.map((o) => ({ p: gameOf.get(d.g).names[o.s], n: o.n, out: o.out })), chosen: ch.m, best: bs.m, cands: gm.cands.map((c) => [c.m, c.ev]), cat: cats[0] });
      }
      // đối đầu bàn 2 người
      if (d.np === 2) { const o = gameOf.get(d.g).names[d.opp[0].s]; ((h2h[p][o] ||= { loss: [], games: new Set() }).loss.push(gm.lossCV * 10)); h2h[p][o].games.add(d.g); }
    }
    if (d.think != null && d.think < 60000) { M.think.add(p, d.think / 1000); (d.lead ? M.thinkLead : M.thinkFollow).add(p, d.think / 1000); }
  }
  // Đánh theo nhóm bài: mỗi tay bài xếp vào 5 nhóm (rất xấu → rất đẹp) theo điểm bài có tính chất (hand-score.mjs),
  // rồi xem mỗi người đánh thế nào trong từng nhóm. Không quan tâm ván được giữ hay chia lại thế nào.
  // "So với 3 người kia" dùng phần tiền vượt mức bài (tiền thật − tiền kỳ vọng từ cả ván bài), nên đã trừ cả bài đối thủ.
  const dealOf = new Map(grades.filter((g) => g.deal).map((g) => [g.id, g]));
  const gidx = (v) => GROUPS.findIndex((G) => v <= G.max + 1e-9);
  const hands = [];
  for (const g of games) {
    const gr = dealOf.get(g.id); if (!gr || g.instant) continue;
    const np = g.active.filter(Boolean).length;
    for (let s = 0; s < 4; s++) if (g.active[s] && PL.includes(g.names[s])) hands.push({ g, gr, s, np, p: g.names[s], gi: gidx(handScore(g.hands0[s])) });
  }
  const BK = Object.fromEntries(GROUPS.map((G) => [G.key, G.name]));
  const ST = Object.fromEntries(GROUPS.map((G) => [G.key, { money: new Mean(), resid: new Mean(), loss: new Mean(), agree: new Rate(), sig: new Rate(), win2: new Rate(), win3: new Rate() }]));
  const cnt = Object.fromEntries(PL.map((p) => [p, GROUPS.map(() => 0)]));
  for (const h of hands) {
    const key = GROUPS[h.gi].key, B = ST[key];
    const money = h.g.delta[h.s] / 1000;
    cnt[h.p][h.gi]++;
    B.money.add(h.p, money); B.resid.add(h.p, money - h.gr.deal[h.s] * 10);
    if (h.np === 2) B.win2.add(h.p, h.g.winner === h.s); else if (h.np === 3) B.win3.add(h.p, h.g.winner === h.s);
    for (const m of h.gr.moves) if (m.s === h.s) { B.loss.add(h.p, m.lossCV * 10); B.agree.add(h.p, m.best === m.chosen); B.sig.add(h.p, m.lossCV > 0 && m.loss >= 1 && m.loss > 2 * m.se); }
  }
  const cntAll = GROUPS.map((_, i) => PL.reduce((t, p) => t + cnt[p][i], 0)), nAll = cntAll.reduce((a, b) => a + b, 0);

  const out = {};
  const rank = PL.filter((p) => players[p].lossPer != null).sort((a, b) => players[a].lossPer - players[b].lossPer);
  for (const p of PL) {
    const r = {};
    for (const [k, v] of Object.entries(M)) r[k] = v.get(p);
    const sits = Object.fromEntries(Object.entries(sit).map(([k, v]) => { const x = v.get(p); return [k, { ...x, title: SIT[k], excess: x.mean != null && x.other != null ? (x.mean - x.other) * x.n : null }]; }));
    // đối đầu
    const vs = {};
    for (const [o, v] of Object.entries(h2h[p])) {
      const gs = [...v.games].map((id) => gameOf.get(id));
      const money = gs.reduce((t, g) => t + g.delta[g.names.indexOf(p)] / 1000, 0);
      const won = gs.filter((g) => g.winner === g.names.indexOf(p)).length;
      vs[o] = { games: gs.length, won, money: Math.round(money), loss: +mean(v.loss).toFixed(2) };
    }
    // mẫu lỗi theo tình huống (để gợi ý sửa)
    const pats = Object.fromEntries(Object.entries(patByCat[p] || {}).map(([c, o]) => [c, Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => ({ k, loss: Math.round(v) }))]));
    const ms = mistakes[p].sort((a, b) => b.loss - a.loss);
    // lỗi điển hình: lấy đa dạng theo tình huống
    const seen = new Set(), typical = [];
    for (const m of ms) { if (typical.length >= 6) break; if (seen.has(m.cat) && typical.length < 4) continue; seen.add(m.cat); typical.push(m); }
    const lp = players[p].lossPer, ci = players[p].ci;
    const better = rank.filter((x) => players[x].lossPer < lp - 0.02).length;
    const ties = rank.filter((x) => x !== p && Math.abs(players[x].lossPer - lp) <= 0.02);
    const nP = cnt[p].reduce((a, b) => a + b, 0);
    const strength = Object.fromEntries(GROUPS.map((G, gi) => {
      const B = ST[G.key];
      // so với 3 người kia khi cầm bài cùng nhóm: (tiền thật − mức bài) của mình trừ của họ
      const a = B.resid.v[p], o = PL.filter((x) => x !== p).flatMap((x) => B.resid.v[x]);
      const ma = mean(a), mo = mean(o);
      const v = (arr, m) => arr.reduce((t, x) => t + (x - m) ** 2, 0) / Math.max(1, arr.length - 1);
      const margin = a.length > 1 && o.length > 1 ? 1.645 * Math.sqrt(v(a, ma) / a.length + v(o, mo) / o.length) : null;
      return [G.key, { title: BK[G.key], games: a.length, share: nP ? cnt[p][gi] / nP : null, shareAll: nAll ? cntAll[gi] / nAll : null,
        money: B.money.get(p).mean, resid: ma, residOther: mo, rel: ma - mo, relMargin: margin,
        win2: B.win2.get(p), win3: B.win3.get(p), loss: B.loss.get(p), agree: B.agree.get(p), sig: B.sig.get(p) }];
    }));
    out[p] = { strength, rank: better + 1, of: rank.length, ties, score: 100 - lp * 10, scoreCI: [100 - ci[1] * 10, 100 - ci[0] * 10], m: r, sits, vs, pats, typical, nMistakes: ms.length };
    out[p].text = describe(p, out[p], players[p], habits);
    out[p].tags = tags(out[p], habits, p);
  }
  return out;
}

// ===== lời nhận xét =====
const pc = (x) => (x == null ? '—' : `${Math.round(x * 100)}%`);
const cmpWord = (x, more, less, same = 'ngang 3 người kia') => (x.sig > 0 ? more : x.sig < 0 ? less : same);
const vs3 = (x) => `${pc(x.p)} (3 người kia ${pc(x.other)})`;

function describe(p, P, pl, habits) {
  const m = P.m, out = [];
  // 1. trình độ
  const tie = P.ties && P.ties.length ? ` (ngang ${P.ties.join(', ')})` : '';
  out.push({ h: 'Trình độ', t: `Điểm ${fmt(P.score, 1)}/100 (máy = 100, mỗi 1k mất trung bình mỗi quyết định trừ 10 điểm; khoảng tin cậy ${fmt(P.scoreCI[0], 1)}–${fmt(P.scoreCI[1], 1)}). ${p} đứng thứ ${P.rank}/${P.of} về độ chính xác${tie}. Mỗi quyết định mất trung bình ${fmt(pl.lossPer, 2)}k so với nước máy chọn (khoảng tin cậy ${fmt(pl.ci[0], 1)}–${fmt(pl.ci[1], 1)}k), tức khoảng ${fmt(pl.perGame, 1)}k mỗi ván. ${p} đi đúng nước máy chọn ở ${pc(m.agree.p)} số quyết định, và ở ${pc(m.near.p)} số quyết định chỉ kém nước tốt nhất dưới 1k. Lỗi rõ (mất từ 10k, chắc chắn là lỗi): ${fmt(m.sig.p * 100, 1)} lần mỗi 100 quyết định (3 người kia ${fmt(m.sig.other * 100, 1)}).` });
  // 2. mở vòng
  const lt = `${pc(m.leadSingle.p)} lá đơn, ${pc(m.leadPair.p)} đôi, ${pc(m.leadStraight.p)} sảnh, ${pc(m.leadTriple.p)} sám`;
  let s = `Khi được mở vòng, ${p} mở ${lt} (3 người kia: ${pc(m.leadSingle.other)} lá đơn, ${pc(m.leadPair.other)} đôi, ${pc(m.leadStraight.other)} sảnh). `;
  s += `Khi vừa có bộ vừa có lá rác (còn từ 8 lá), ${p} mở bằng bộ ${vs3(m.leadCombo)}, ${cmpWord(m.leadCombo, 'thích đi bộ sớm hơn', 'thích dọn lá lẻ trước hơn')}. `;
  s += `Khi mở lá đơn, ${p} chọn đúng lá nhỏ nhất trên tay ${vs3(m.leadLowest)}${m.leadLowest.sig > 0 ? ', dọn lá nhỏ đều đặn hơn mọi người' : m.leadLowest.sig < 0 ? ', hay mở lá nhỉnh hơn lá nhỏ nhất' : ''}. `;
  if (m.leadRankEarly.mean != null) s += `Lá đơn mở đầu ván trung bình khoảng lá ${rankName(m.leadRankEarly.mean)} (3 người kia khoảng lá ${rankName(m.leadRankEarly.other)}). `;
  s += `Khi có đối thủ còn 1–2 lá mà mình có bộ để mở, ${p} vẫn mở lá đơn ${vs3(m.leadSingleDanger)}${m.leadSingleDanger.sig > 0 ? ', liều hơn mọi người' : m.leadSingleDanger.sig < 0 ? ', cẩn thận hơn mọi người' : ''}.`;
  out.push({ h: 'Mở vòng', t: s });
  // 3. chặn
  s = `Khi chặn được, ${p} chặn ${vs3(m.beat)}: đầu ván ${pc(m.beatEarly.p)}, giữa ván ${pc(m.beatMid.p)}, cuối ván ${pc(m.beatLate.p)}. ${cmpWord(m.beat, `Đây là lối đánh chặn gắt, ít nhường vòng.`, `Đây là lối đánh hay nhường, chờ thời.`, `Tính chung, mức chặn ngang 3 người kia.`)} `;
  const ph = [['đầu ván', m.beatEarly], ['giữa ván', m.beatMid], ['cuối ván', m.beatLate]].filter(([, x]) => x.sig);
  if (ph.length) s += ph.map(([n, x]) => `Riêng ${n}, ${p} chặn ${x.sig > 0 ? 'nhiều' : 'ít'} hơn rõ (${pc(x.p)} so với ${pc(x.other)}).`).join(' ') + ' ';
  s += `Khi chặn, ${p} dùng lá vừa đủ (nhỏ nhất có thể) ${vs3(m.beatCheapest)}; dùng lá 2 dù có lá khác chặn được ${vs3(m.beatWith2)}; tách lá trong bộ ra chặn dù có lá rác chặn được ${vs3(m.beatBreak)}. `;
  s += `Trên bàn là đôi, sám, sảnh mà chặn được: chặn ${vs3(m.beatCombo)}${m.beatCombo.sig < 0 ? ', ít chặn bộ hơn hẳn mọi người (hay để đối thủ đi bộ)' : m.beatCombo.sig > 0 ? ', chặn bộ nhiều hơn mọi người' : ''}. Khi người đánh lá trên bàn còn từ 3 lá trở xuống: chặn ${vs3(m.beatOwnerLow)}.`;
  if (m.chop.n >= 5) s += ` Có tứ quý mà đối thủ ra 2: chặt ${vs3(m.chop)} (${m.chop.k}/${m.chop.n} lần).`;
  out.push({ h: 'Chặn hay bỏ', t: s });
  // 4. lá 2
  s = `Khi chỉ chặn được bằng 2: đầu và giữa ván ${p} giữ 2 (bỏ lượt) ${vs3(m.hold2)}, cuối ván ${vs3(m.hold2Late)}. Đối thủ ra 2 mà mình có 2 lớn hơn: đè ${vs3(m.over2)}. `;
  s += `${p} ${m.hold2Late.sig > 0 ? 'giữ 2 tới cuối nhiều hơn mọi người' : m.hold2Late.sig < 0 ? 'tung 2 sớm hơn mọi người' : 'dùng 2 giống mọi người'}.`;
  out.push({ h: 'Lá 2', t: s });
  // 5. theo tình huống: mạnh, yếu
  const ss = Object.entries(P.sits).filter(([, x]) => x.n >= 50 && x.excess != null);
  const strong = ss.filter(([, x]) => x.sig < 0).sort((a, b) => a[1].excess - b[1].excess), weak = ss.filter(([, x]) => x.sig > 0).sort((a, b) => b[1].excess - a[1].excess);
  s = strong.length ? `Mạnh hơn 3 người kia rõ ràng ở: ${strong.map(([, x]) => `${x.title.toLowerCase()} (${fmt(x.mean, 2)}k so với ${fmt(x.other, 2)}k mỗi quyết định)`).join('; ')}. ` : 'Không có loại tình huống nào mạnh hơn 3 người kia một cách chắc chắn. ';
  s += weak.length ? `Yếu hơn rõ ràng ở: ${weak.map(([, x]) => `${x.title.toLowerCase()} (${fmt(x.mean, 2)}k so với ${fmt(x.other, 2)}k)`).join('; ')}.` : 'Không có loại tình huống nào yếu hơn 3 người kia một cách chắc chắn.';
  out.push({ h: 'Mạnh, yếu', t: s });
  // tiền rơi ở đâu (theo tổng mất, không so với ai)
  const leak = Object.entries(P.sits).filter(([k, x]) => x.n >= 30 && ['mo-dau', 'mo-giua', 'mo-cuoi', 'chan-don', 'chan-bo', 'chan-2'].includes(k)).map(([k, x]) => ({ k, ...x, total: x.mean * x.n }));
  const tot = leak.reduce((t, x) => t + x.total, 0);
  leak.sort((a, b) => b.total - a.total);
  P.leaks = leak.map((x) => ({ k: x.k, title: x.title, n: x.n, mean: x.mean, share: tot ? x.total / tot : null, pat: (P.pats[x.k] || [])[0] || null }));
  out.push({ h: 'Tiền rơi ở đâu', t: leak.slice(0, 3).map((x) => `${x.title.toLowerCase()}: ${Math.round(x.total / tot * 100)}% tổng số tiền bỏ lỡ (${fmt(x.mean, 2)}k mỗi quyết định, ${x.n} lần)${(P.pats[x.k] || [])[0] ? `, lỗi rõ hay gặp nhất là ${patText(P.pats[x.k][0].k)}` : ''}`).join('; ') + '.' });
  // 6. thời gian và lộ bài
  const tl = habits.tell[p];
  s = `${p} thường nghĩ khoảng ${fmt(m.think.med, 1)} giây mỗi nước (trung vị; 3 người kia ${fmt(m.think.otherMed, 1)} giây), khi mở vòng ${fmt(m.thinkLead.med, 1)} giây, khi theo vòng ${fmt(m.thinkFollow.med, 1)} giây. Khi bỏ lượt trước lá đơn: có bài chặn mà vẫn bỏ thì nghĩ ${fmt(tl.med_had, 1)} giây, không có bài chặn thì ${fmt(tl.med_none, 1)} giây. Chỉ số "đọc được" ${Math.round(tl.auc * 100)}% (50% là không lộ gì): ${tl.lo > 0.75 ? 'rất dễ bị đọc qua thời gian nghĩ' : tl.lo > 0.65 ? 'khá dễ bị đọc' : 'khó đọc'}.`;
  out.push({ h: 'Thời gian nghĩ', t: s });
  // 7. theo nhóm bài
  {
    const S = P.strength, lines = [];
    const keys = GROUPS.map((G) => G.key).reverse();
    for (const b of keys) {
      const x = S[b]; if (!x || !x.games) continue;
      const clear = x.relMargin != null && Math.abs(x.rel) > x.relMargin;
      const w = x.win2 && x.win2.n >= 15 ? `, thắng ${Math.round(x.win2.p * 100)}% ván 2 người (3 người kia ${Math.round(x.win2.other * 100)}%)` : '';
      lines.push(`bài ${x.title.toLowerCase()} (${x.games} ván${w}): so với 3 người kia cầm bài cùng nhóm thì ${x.rel >= 0 ? 'hơn' : 'kém'} ${fmt(Math.abs(x.rel), 1)}k mỗi ván (±${fmt(x.relMargin, 1)}k${clear ? ', rõ ràng' : ', chưa chắc'}), mất ${fmt(x.loss.mean, 2)}k mỗi quyết định (3 người kia ${fmt(x.loss.other, 2)}k)${x.loss.sig < 0 ? ', tốt hơn rõ' : x.loss.sig > 0 ? ', kém hơn rõ' : ''}`);
    }
    const best = keys.filter((b) => S[b] && S[b].loss.mean != null && S[b].loss.n >= 100).map((b) => [b, S[b].loss.mean - S[b].loss.other]).sort((a, b) => a[1] - b[1]);
    let t = `Với ${lines.join('; với ')}.`;
    if (best.length >= 3) t += ` So với 3 người kia, ${p} đánh tương đối tốt nhất khi cầm bài ${S[best[0][0]].title.toLowerCase()} và kém nhất khi cầm bài ${S[best[best.length - 1][0]].title.toLowerCase()}.`;
    t += ' Tiền thắng thua từng ván dao động lớn nên phần "hơn/kém 3 người kia" có biên độ rộng; mức mất mỗi quyết định đáng tin hơn.';
    out.push({ h: 'Theo nhóm bài trên tay', t });
  }
  // 8. đối đầu
  const vs = Object.entries(P.vs).filter(([, v]) => v.games >= 20).sort((a, b) => b[1].money - a[1].money);
  if (vs.length) out.push({ h: 'Đối đầu (bàn 2 người)', t: vs.map(([o, v]) => `với ${o}: ${v.games} ván, thắng ${v.won} (${Math.round(v.won / v.games * 100)}%), tiền ${v.money > 0 ? '+' : ''}${v.money}k, mất ${fmt(v.loss, 2)}k mỗi quyết định`).join('; ') + '.' });
  // 9. nên sửa
  const fixes = [];
  if (!weak.length && P.leaks && P.leaks[0] && P.leaks[0].pat) fixes.push(`${P.leaks[0].title}: chỗ rơi tiền nhiều nhất (${Math.round(P.leaks[0].share * 100)}%), lỗi hay gặp nhất là ${patText(P.leaks[0].pat.k)}. Xem các ví dụ ở phần Lỗi điển hình và tab Bài tập.`);
  for (const [c, x] of weak.slice(0, 3)) {
    const pat = (P.pats[c] || [])[0];
    fixes.push(`${x.title}: mất thêm khoảng ${Math.round(x.excess)}k trên toàn bộ dữ liệu so với nếu đánh như 3 người kia${pat ? `; lỗi hay gặp nhất là ${patText(pat.k)}` : ''}.`);
  }
  if (tl.lo > 0.7) fixes.push('Giữ nhịp bấm đều: đang lộ bài qua thời gian nghĩ trước khi bỏ lượt.');
  out.push({ h: 'Nên sửa trước', t: fixes.length ? fixes.map((f, i) => `${i + 1}. ${f}`).join(' ') : 'Không có điểm yếu nổi bật so với 3 người kia.' });
  return out;
}
const fmtK = (v) => (v == null ? '—' : `${v > 0 ? '+' : ''}${fmt(v, 1)}k`);
const fmt = (v, d = 0) => (v == null || Number.isNaN(v) ? '—' : v.toLocaleString('vi-VN', { minimumFractionDigits: d, maximumFractionDigits: d }));
const rankName = (r) => (r == null ? '—' : `${RK[Math.max(0, Math.min(12, Math.round(r)))]}`);
const KIND = { pass: 'bỏ lượt', two: 'đánh 2', ace: 'đánh A', single: 'lá đơn', pair: 'đôi', triple: 'sám', straight: 'sảnh', quad: 'tứ quý', doubleQuad: 'đôi tứ quý' };
const patText = (k) => {
  const [a, b] = k.split('>');
  if (b.endsWith('+')) return `đánh ${KIND[a]} quá nhỏ (nên đánh ${KIND[a]} lớn hơn)`;
  if (b.endsWith('-')) return `đánh ${KIND[a]} quá lớn (nên đánh ${KIND[a]} nhỏ hơn)`;
  if (b.endsWith('=')) return `đánh nhầm chất (nên đánh lá cùng hạng khác chất)`;
  if (a === 'pass') return `bỏ lượt trong khi nên ${KIND[b]}`;
  if (b === 'pass') return `${KIND[a]} trong khi nên bỏ lượt`;
  return `đánh ${KIND[a]} trong khi nên đánh ${KIND[b]}`;
};
export { patText };

function tags(P, habits, p) {
  const m = P.m, t = [];
  if (m.beat.sig > 0) t.push('Chặn gắt'); else if (m.beat.sig < 0) t.push('Hay nhường vòng');
  if (m.beatMid.sig < 0 || m.beatLate.sig < 0) t.push('Hay nhường giữa, cuối ván'); else if (m.beatMid.sig > 0 || m.beatLate.sig > 0) t.push('Chặn gắt giữa, cuối ván');
  if (m.beatCombo.sig > 0) t.push('Hay chặn bộ'); else if (m.beatCombo.sig < 0) t.push('Ít chặn bộ');
  if (m.leadLowest.sig > 0) t.push('Dọn lá nhỏ đều');
  if (m.hold2Late.sig > 0 || m.hold2.sig > 0) t.push('Giữ 2 tới cuối'); else if (m.hold2Late.sig < 0 || m.hold2.sig < 0) t.push('Tung 2 sớm');
  if (m.over2.sig > 0) t.push('Hay đè 2'); else if (m.over2.sig < 0) t.push('Ít đè 2');
  if (m.leadCombo.sig > 0) t.push('Mở bằng bộ'); else if (m.leadCombo.sig < 0) t.push('Dọn lá lẻ trước');
  if (m.beatBreak.sig > 0) t.push('Sẵn sàng phá bộ'); else if (m.beatBreak.sig < 0) t.push('Giữ bộ');
  if (m.beatWith2.sig > 0) t.push('Dùng 2 thoáng tay');
  if (m.leadSingleDanger.sig > 0) t.push('Liều khi đối thủ sắp về'); else if (m.leadSingleDanger.sig < 0) t.push('Cẩn thận khi đối thủ sắp về');
  const tl = habits.tell[p]; if (tl && tl.lo > 0.75) t.push('Dễ bị đọc qua thời gian nghĩ');
  return t;
}
