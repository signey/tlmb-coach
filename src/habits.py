"""Thói quen từng người trong các tình huống khó, kèm khoảng tin cậy 90%.

Khoảng tin cậy của tỉ lệ: Beta(1+k, 1+n−k) (chưa có dữ liệu thì rộng 0–100%).
Khoảng tin cậy của AUC thời gian nghĩ: bootstrap 1000 lần.
Cách chạy: python3 src/habits.py → out/habits.json
"""
import json
import sys

import numpy as np
from scipy.stats import beta

sys.path.insert(0, 'src')
from features import TWO, ACE, R, combo_cards, load_decisions, real  # noqa: E402

PLAYERS = ['Tùng', 'Việt', 'VA', 'Duy']


def rate(k, n):
    if n == 0:
        return {'k': 0, 'n': 0, 'p': None, 'lo': 0.0, 'hi': 1.0}
    return {'k': int(k), 'n': int(n), 'p': k / n, 'lo': float(beta.ppf(0.05, 1 + k, 1 + n - k)), 'hi': float(beta.ppf(0.95, 1 + k, 1 + n - k))}


def auc(pos, neg):
    """Xác suất một lần 'bỏ lượt khi có bài' nghĩ lâu hơn một lần 'bỏ lượt khi không có bài'."""
    if not pos or not neg:
        return None
    a, b = np.array(pos), np.array(neg)
    allv = np.concatenate([a, b])
    ranks = allv.argsort().argsort() + 1.0
    return float((ranks[:len(a)].sum() - len(a) * (len(a) + 1) / 2) / (len(a) * len(b)))


def auc_ci(pos, neg, n=1000, seed=3):
    if len(pos) < 5 or len(neg) < 5:
        return None, None
    rng = np.random.default_rng(seed)
    a, b = np.array(pos), np.array(neg)
    v = [auc(list(a[rng.integers(0, len(a), len(a))]), list(b[rng.integers(0, len(b), len(b))])) for _ in range(n)]
    return float(np.percentile(v, 5)), float(np.percentile(v, 95))


def situations(d):
    """Gắn các nhãn tình huống cho một quyết định. Trả về list (tên, 'act'/'pass'/None)."""
    out = []
    t, legal, hand = d['tbl'], d['legal'], d['h']
    inc = combo_cards(hand)
    chose = d['legal'][d['ch']] if d['ch'] >= 0 else None
    opp_min = min((o['n'] for o in d['opp']), default=13)
    if t and t['ty'] == 'single' and legal:
        top = max(t['c'])
        sing = [c for c in legal if len(c) == 1 and not TWO(c[0])]
        tw = [c for c in legal if len(c) == 1 and TWO(c[0])]
        quad = any(len(c) >= 4 for c in legal)
        if TWO(top):
            if tw and not quad:
                out.append(('ov2', 'pass' if chose is None else 'act' if len(chose) == 1 and TWO(chose[0]) else None))
        elif not sing and tw:
            name = 'hold2_late' if opp_min <= 4 else 'hold2'
            out.append((name, 'pass' if chose is None else 'act' if len(chose) == 1 and TWO(chose[0]) else None))
        elif sing and all(c[0] in inc for c in sing):
            out.append(('break', 'pass' if chose is None else 'act' if len(chose) == 1 and not TWO(chose[0]) else None))
        if sing and any(c[0] not in inc for c in sing) and chose is None:
            out.append(('pass_free', 'pass'))  # có lá rác chặn được mà vẫn bỏ
        elif sing and any(c[0] not in inc for c in sing):
            out.append(('pass_free', 'act'))
    if d['lead'] and legal and len(hand) >= 8:
        combos = [c for c in legal if len(c) >= 2 and not any(TWO(z) for z in c)]
        junk = [c for c in legal if len(c) == 1 and c[0] not in inc and not TWO(c[0])]
        if combos and junk:
            out.append(('lead_combo', 'act' if chose and len(chose) >= 2 else 'pass' if chose and len(chose) == 1 else None))
    if d['lead'] and legal and opp_min == 1:
        sing = [c for c in legal if len(c) == 1]
        if sing and any(len(c) >= 2 for c in legal) is not None:
            # đối thủ còn 1 lá: mở lá đơn không phải lá đơn lớn nhất của mình = để đối thủ dễ về
            hi = max(c[0] for c in sing)
            if chose and len(chose) == 1:
                out.append(('lead_vs1', 'act' if chose[0] != hi else 'pass'))
            elif chose:
                out.append(('lead_vs1', 'pass'))
    return out


