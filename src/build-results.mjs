// Gom mọi kết quả thành một file cho trang dạy đánh, mã hoá bằng COACH_KEY → docs/data/results.json
// Cách chạy: COACH_KEY=... node src/build-results.mjs [người được dạy]
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { seal } from './crypto.mjs';
import { buildProfiles } from './profile.mjs';
import { handScore, GROUPS } from './hand-score.mjs';
import { buildTells } from './tells-report.mjs';

const ME = process.argv[2] || 'Tùng';
const PL = ['Tùng', 'Việt', 'VA', 'Duy'];
const rd = (f) => gunzipSync(readFileSync(f)).toString().trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
const games = rd('out/games.jsonl.gz');
const D = rd('out/decisions.jsonl.gz');
const grades = existsSync('out/grades.jsonl.gz') ? rd('out/grades.jsonl.gz') : [];
const model = JSON.parse(readFileSync('out/model.json'));
const habits = JSON.parse(readFileSync('out/habits.json'));
const arena = existsSync('out/arena.json') ? JSON.parse(readFileSync('out/arena.json')) : null;
const rj = (f) => (existsSync(f) ? JSON.parse(readFileSync(f)) : null);
const tactics = { search: rj('out/tactics-search.json'), old: rj('out/tactics-old.json'), imit: rj('out/tactics-imit.json') };
const audit = { now: rj('out/audit.json'), old: rj('out/audit-g1.json') };
const calibration = rj('out/calibration.json');
// Cổng kiểm định thông số máy đánh hộ: bộ mới (học đêm nay) phải đấu không thua bộ đang dùng quá GATE_MIN cây/ván
// trên cùng các bộ bài (src/botcmp.mjs, bước "Kiểm định" trong nightly). Thua rõ → giữ bộ đang dùng.
const GATE_MIN = -0.1;
const gate = rj('out/botgate.json'), prevW = rj('out/w-prev.json');
const keepOld = !!(gate && prevW && gate.diff && gate.diff.m < GATE_MIN);
const gateInfo = gate ? { at: new Date().toISOString(), diff: gate.diff.m, se: gate.diff.se, n: gate.diff.n, kept: keepOld } : null;
if (gate) console.log(`Kiểm định thông số máy đánh hộ: mới − đang dùng = ${gate.diff.m} ± ${gate.diff.se} cây/ván → ${keepOld ? 'GIỮ bộ đang dùng' : 'dùng bộ mới'}`);
const G = new Map(grades.map((g) => [g.id, g]));
const byGame = new Map(); for (const d of D) (byGame.get(d.g) || byGame.set(d.g, []).get(d.g)).push(d);

const R = (c) => c >> 2;
const kind = (m) => {
  if (m === 'pass') return 'pass';
  const cs = m.split('.').map(Number);
  if (cs.length === 1) return R(cs[0]) === 12 ? 'two' : R(cs[0]) === 11 ? 'ace' : 'single';
  if (new Set(cs.map(R)).size === 1) return cs.length === 2 ? (R(cs[0]) === 12 ? 'two' : 'pair') : cs.length === 3 ? 'triple' : 'quad';
  return cs.length === 8 ? 'quad' : 'straight';
};
const phase = (n) => (n >= 10 ? 'early' : n >= 5 ? 'mid' : 'late');
const SIG = (m) => m.lossCV > 0 && m.loss >= 1 && m.loss > 2 * m.se;
const mean = (a) => (a.length ? a.reduce((t, x) => t + x, 0) / a.length : null);

// bootstrap theo ván: khoảng tin cậy 90% của mức mất trung bình mỗi quyết định
function bootCI(perGame, n = 600, seed = 11) {
  let a = seed >>> 0; const r = () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 4294967296; };
  if (perGame.length < 5) return [null, null];
  const v = [];
  for (let b = 0; b < n; b++) {
    let s = 0, c = 0;
    for (let i = 0; i < perGame.length; i++) { const g = perGame[Math.floor(r() * perGame.length)]; s += g.s; c += g.c; }
    v.push(c ? s / c : 0);
  }
  v.sort((x, y) => x - y);
  return [v[Math.floor(0.05 * n)], v[Math.floor(0.95 * n)]];
}

