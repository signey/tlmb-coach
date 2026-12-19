// Chạy bộ thế bài cơ bản với một cách đánh: node test/tactics.mjs [old|planner|search]
//   old     — máy chấm cũ (giai đoạn 3 lần 1): người được chấm đánh tiếp theo bot bắt chước
//   planner — bot chiến thuật, không tìm kiếm
//   search  — máy chấm mới: thử từng nước, người được chấm đánh tiếp bằng bot chiến thuật
import { readFileSync, writeFileSync } from 'node:fs';
import { CASES, Cs, keyOf, label } from './tactics-cases.mjs';

const mode = process.argv[2] || 'search';
const M = JSON.parse(readFileSync(new URL('../out/model.json', import.meta.url)));
const W = M.weights.shared;
const Wby = { 0: W, 1: W, 2: W, 3: W };
const goodKey = (s) => (s === 'pass' ? 'pass' : keyOf(Cs(s)));

let evaluate;
if (mode === 'old') {
  const { gradeDecision } = await import('../src/grade-core-v1.mjs');
  evaluate = (d) => { const r = gradeDecision(d, [], Wby, 7); return { pick: r.cands[r.best].m, ev: Object.fromEntries(r.cands.map((c) => [c.m, c.ev])) }; };
} else if (mode === 'imit') {
  // bot bắt chước thói quen (dùng làm người đánh tiếp trong máy chấm cũ): chọn nước có xác suất cao nhất
  const { features, probs } = await import('../src/sim/policy.mjs');
  evaluate = (d) => {
    const st = { hand: d.h, legal: d.legal, canPass: d.canPass && !d.lead, lead: d.lead, table: d.tbl ? d.tbl.c : null, oppN: d.opp.map((o) => o.n), ownerN: d.tbl ? d.opp.find((o) => o.s === d.tbl.by).n : null, np: d.np };
    const p = probs(features(st), W), opts = [...d.legal, ...(st.canPass ? [null] : [])];
    let b = 0; p.forEach((x, i) => { if (x > p[b]) b = i; });
    return { pick: keyOf(opts[b]), ev: null, pr: Object.fromEntries(opts.map((o, i) => [keyOf(o), p[i]])) };
  };
} else if (mode === 'deep') {
  const { deepSearch } = await import('../src/bot/ismcts.mjs');
  const { rng } = await import('../src/sim/rollout.mjs');
  evaluate = (d) => { const r = deepSearch(d, [], Wby, rng(7), { iters: +(process.env.DEEP_ITERS || 1500) }); return { pick: r.stats[r.best].key === 'pass' ? 'pass' : r.stats[r.best].mv.cards.slice().sort((a, b) => a - b).join('.'), ev: Object.fromEntries(r.stats.map((x) => [x.mv ? x.mv.cards.slice().sort((a, b) => a - b).join('.') : 'pass', x.ev])) }; };
} else if (mode === 'planner') {
  const { plannerDecision } = await import('../src/bot/planner.mjs');
  evaluate = (d) => { const mv = plannerDecision(d); return { pick: keyOf(mv), ev: null }; };
} else {
  const { gradeDecision } = await import('../src/grade-core.mjs');
  evaluate = (d) => { const r = gradeDecision(d, [], Wby, 7); return { pick: r.cands[r.best].m, ev: Object.fromEntries(r.cands.map((c) => [c.m, c.ev])) }; };
}

let pass = 0;
const rows = [], json = [];
for (const c of CASES) {
  const r = evaluate(c.d);
  const good = c.good.map(goodKey), bad = c.bad.map(goodKey);
  const ok = good.includes(r.pick);
  if (ok) pass++;
  json.push({ id: c.id, title: c.title, why: c.why, ok, pick: r.pick, good: c.good, ev: r.ev || null });
  const lab = (k) => (k === 'pass' ? 'bỏ lượt' : label(k.split('.').map(Number)));
  rows.push(`${ok ? 'ĐÚNG' : 'SAI '} ${c.title}: chọn ${lab(r.pick)}${ok ? '' : ` (đáp án ${c.good.join(' / ')})`}` +
    (r.pr ? `\n      xác suất: ${Object.entries(r.pr).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${lab(k)} ${(v * 100).toFixed(0)}%`).join(' · ')}` : '') +
    (r.ev ? `\n      ${Object.entries(r.ev).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${lab(k)}: ${(v * 10).toFixed(1)}k`).join(' · ')}` : '') +
    (bad.includes(r.pick) ? '\n      ← chọn đúng nước sai cơ bản' : ''));
}
console.log(`[${mode}] ${pass}/${CASES.length} thế đúng`);
rows.forEach((x) => console.log('  ' + x));
if (process.argv[3]) writeFileSync(process.argv[3], JSON.stringify({ mode, pass, total: CASES.length, cases: json }));
if (pass < CASES.length) process.exitCode = 1;
