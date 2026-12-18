// Bộ thế bài cơ bản có đáp án rõ ràng. Mọi phiên bản bot phải giải đúng hết trước khi dùng để chấm.
// Lá viết dạng "8h" (h ♥, d ♦, c ♣, s ♠), hạng 3…10 J Q K A 2.
import { legalMoves } from '../src/sim/solver.mjs';
import { RuleEngine as RE } from '../engines/20261216a/engine.mjs';

const RK = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2'], SU = ['s', 'c', 'd', 'h'];
export const C = (t) => RK.indexOf(t.slice(0, -1)) * 4 + SU.indexOf(t.slice(-1));
export const Cs = (s) => s.trim().split(/\s+/).map(C).sort((a, b) => a - b);
export const label = (cards) => (cards ? cards.map((c) => RK[c >> 2] + '♠♣♦♥'[c & 3]).join(' ') : 'bỏ lượt');
export const keyOf = (cards) => (cards ? [...cards].sort((a, b) => a - b).join('.') : 'pass');

// Dựng một "dòng quyết định" giống dữ liệu thật: người ra quyết định là ghế 0, đối thủ ghế 1, 2…
function mk({ me, opp, pub = '', table = null, by = 1, out = [] }) {
  const h = Cs(me), tbl = table ? { ty: RE.classify(Cs(table)).type, c: Cs(table), by } : null;
  const legal = legalMoves(h, tbl ? RE.classify(tbl.c) : null).map((m) => m.cards);
  const pubCards = [...(pub ? Cs(pub) : []), ...(tbl ? tbl.c : [])];
  return {
    g: 'tactic', k: 0, s: 0, p: 'Tùng', np: opp.length + 1, lead: !tbl, tbl, must: null, h, pub: pubCards,
    opp: opp.map((n, i) => ({ s: i + 1, n, out: out.includes(i + 1) })),
    legal, canPass: !!tbl || legal.length === 0, ch: 0, forced: false, why: 'manual', think: 1000,
    played: [true, ...opp.map(() => true)], chain: { qc: 0, sc: 0, list: [] }, opens: 0, seats: [0, ...opp.map((_, i) => i + 1)],
  };
}