// ===== Từng người =====
// "Máy": các ván có máy đánh hộ (cả ván của ghế đó, kể cả nước người tự bấm) — tách riêng khỏi người thật
const BOT = 'Máy', PLX = [...PL, ...(games.some((g) => g.names.includes(BOT)) ? [BOT] : [])];
const players = {}, cats = {};
for (const p of PLX) {
  const gs = games.filter((g) => g.active[g.names.indexOf(p)]);
  const seat = (g) => g.names.indexOf(p);
  const money = gs.reduce((t, g) => t + g.delta[seat(g)], 0) / 1000;
  const gg = gs.filter((g) => G.has(g.id) && G.get(g.id).deal);
  const luck = gg.reduce((t, g) => t + (G.get(g.id).deal[seat(g)] || 0) * 10, 0);
  const moneyGraded = gg.reduce((t, g) => t + g.delta[seat(g)], 0) / 1000;
  // phần "do cách đánh" của từng ván = tiền thật − kỳ vọng từ bài chia; biên độ 90% của tổng
  const resid = gg.map((g) => g.delta[seat(g)] / 1000 - (G.get(g.id).deal[seat(g)] || 0) * 10);
  const rm = resid.length ? resid.reduce((t, x) => t + x, 0) / resid.length : 0;
  const skillMargin = resid.length > 1 ? 1.645 * Math.sqrt(resid.reduce((t, x) => t + (x - rm) ** 2, 0) / (resid.length - 1)) * Math.sqrt(resid.length) : null;
  const perGame = [], mine = [];
  for (const g of gs) {
    const gr = G.get(g.id); if (!gr) continue;
    const ms = gr.moves.filter((m) => m.p === p);
    perGame.push({ s: ms.reduce((t, m) => t + m.lossCV, 0), c: ms.length });
    mine.push(...ms.map((m) => ({ ...m, id: g.id })));
  }
  const loss = mean(mine.map((m) => m.lossCV));
  const ci = bootCI(perGame);
  const cat = {};
  for (const m of mine) {
    const c = `${m.lead ? 'lead' : 'follow'}-${phase(m.n)}`;
    (cat[c] ||= []).push(m.lossCV);
    if (p !== BOT) (cats[c] ||= []).push(m.lossCV);
  }
  // mẫu lỗi: chọn loại nước X trong khi nên chọn loại Y (chỉ tính lỗi rõ ràng)
  const pat = {};
  for (const m of mine.filter(SIG)) {
    const k = `${kind(m.cands[m.chosen].m)}>${kind(m.cands[m.best].m)}`;
    (pat[k] ||= { n: 0, loss: 0 }); pat[k].n++; pat[k].loss += m.loss;
  }
  players[p] = {
    games: gs.length, wins: gs.filter((g) => g.winner === seat(g)).length, money: Math.round(money),
    graded: gg.length, luck: Math.round(luck), moneyGraded: Math.round(moneyGraded), skill: Math.round(moneyGraded - luck), skillMargin: skillMargin == null ? null : Math.round(skillMargin),
    moves: mine.length, lossPer: loss == null ? null : +(loss * 10).toFixed(2), ci: ci.map((x) => (x == null ? null : +(x * 10).toFixed(2))),
    perGame: perGame.length ? +((perGame.reduce((t, x) => t + x.s, 0) / perGame.length) * 10).toFixed(1) : null,
    sig: mine.filter(SIG).length, sigLoss: Math.round(mine.filter(SIG).reduce((t, m) => t + m.loss, 0) * 10),
    cats: Object.fromEntries(Object.entries(cat).map(([k, v]) => [k, { n: v.length, loss: +(mean(v) * 10).toFixed(2) }])),
    patterns: Object.entries(pat).map(([k, v]) => ({ k, n: v.n, loss: Math.round(v.loss * 10) })).sort((a, b) => b.loss - a.loss).slice(0, 8),
    // với Máy: số ván đánh hộ cho từng người thật
    ...(p === BOT ? { for: Object.fromEntries(PL.map((q) => [q, gs.filter((g) => g.assist && g.assist.some((s) => g.names0[s] === q)).length]).filter(([, n]) => n)) } : {}),
  };
}
const table = Object.fromEntries(Object.entries(cats).map(([k, v]) => [k, { n: v.length, loss: +(mean(v) * 10).toFixed(2) }]));