LABEL = {
    'hold2': ('Giữ 2 (đầu/giữa ván)', 'Bàn là lá đơn, chỉ chặn được bằng 2, mọi đối thủ còn ≥5 lá', 'pass', 'tỉ lệ bỏ lượt (giữ 2)'),
    'hold2_late': ('Giữ 2 (cuối ván)', 'Như trên nhưng có đối thủ còn ≤4 lá', 'pass', 'tỉ lệ bỏ lượt (giữ 2)'),
    'ov2': ('Đè 2', 'Đối thủ ra 2, mình có 2 lớn hơn (không có tứ quý)', 'act', 'tỉ lệ đè'),
    'break': ('Tách bộ để chặn', 'Chỉ chặn được bằng lá đang nằm trong đôi/sảnh', 'act', 'tỉ lệ tách bộ'),
    'pass_free': ('Bỏ lượt dù có rác chặn được', 'Có lá rác (không thuộc bộ nào) chặn được', 'pass', 'tỉ lệ bỏ lượt'),
    'lead_combo': ('Mở vòng bằng bộ', 'Còn ≥8 lá, vừa có bộ vừa có rác', 'act', 'tỉ lệ mở bằng bộ'),
    'lead_vs1': ('Mở lá nhỏ khi đối thủ còn 1 lá', 'Mình mở vòng, có đối thủ còn 1 lá, mình mở lá đơn', 'act', 'tỉ lệ mở lá đơn không phải lá lớn nhất'),
}


def main():
    D = [d for d in load_decisions() if real(d) and d['p'] in PLAYERS]
    hab = {k: {p: [0, 0] for p in PLAYERS} for k in LABEL}
    pos, neg = {p: [] for p in PLAYERS}, {p: [] for p in PLAYERS}
    for d in D:
        for name, ch in situations(d):
            if ch is None:
                continue
            want = LABEL[name][2]
            hab[name][d['p']][1] += 1
            hab[name][d['p']][0] += ch == want
    # thời gian nghĩ trước khi bỏ lượt (bàn là lá đơn không phải 2), gồm cả lượt không có bài
    for d in load_decisions():
        if d['ch'] != -1 or d['why'] != 'manual' or not d['tbl'] or d['tbl']['ty'] != 'single' or TWO(max(d['tbl']['c'])) or d['think'] is None:
            continue
        if d['think'] > 30000:
            continue
        (pos if d['legal'] else neg)[d['p']].append(d['think'] / 1000)
    res = {'situations': {}, 'tell': {}}
    for k, (title, desc, want, what) in LABEL.items():
        rows = {p: rate(*hab[k][p]) for p in PLAYERS}
        tot = [sum(hab[k][p][0] for p in PLAYERS), sum(hab[k][p][1] for p in PLAYERS)]
        res['situations'][k] = {'title': title, 'desc': desc, 'what': what, 'players': rows, 'all': rate(*tot)}
    for p in PLAYERS:
        lo, hi = auc_ci(pos[p], neg[p])
        res['tell'][p] = {'auc': auc(pos[p], neg[p]), 'lo': lo, 'hi': hi, 'n_had': len(pos[p]), 'n_none': len(neg[p]),
                          'med_had': float(np.median(pos[p])) if pos[p] else None, 'med_none': float(np.median(neg[p])) if neg[p] else None,
                          'fast_had': rate(sum(x < 2 for x in pos[p]), len(pos[p])), 'slow_had': rate(sum(x >= 3 for x in pos[p]), sum(x >= 3 for x in pos[p] + neg[p]))}
    json.dump(res, open('out/habits.json', 'w'), ensure_ascii=False, indent=1)
    for k, v in res['situations'].items():
        print(v['title'], {p: (round(x['p'] * 100) if x['p'] is not None else None, x['n']) for p, x in v['players'].items()})
    for p, v in res['tell'].items():
        print(p, v['auc'] and round(v['auc'], 3), v['lo'] and round(v['lo'], 3), v['hi'] and round(v['hi'], 3), v['n_had'], v['n_none'], v['med_had'], v['med_none'], round(v['slow_had']['p'] or 0, 2))


if __name__ == '__main__':
    main()