export const CASES = [
  {
    id: 'ket2-mo', title: 'Thế 8♥ A♥ 2♥ (bài tập của anh Tùng)',
    why: 'Mở A♥: bị đè bằng 2 thì đè lại bằng 2♥ rồi về 8♥; lọt thì 2♥ rồi về 8♥. Mở 8♥ cũng về được nếu đánh tiếp đúng (bị chặn thì 2♥ giành lại vòng, về bằng A♥). Mở 2♥ trước là dở: sau đó A♥ bị đè bằng 2 thì mất vòng, còn trơ 8♥.',
    d: mk({ me: '8h Ah 2h', opp: [10, 7], pub: '3s 3c 3d 4s 4c 5s 5c 6s 6c 6d 7s 7c 7d 9s 9c 10s 10c Js Jc' }),
    good: ['Ah', '8h'], bad: ['2h'],
  },
  {
    id: 'ket2-mo-2', title: 'Còn A♥ 2♥, được mở vòng',
    why: 'Mở A♥ mà bị đè bằng 2 thì không đè lại được (không về bằng 2), lọt thì còn trơ 2♥: kẹt. Phải đánh 2♥ trước rồi về bằng A♥.',
    d: mk({ me: 'Ah 2h', opp: [10, 7], pub: '3s 3c 3d 4s 4c 5s 5c 6s 6c 6d 7s 7c 7d 8h 9s 9c 10s 10c Js Jc' }),
    good: ['2h'], bad: ['Ah'],
  },
  {
    id: 'dem-bai', title: 'Đếm bài để về',
    why: 'A♠ và cả bốn lá 2 đã ra, K♠ không ai chặn được: đánh K♠ giữ vòng rồi về bằng 4♦.',
    d: mk({ me: 'Ks 4d', opp: [6], pub: 'As 2s 2c 2d 2h 3s 3c 3d 3h 5s 5c 6d' }),
    good: ['Ks'], bad: ['4d'],
  },
  {
    id: 'doi-thu-1-la-mo', title: 'Đối thủ còn 1 lá: mở bằng đôi',
    why: 'Đối thủ chỉ còn 1 lá nên không chặn được đôi. Mở lá đơn thì họ có thể chặn bằng chính lá cuối và về.',
    d: mk({ me: '5c 9d 9h 6s', opp: [1], pub: '3s 3c 4s 4c 7s 7c 8s 8c 10s 10c' }),
    good: ['9d 9h'], bad: ['5c', '6s'],
  },
  {
    id: 'doi-thu-1-la-don', title: 'Đối thủ còn 1 lá, chỉ có lá đơn: mở lá lớn nhất',
    why: 'Lá nhỏ dễ bị chặn bằng lá cuối của đối thủ; K♥ chỉ thua A♥ hoặc lá 2.',
    d: mk({ me: '4c 9s Kh', opp: [1], pub: '3s 3c 5s 5c 6s 6c 7s 7c 8d 8h' }),
    good: ['Kh'], bad: ['4c'],
  },
  {
    id: 'phai-chan', title: 'Chủ bàn còn 1 lá: phải chặn',
    why: 'Bỏ lượt thì đối thủ mở lá cuối và về. Chặn bằng 7♠ thì giữ được vòng.',
    d: mk({ me: '7s 3d 9c Qh', opp: [1], table: '5s', by: 1, pub: '3s 3c 4s 4c 6c 6d' }),
    good: ['7s'], bad: ['pass'],
  },
  {
    id: 'khong-phi-2', title: 'Đầu ván: chặn bằng lá rác, không phí 2',
    why: '6♦ hay A♦ đều là lá rác chặn được 4♦ (6♦ thường tốt hơn vì giữ A♦ làm lá chặn sau). Dùng 2♣ là phí.',
    d: mk({ me: '3c 4s 6d 8s 8c 9h 10h Jh Qs Kc Ad 2c', opp: [12], table: '4d', by: 1, pub: '' }),
    good: ['6d', 'Ad'], bad: ['2c'],
  },
  {
    id: 'ket2-chan', title: 'Tự kẹt 2 khi chặn',
    why: 'Chặn bằng 9♣ thì còn trơ 2♦, thắng vòng cũng không về được (không về bằng 2). Chặn bằng 2♦ (2♥ đã ra) rồi về bằng 9♣.',
    d: mk({ me: '9c 2d', opp: [8], table: '8c', by: 1, pub: '2h 3s 3c 4s 4c 5s 5c' }),
    good: ['2d'], bad: ['9c'],
  },
  {
    id: 'chat-2', title: 'Chặt 2 bằng tứ quý',
    why: 'Chặt được 5 cây ngay và giành vòng.',
    d: mk({ me: '7s 7c 7d 7h 4s Jd', opp: [9], table: '2s', by: 1, pub: '3s 3c 4c 5c' }),
    good: ['7s 7c 7d 7h'], bad: ['pass'],
  },
  {
    id: 'thu-tu-ve', title: 'Thứ tự về: 2 trước, đôi sau',
    why: '2♦ 2♥ đã ra, 2♣ gần như không ai chặn được: đánh 2♣ rồi về bằng đôi 5. Mở đôi trước mà bị chặn thì còn trơ 2♣, kẹt.',
    d: mk({ me: '2c 5d 5h', opp: [5], pub: '2d 2h 3s 3c 4s 4c 6s 6c' }),
    good: ['2c'], bad: ['5d 5h'],
  },
  {
    id: 'ket2-hai-la', title: 'Còn J♣ và hai lá 2: đánh 2 trước',
    why: 'Mở J♣ mà bị chặn thì còn trơ hai lá 2, không về được và bị thối 2. Đánh 2 (hoặc đôi 2) trước, về bằng J♣.',
    d: mk({ me: 'Jc 2s 2d', opp: [6], pub: '2h 3s 3c 4s 4c 5s 5c' }),
    good: ['2s 2d', '2d', '2s'], bad: ['Jc'],
  },
  {
    id: 'ket2-ba-la', title: 'Còn 7♠ và hai lá 2 đỏ đen: không mở 7♠',
    why: 'Lá không phải 2 duy nhất phải để về cuối.',
    d: mk({ me: '7s 2c 2h', opp: [9], pub: '3s 3c 4s 4c' }),
    good: ['2c 2h', '2c', '2h'], bad: ['7s'],
  },
];