// ===== Gợi ý đối phó từng người (từ thói quen có khác bàn rõ ràng) =====
const TIP = {
  hold2: ['giữ 2 ở đầu và giữa ván nhiều hơn bàn', 'Lá lớn (Q–A) mình mở ra dễ lọt qua hơn.', 'giữ 2 ở đầu và giữa ván ít hơn bàn', 'Lá lớn mình mở ra dễ bị chặn bằng 2.'],
  hold2_late: ['giữ 2 tới cuối ván nhiều hơn bàn', 'Cuối ván, mở lá lớn để giữ vòng thường lọt; nhưng nhớ là họ vẫn còn 2.', 'giữ 2 cuối ván ít hơn bàn', 'Cuối ván họ dùng 2 ngay khi chặn được.'],
  ov2: ['đè 2 nhiều hơn bàn', 'Ra 2 nhỏ để thử thì dễ bị đè; giữ 2 lớn nhất cho lúc cần.', 'đè 2 ít hơn bàn', 'Ra 2 nhỏ thường lọt, dùng để giành vòng.'],
  break: ['tách bộ để chặn nhiều hơn bàn', 'Đừng trông vào việc họ ngại phá đôi, sảnh.', 'tách bộ để chặn ít hơn bàn', 'Mở lá rác vừa (9–J) khi họ còn nhiều bộ thường lọt.'],
  lead_combo: ['mở vòng bằng bộ nhiều hơn bàn', 'Giữ đôi, sảnh để chặn bộ của họ.', 'mở vòng bằng bộ ít hơn bàn', 'Họ hay mở lá đơn: giữ lá đơn vừa để chặn, giữ bộ cho lúc mình mở.'],
  lead_vs1: ['hay mở lá nhỏ khi đối thủ còn 1 lá', 'Khi mình còn 1 lá, cơ hội về cao hơn bình thường.', 'cẩn thận khi đối thủ còn 1 lá', 'Còn 1 lá thì đừng trông họ mở lá nhỏ.'],
};
const tips = {};
for (const p of PL) {
  const list = [];
  for (const [k, t] of Object.entries(TIP)) {
    const s = habits.situations[k]; if (!s) continue;
    const x = s.players[p], all = s.all;
    if (!x || x.n < 20 || x.p == null) continue;
    if (x.lo > all.p) list.push({ k, text: `${p} ${t[0]} (${Math.round(x.p * 100)}% so với ${Math.round(all.p * 100)}% cả bàn, ${x.n} lần).`, hint: t[1] });
    else if (x.hi < all.p) list.push({ k, text: `${p} ${t[2]} (${Math.round(x.p * 100)}% so với ${Math.round(all.p * 100)}% cả bàn, ${x.n} lần).`, hint: t[3] });
  }
  const tl = habits.tell[p];
  if (tl && tl.lo > 0.7) list.push({ k: 'tell', text: `${p} nghĩ lâu rồi mới bỏ lượt thì thường đang có bài chặn (trung vị ${tl.med_had.toFixed(1)} giây so với ${tl.med_none.toFixed(1)} giây khi không có).`, hint: 'Sau khi họ bỏ lượt chậm, đừng mở lá dễ bị chặn ngay ở cùng chất.' });
  tips[p] = list;
}

// ===== Từng ván (gọn) =====
const gameRows = games.map((g) => {
  const gr = G.get(g.id), ds = byGame.get(g.id) || [];
  const grade = {};
  if (gr) for (const m of gr.moves) grade[m.k] = [m.best, m.chosen, m.lossCV, m.loss, m.se, m.cands.map((c) => [c.m, c.ev])];
  return {
    id: g.id, t: g.t0, v: g.v, n: g.names, ...(g.names0 ? { n0: g.names0 } : {}), a: g.active, o: g.order, op: g.opener, h: g.hands0, d: g.delta, w: g.winner, i: g.instant ? 1 : 0,
    hg: g.hands0.map((h, s) => (g.active[s] && h && h.length ? GROUPS.findIndex((G) => handScore(h) <= G.max + 1e-9) : null)),
    dv: gr && gr.deal ? gr.deal : null,
    mv: ds.map((x) => [x.s, x.ch >= 0 ? x.legal[x.ch] : null, x.think, x.bot ? 2 : x.why === 'manual' ? 0 : 1]),
    gr: grade,
  };
});

