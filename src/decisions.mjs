// Dựng bảng quyết định: mỗi lượt đi của mỗi ván thành một dòng, chứa đúng những gì người chơi biết lúc đó
// (bài mình, bài đã ra, số lá từng đối thủ, ai đã bỏ vòng này) cộng với các nước hợp lệ, nước đã chọn và thời gian nghĩ.
// Bài ẩn của đối thủ (hidden) cũng được ghi lại để chấm sau này, nhưng tách riêng khỏi phần "người chơi biết".
import { engineFor, replay } from './replay.mjs';

export const NAMES = ['Tùng', 'Việt', 'VA', 'Duy'];
export const gameId = (room, no) => `${room}/${String(no).padStart(4, '0')}`;
const sorted = (a) => [...a].sort((x, y) => x - y);

export async function decisionsOf(room, rec) {
  const { E } = await engineFor(rec.v);
  const id = gameId(room, rec.no), np = rec.active.filter(Boolean).length;
  const out = [], seen = [];
  let prevT = null;
  const res = replay(E, rec, (sm, m, k) => {
    const g = sm.game, s = m.s, t = g.table;
    const legal = sm.movesFor(s).map((x) => sorted(x.cards));
    const lead = !t;
    const canPass = !lead || legal.length === 0;
    let ch = -1;
    if (m.k !== 'x') {
      const key = sorted(m.c).join(',');
      ch = legal.findIndex((c) => c.join(',') === key);
    }
    // đối thủ theo đúng thứ tự đi sau mình
    const opp = [];
    for (let i = 1, cur = s; i < 4; i++) {
      cur = sm.nextActive(cur);
      if (cur === s || opp.some((o) => o.s === cur)) break;
      opp.push({ s: cur, n: g.hands[cur].length, out: g.passed.includes(cur) });
    }
    out.push({
      g: id, k, s, p: (rec.names || NAMES)[s], np, v: rec.v,
      r: g.round || 1, lead,
      tbl: t ? { ty: t.combo.type, c: sorted(t.combo.cards), by: t.seat } : null,
      must: g.mustInclude != null ? g.mustInclude : null,
      h: sorted(g.hands[s]),
      opp,
      pub: sorted(seen),
      legal, canPass, ch,
      forced: legal.length + (canPass ? 1 : 0) <= 1,
      think: prevT == null ? null : m.t - prevT,
      // b: nước máy đánh hộ (game từ bản 20261220a) → 'bot': không tính là quyết định của người, không dùng để học thói quen
      why: m.b ? 'bot' : m.k === 'x' ? m.why || 'manual' : m.auto ? 'auto' : 'manual',
      hidden: Object.fromEntries(opp.map((o) => [o.s, sorted(g.hands[o.s])])),
      // để mô phỏng tính tiền đúng: ai đã đánh lá nào (cóng), chuỗi chặt trong vòng, số lần nhường mở vòng
      played: [s, ...opp.map((o) => o.s)].map((i) => !!g.playedAny[i]),
      chain: { qc: g.quadChain || 0, sc: g.straightChain || 0, list: (g.chainIdx || []).map((i) => ({ a: g.chops[i].amount / 10000, to: g.chops[i].to != null ? g.chops[i].to : g.chops[i].by })) },
      opens: g.openPasses || 0,
      seats: [s, ...opp.map((o) => o.s)],
    });
    if (m.k !== 'x') seen.push(...m.c);
    prevT = m.t;
  });
  if (!res.ok) throw new Error(`${id}: ${res.err}`);
  const delta = rec.result.delta;
  for (const d of out) { d.res = delta[d.s]; d.win = rec.result.winner === d.s; }
  return { id, np, delta, winner: rec.result.winner, instant: !!(rec.result && rec.result.instant), decisions: out };
}
