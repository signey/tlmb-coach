// Gom out/tells.json thành các mục dễ đọc cho tab "Đọc bài".
// Mỗi mục: tiêu đề, kết luận (số lấy từ dữ liệu, cập nhật hằng đêm) và bảng "thực tế / chỉ đếm bài" theo từng người.
const PL = ['Tùng', 'Việt', 'VA', 'Duy'];
const pc = (v) => (v == null ? '—' : `${Math.round(v * 100)}%`);
const sec = (ms) => (ms == null ? '—' : `${(ms / 1000).toFixed(1).replace('.', ',')} giây`);

export function buildTells(T) {
  if (!T) return null;
  const get = (ev, ctx, prop, who = 'Tất cả') => T.rows.find((r) => r.ev === ev && r.ctx === ctx && r.prop === prop && r.who === who) || null;
  const line = (label, ev, ctx, prop) => ({ label, cells: ['Tất cả', ...PL].map((w) => { const r = get(ev, ctx, prop, w); return r ? { real: r.real, count: r.count, n: r.n, z: r.z } : null; }) });
  const eq = (who, ctx) => T.equiv.find((e) => e.who === who && e.ctx === ctx) || null;
  const A = (ev, ctx, prop) => get(ev, ctx, prop) || { real: null, count: null };

  const S = [];
  // 1. bỏ lượt nhanh / chậm
  {
    const f = A('bỏ lượt', 'nghĩ nhanh', 'beat'), l = A('bỏ lượt', 'nghĩ lâu', 'beat'), fd = A('bỏ lượt', 'nghĩ nhanh · đầu', 'beat'), ld = A('bỏ lượt', 'nghĩ lâu · đầu', 'beat');
    const th = T.think;
    S.push({
      id: 'pass-speed', h: 'Bỏ lượt nhanh hay chậm',
      take: `Bỏ lượt dưới 1,5 giây thì chỉ ${pc(f.real)} số lần người đó thực ra chặn được (nếu chỉ đếm bài thì đoán ${pc(f.count)}). Nghĩ quá 3 giây rồi mới bỏ thì ${pc(l.real)}. Đầu ván: nhanh ${pc(fd.real)}, lâu ${pc(ld.real)}. `
        + `Thời gian nghĩ trung vị khi không có bài: ${sec(th['Tất cả'].none)}; khi có bài mà vẫn bỏ: ${sec(th['Tất cả'].hold)}.`,
      note: PL.map((p) => `${p}: không có bài ${sec(th[p] && th[p].none)}, có bài mà bỏ ${sec(th[p] && th[p].hold)}`).join(' · '),
      prop: 'thực ra chặn được',
      rows: [
        line('Nhanh (<1,5 giây) · đầu ván', 'bỏ lượt', 'nghĩ nhanh · đầu', 'beat'), line('Lâu (>3 giây) · đầu ván', 'bỏ lượt', 'nghĩ lâu · đầu', 'beat'),
        line('Nhanh · giữa ván', 'bỏ lượt', 'nghĩ nhanh · giữa', 'beat'), line('Lâu · giữa ván', 'bỏ lượt', 'nghĩ lâu · giữa', 'beat'),
        line('Nhanh · cuối ván', 'bỏ lượt', 'nghĩ nhanh · cuối', 'beat'), line('Lâu · cuối ván', 'bỏ lượt', 'nghĩ lâu · cuối', 'beat'),
      ],
    });
  }
  // 2. bỏ lượt theo giai đoạn
  {
    const e = A('bỏ lượt', 'giai đoạn đầu', 'beat'), c = A('bỏ lượt', 'giai đoạn cuối', 'beat'), e2 = A('bỏ lượt', 'giai đoạn đầu', 'two');
    S.push({
      id: 'pass-stage', h: 'Bỏ lượt đầu ván và cuối ván',
      take: `Đầu ván (còn ≥9 lá) bỏ lượt thì ${pc(e.real)} số lần thực ra chặn được, phần lớn vì chỉ còn 2 hoặc phải phá bộ. Cuối ván (≤5 lá) bỏ lượt thì chỉ ${pc(c.real)}: gần như chắc là không có bài. `
        + `Người bỏ lượt cũng ít giữ 2 hơn bình thường (đầu ván ${pc(e2.real)} so với đếm bài ${pc(e2.count)}): ai còn 2 thì thường đã đè.`,
      rows: [
        line('Đầu ván · thực ra chặn được', 'bỏ lượt', 'giai đoạn đầu', 'beat'), line('Đầu ván · chặn được không cần 2', 'bỏ lượt', 'giai đoạn đầu', 'beatNo2'), line('Đầu ván · còn giữ 2', 'bỏ lượt', 'giai đoạn đầu', 'two'),
        line('Giữa ván · thực ra chặn được', 'bỏ lượt', 'giai đoạn giữa', 'beat'), line('Giữa ván · còn giữ 2', 'bỏ lượt', 'giai đoạn giữa', 'two'),
        line('Cuối ván · thực ra chặn được', 'bỏ lượt', 'giai đoạn cuối', 'beat'), line('Cuối ván · còn giữ 2', 'bỏ lượt', 'giai đoạn cuối', 'two'),
      ],
    });
  }
  // 3. bỏ lượt khi chủ bàn sắp về
  {
    const r = A('bỏ lượt', 'chủ bàn còn ≤3 lá', 'beat'), t = A('bỏ lượt', 'chủ bàn còn ≤3 lá', 'two');
    S.push({
      id: 'pass-owner', h: 'Bỏ lượt khi chủ bàn còn ≤3 lá',
      take: `Lúc người đánh ra bộ trên bàn sắp về, không ai nhường: ai bỏ lượt thì ${pc(1 - r.real)} là thật sự không chặn được, kể cả bằng 2 (chỉ ${pc(t.real)} còn giữ 2, đếm bài đoán ${pc(t.count)}). Họ bỏ lượt = coi như không có gì để chặn bộ đó.`,
      rows: [line('Thực ra chặn được', 'bỏ lượt', 'chủ bàn còn ≤3 lá', 'beat'), line('Còn giữ 2', 'bỏ lượt', 'chủ bàn còn ≤3 lá', 'two')],
    });
  }
  // 4. theo loại bộ trên bàn
  {
    const s1 = A('bỏ lượt', 'bàn: lá đơn', 'beatNo2'), p1 = A('bỏ lượt', 'bàn: đôi', 'beatNo2'), t2 = A('bỏ lượt', 'bàn: lá 2', 'beat');
    S.push({
      id: 'pass-type', h: 'Bỏ lượt theo loại bộ trên bàn',
      take: `Bỏ lượt lá đơn: chỉ ${pc(s1.real)} có lá thường chặn được (đếm bài ${pc(s1.count)}). Bỏ lượt đôi: ${pc(p1.real)} có đôi thường chặn được (đếm bài ${pc(p1.count)}), tức gần như hết đôi to hơn. Bỏ lượt lá 2: ${pc(t2.real)} có 2 to hơn hoặc tứ quý mà vẫn để.`,
      rows: [
        line('Lá đơn · chặn được không cần 2', 'bỏ lượt', 'bàn: lá đơn', 'beatNo2'), line('Lá đơn · còn giữ 2', 'bỏ lượt', 'bàn: lá đơn', 'two'),
        line('Đôi · chặn được không cần 2', 'bỏ lượt', 'bàn: đôi', 'beatNo2'), line('Lá 2 · thực ra chặn được', 'bỏ lượt', 'bàn: lá 2', 'beat'),
      ],
    });
  }
  // 5. mở vòng bằng lá đơn
  {
    const h = A('đánh lá đơn chưa phải to nhất chất', 'mở vòng', 'higher'), b = A('đánh lá đơn chưa phải to nhất chất', 'mở vòng', 'below');
    const j = A('mở vòng lá đơn', 'lá 3–8 · đầu', 'lowerJunk'), jc = A('mở vòng lá đơn', 'lá 3–8 · cuối', 'lowerJunk');
    S.push({
      id: 'lead-single', h: 'Mở vòng bằng lá đơn X',
      take: `Mở lá X (chưa phải lá to nhất còn lại của chất): ${pc(h.real)} số lần người đó còn lá to hơn cùng chất (đếm bài ${pc(h.count)}), nhưng chỉ ${pc(b.real)} giữ lá ngay dưới X (đếm bài ${pc(b.count)}). Tức là họ mở từ dưới lên: lá ngay dưới X gần như chắc nằm ở tay người khác. `
        + `Đầu ván người ta thường mở lá lẻ nhỏ nhất: mở lá 3–8 thì chỉ ${pc(j.real)} còn lá lẻ nhỏ hơn (đếm bài ${pc(j.count)}). Cuối ván thì thói quen này mất (${pc(jc.real)} so với ${pc(jc.count)}).`,
      rows: [
        line('Còn lá cùng chất to hơn', 'đánh lá đơn chưa phải to nhất chất', 'mở vòng', 'higher'), line('Giữ lá ngay dưới X', 'đánh lá đơn chưa phải to nhất chất', 'mở vòng', 'below'),
        line('Mở lá 3–8 đầu ván · còn lá lẻ nhỏ hơn', 'mở vòng lá đơn', 'lá 3–8 · đầu', 'lowerJunk'), line('Mở lá 3–8 giữa ván · còn lá lẻ nhỏ hơn', 'mở vòng lá đơn', 'lá 3–8 · giữa', 'lowerJunk'),
      ],
    });
  }
  // 6. chặn sát hay nhảy cóc
  {
    const j3 = A('chặn lá đơn', 'nhảy ≥3 lá', 'between'), j1 = A('chặn lá đơn', 'nhảy 1–2 lá', 'between'), cb = A('đánh lá đơn chưa phải to nhất chất', 'chặn', 'below');
    S.push({
      id: 'jump', h: 'Chặn lá đơn: chặn sát hay nhảy cóc',
      take: `Chặn bằng lá cao vọt (bỏ qua ≥3 lá chưa ra) thì chỉ ${pc(j3.real)} số lần người đó có lá rẻ hơn mà vẫn chặn được (đếm bài ${pc(j3.count)}); nhảy 1–2 lá: ${pc(j1.real)} (đếm bài ${pc(j1.count)}). Nhảy cóc phần lớn là vì không có lá ở giữa, không phải để lừa. Chặn bằng lá X thì cũng ít khi giữ lá ngay dưới X (${pc(cb.real)} so với ${pc(cb.count)}).`,
      rows: [line('Nhảy 1–2 lá · có lá rẻ hơn', 'chặn lá đơn', 'nhảy 1–2 lá', 'between'), line('Nhảy ≥3 lá · có lá rẻ hơn', 'chặn lá đơn', 'nhảy ≥3 lá', 'between'), line('Chặn bằng X · giữ lá ngay dưới X', 'đánh lá đơn chưa phải to nhất chất', 'chặn', 'below')],
    });
  }
  // 7. đè 2
  {
    const b = A('đè 2 lên lá đơn', 'lá nhỏ (≤J)', 'between'), c = A('đè 2 lên lá đơn', 'lá nhỏ (≤J)', 'close'), t = A('đè 2 lên lá đơn', 'lá nhỏ (≤J)', 'two');
    S.push({
      id: 'two-on-low', h: 'Đè 2 lên lá nhỏ (≤J)',
      take: `Ai đè 2 lên lá nhỏ thì chỉ ${pc(b.real)} số lần có lá thường cùng chất để chặn (đếm bài ${pc(b.count)}): đè 2 thường vì không còn cách nào khác, hoặc lá kia nằm trong bộ. Bài còn lại của họ gọn hơn mức bình thường (còn ≤2 lượt là về: ${pc(c.real)} so với ${pc(c.count)}). Còn giữ thêm 2 hay không thì không đoán được (${pc(t.real)} so với ${pc(t.count)}).`,
      rows: [line('Có lá thường chặn được', 'đè 2 lên lá đơn', 'lá nhỏ (≤J)', 'between'), line('Còn ≤2 lượt là về', 'đè 2 lên lá đơn', 'lá nhỏ (≤J)', 'close'), line('Còn giữ 2', 'đè 2 lên lá đơn', 'lá nhỏ (≤J)', 'two')],
    });
  }
  // 8. đánh lá to nhất chất / hai lá liền nhau
  {
    const cb = A('đánh lá to nhất chất (10–A)', 'chặn', 'below'), all = eq('Tất cả', 'chặn · hai lá to nhất chất'), far = eq('Tất cả', 'cách xa');
    const eqLine = (label, ctx) => ({ label, cells: ['Tất cả', ...PL].map((w) => { const e = eq(w, ctx); return e ? { real: e.rate, count: null, n: e.n } : null; }) });
    S.push({
      id: 'boss', h: 'Hai lá liền nhau (ví dụ K♥ A♥): đánh lá nào trước',
      take: `Khi cầm hai lá cùng chất liền nhau mà đều là lá to nhất còn lại, lúc chặn có ${pc(all && all.rate)} số lần người ta đánh lá to hơn trước. Hai lá cùng chất cách xa nhau (ở giữa còn lá chưa ra) thì chỉ ${pc(far && far.rate)} đánh lá to. `
        + `Hệ quả: thấy ai đánh lá to nhất chất, khả năng họ còn lá liền dưới là ${pc(cb.real)}, đúng bằng đếm bài (${pc(cb.count)}). Mẹo này đủ để không ai đọc được, nhưng cũng không làm ai đoán sai.`,
      prop: '% đánh lá to hơn',
      rows: [eqLine('Chặn · hai lá to nhất chất', 'chặn · hai lá to nhất chất'), eqLine('Mở vòng · hai lá to nhất chất', 'mở vòng · hai lá to nhất chất'), eqLine('Chặn · lá thường', 'chặn · lá thường'), eqLine('Mở vòng · lá thường', 'mở vòng · lá thường'), eqLine('Hai lá cách xa (so sánh)', 'cách xa'),
        line('Đánh lá to nhất chất · còn giữ lá liền dưới', 'đánh lá to nhất chất (10–A)', 'chặn', 'below')],
    });
  }
  // 9. mở vòng bằng gì
  {
    const t2 = A('mở vòng', 'lá 2', 'close'), t2t = A('mở vòng', 'lá 2', 'two'), lo = A('mở vòng', 'lá đơn nhỏ (3–8)', 'two'), hi = A('mở vòng', 'lá đơn to (Q–A)', 'pair');
    S.push({
      id: 'lead-what', h: 'Mở vòng bằng gì thì đang cầm gì',
      take: `Mở vòng bằng 2: ${pc(t2.real)} số lần chỉ còn ≤2 lượt là về (đếm bài ${pc(t2.count)}) và gần như hết 2 (${pc(t2t.real)} so với ${pc(t2t.count)}). Mở lá đơn nhỏ: ${pc(lo.real)} còn giữ 2 (đếm bài ${pc(lo.count)}), vì người có 2 mới dám mở lá rác. Mở lá đơn to (Q–A): ${pc(hi.real)} còn đôi (đếm bài ${pc(hi.count)}).`,
      rows: [
        line('Mở 2 · còn ≤2 lượt là về', 'mở vòng', 'lá 2', 'close'), line('Mở 2 · còn giữ 2', 'mở vòng', 'lá 2', 'two'), line('Mở lá nhỏ 3–8 · còn giữ 2', 'mở vòng', 'lá đơn nhỏ (3–8)', 'two'),
        line('Mở lá to Q–A · còn đôi', 'mở vòng', 'lá đơn to (Q–A)', 'pair'), line('Mở lá to Q–A · còn ≤2 lượt là về', 'mở vòng', 'lá đơn to (Q–A)', 'close'), line('Mở đôi · còn ≤2 lượt là về', 'mở vòng', 'đôi', 'close'),
      ],
    });
  }
  // 10. cuối ván
  {
    const l = A('còn 1 lá', 'sau khi mở vòng', 'oBeat'), ll = A('còn 1 lá', 'sau khi mở vòng', 'lastLow'), bh = A('còn 1 lá', 'sau khi chặn', 'lastHigh'), p2 = A('còn 2 lá', 'mọi lúc', 'isPair');
    S.push({
      id: 'endgame', h: 'Cuối ván: còn 1–2 lá',
      take: `Ai mở vòng xong còn 1 lá thì lá cuối thường yếu: ${pc(ll.real)} là lá 3–8 (đếm bài ${pc(ll.count)}), người đi sau chặn được ${pc(l.real)} (đếm bài ${pc(l.count)}). Họ đánh lá mạnh để giữ vòng, để lại lá yếu. Ngược lại, chặn xong còn 1 lá thì lá cuối thường mạnh: ${pc(bh.real)} là Q–A (đếm bài ${pc(bh.count)}). Không ai để 2 làm lá cuối. Còn 2 lá thì rất hiếm khi là một đôi (${pc(p2.real)}).`,
      rows: [
        line('Mở vòng xong còn 1 lá · người sau chặn được', 'còn 1 lá', 'sau khi mở vòng', 'oBeat'), line('Mở vòng xong còn 1 lá · lá cuối 3–8', 'còn 1 lá', 'sau khi mở vòng', 'lastLow'),
        line('Chặn xong còn 1 lá · lá cuối Q–A', 'còn 1 lá', 'sau khi chặn', 'lastHigh'), line('Còn 2 lá · là một đôi', 'còn 2 lá', 'mọi lúc', 'isPair'), line('Còn 2 lá · còn giữ 2', 'còn 2 lá', 'mọi lúc', 'lastTwo'),
      ],
    });
  }

  // ---- độ lộ qua tốc độ bỏ lượt: nhanh vs lâu ----
  const speed = ['Tất cả', ...PL].map((w) => { const f = get('bỏ lượt', 'nghĩ nhanh', 'beat', w), l = get('bỏ lượt', 'nghĩ lâu', 'beat', w); return { who: w, fast: f && f.real, slow: l && l.real, gap: f && l ? +(l.real - f.real).toFixed(3) : null }; });
  // ---- từng người: chỗ người đó khác hẳn ba người kia (đọc dễ hơn hoặc khó hơn) ----
  const per = Object.fromEntries(PL.map((p) => [p, []]));
  for (const s of S) for (const r of s.rows) {
    if (r.cells[0] && r.cells[0].count == null) continue;
    for (let i = 0; i < PL.length; i++) {
      const me = r.cells[i + 1]; if (!me || me.n < 60) continue;
      const others = PL.map((_, j) => r.cells[j + 1]).filter((c, j) => j !== i && c && c.n >= 30);
      if (others.length < 2) continue;
      const od = others.reduce((t, c) => t + (c.real - c.count) * c.n, 0) / others.reduce((t, c) => t + c.n, 0);
      const md = me.real - me.count;
      const seMe = me.z ? Math.abs(md / me.z) : 0.05;
      const z = (md - od) / Math.max(seMe, 0.01);
      if (Math.abs(md - od) >= 0.06 && Math.abs(z) >= 2.5) {
        const oReal = others.reduce((t, c) => t + c.real * c.n, 0) / others.reduce((t, c) => t + c.n, 0);
        per[PL[i]].push({ sec: s.h, label: r.label, real: me.real, count: me.count, others: +oReal.toFixed(3), n: me.n, gap: +(md - od).toFixed(3) });
      }
    }
  }
  for (const p of PL) per[p].sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap));
  return { sections: S, per, speed, samples: T.samples, events: T.events };
}