// ===== Bài tập: lỗi rõ nhất của người được dạy =====
const puzzles = [];
for (const g of games) {
  const gr = G.get(g.id); if (!gr) continue;
  const ds = byGame.get(g.id) || [];
  for (const m of gr.moves) {
    if (m.p !== ME || !SIG(m) || m.loss < 1.5) continue;
    const d = ds.find((x) => x.k === m.k);
    puzzles.push({ id: g.id, k: m.k, h: d.h, tbl: d.tbl, opp: d.opp.map((o) => ({ p: g.names[o.s], n: o.n, out: o.out })), np: d.np, pub: d.pub.length,
      lead: d.lead, cands: m.cands.map((c) => [c.m, c.ev]), chosen: m.chosen, best: m.best, loss: m.loss, se: m.se });
  }
}
puzzles.sort((a, b) => b.loss - a.loss);

const profiles = buildProfiles({ games, decisions: D, grades, habits, players, me: ME });
// Nhóm bài (rất xấu → rất đẹp): tỉ lệ số tay và tỉ lệ thắng thật của cả bàn, theo số người trong ván
const handGroups = (() => {
  const n = GROUPS.map(() => 0), w = { 2: GROUPS.map(() => [0, 0]), 3: GROUPS.map(() => [0, 0]), 4: GROUPS.map(() => [0, 0]) };
  for (const g of games) { const np = g.active.filter(Boolean).length;
    for (let s = 0; s < 4; s++) if (g.active[s]) { const i = GROUPS.findIndex((G) => handScore(g.hands0[s]) <= G.max + 1e-9); n[i]++; if (w[np]) { w[np][i][1]++; if (g.winner === s) w[np][i][0]++; } } }
  const tot = n.reduce((a, b) => a + b, 0);
  return { groups: GROUPS.map((G, i) => ({ key: G.key, name: G.name, max: Number.isFinite(G.max) ? G.max : null, share: tot ? n[i] / tot : 0,
    win2: w[2][i][1] ? w[2][i][0] / w[2][i][1] : null, win3: w[3][i][1] ? w[3][i][0] / w[3][i][1] : null })) };
})();
const tells = buildTells(rj('out/tells.json'));
const by = (p) => model.by_player[p];
const results = {
  meta: { built: new Date().toISOString(), me: ME, games: games.length, graded: grades.length, moves: grades.reduce((t, g) => t + g.moves.length, 0),
    first: games[0].t0, last: games[games.length - 1].t0, cfg: grades[0] ? grades[0].stamp : null },
  players, table, tips, habits, arena, tactics, audit, calibration, profiles, tells, handGroups,
  // trọng số thói quen cho trang đánh thử (bot "Như X" và cách bot mạnh đoán bài từng người)
  bots: keepOld ? { feats: model.weights.feats, shared: prevW.shared, personal: prevW.personal, gate: gateInfo }
    : { feats: model.weights.feats, shared: model.weights.shared, personal: model.weights.personal, gate: gateInfo },
  accuracy: Object.fromEntries([...PL, 'Cả bàn'].map((p) => { const b = p === 'Cả bàn' ? model.overall : by(p); return [p, { n: b.n, random: b.random.top1, rule: b.rule.top1, shared: b.shared.top1, personal: b.personal.top1, gain: b.personal_vs_shared_ll }]; })),
  games: gameRows, puzzles: puzzles.slice(0, 80),
};
mkdirSync('docs/data', { recursive: true });
const key = process.env.COACH_KEY;
if (!key) { writeFileSync('out/results.json', JSON.stringify(results)); console.log('Không có COACH_KEY: chỉ ghi out/results.json (không mã hoá)'); }
else {
  const box = await seal(results, key);
  writeFileSync('docs/data/results.json', JSON.stringify(box));
  console.log(`Đã mã hoá: docs/data/results.json (${(JSON.stringify(box).length / 1e6).toFixed(2)} MB)`);
}
console.log(JSON.stringify({ meta: results.meta, players: Object.fromEntries(PL.map((p) => [p, { lossPer: players[p].lossPer, ci: players[p].ci, luck: players[p].luck, skill: players[p].skill, sig: players[p].sig }])), puzzles: puzzles.length }, null, 1));
