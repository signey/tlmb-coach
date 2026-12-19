"""Đặc trưng cho từng lựa chọn của một quyết định (mô hình lựa chọn rời rạc).

Mỗi quyết định thật (không bị ép, người tự bấm) có các lựa chọn = các nước hợp lệ (+ bỏ lượt nếu được).
Mỗi lựa chọn được mô tả bằng một vector đặc trưng; mô hình học trọng số để giải thích người đó chọn gì.

Lá bài: 0–51, hạng = c >> 2 (0 = 3 … 11 = A, 12 = 2), chất = c & 3 (♠ ♣ ♦ ♥, đỏ khi ≥ 2).
"""
import gzip
import json
from itertools import combinations

import numpy as np

R = lambda c: c >> 2
S = lambda c: c & 3
RED = lambda c: (c & 3) >= 2
TWO = lambda c: (c >> 2) == 12
ACE = lambda c: (c >> 2) == 11


def combo_cards(hand):
    """Tập lá nằm trong ít nhất một bộ nhiều lá (đôi cùng màu / đôi 2, sám, tứ quý, sảnh đồng chất ≥ 3)."""
    inc = set()
    by = {}
    for c in hand:
        by.setdefault(R(c), []).append(c)
    for g in by.values():
        if len(g) >= 3:
            inc.update(g)
        elif len(g) == 2 and (RED(g[0]) == RED(g[1]) or TWO(g[0])):
            inc.update(g)
    for s in range(4):
        run = []
        for c in sorted(x for x in hand if S(x) == s and not TWO(x)):
            if run and R(c) != R(run[-1]) + 1:
                if len(run) >= 3:
                    inc.update(run)
                run = []
            run.append(c)
        if len(run) >= 3:
            inc.update(run)
    return inc


def ctype(cards):
    n = len(cards)
    if n == 1:
        return 'single'
    if len({R(c) for c in cards}) == 1:
        return {2: 'pair', 3: 'triple', 4: 'quad'}[n]
    if n == 8:
        return 'quad'
    return 'straight'


FEATS = [
    # đánh bài
    'single', 'pair', 'triple', 'straight', 'quad',
    'n_cards', 'top_rank', 'use_2', 'use_A', 'lowest_of_type', 'broke', 'junk_played', 'junk_after', 'win_now',
    'lead_single', 'lead_ncards', 'lead_top', 'lead_junk_single',
    'danger_top', 'danger_single', 'chop',
    # bỏ lượt (chỉ khác 0 ở lựa chọn bỏ lượt)
    'pass', 'pass_need2', 'pass_needbreak', 'pass_table2', 'pass_danger', 'pass_owner_low', 'pass_late', 'pass_np3',
    # hai lá đơn cùng chất "liền nhau" (mọi lá ở giữa đã ra hoặc trên tay mình): chọn lá TO hơn (lá to nhất chất / lá thường)
    'eq_hi', 'eq_hi_boss',
]
FI = {f: i for i, f in enumerate(FEATS)}
NF = len(FEATS)


def decision_rows(d):
    """Trả về (X: [số lựa chọn × NF], chosen_index) cho một quyết định."""
    hand = d['h']
    hs = set(hand)
    inc0 = combo_cards(hand)
    junk0 = {c for c in hand if c not in inc0 and not TWO(c)}
    opp_min = min((o['n'] for o in d['opp'] if not o.get('out')), default=13)
    opp_min_all = min((o['n'] for o in d['opp']), default=13)
    danger = 1.0 if opp_min_all <= 2 else 0.0
    tbl = d['tbl']
    lead = d['lead']
    legal = d['legal']
    # thứ tự trong cùng loại (theo lá cao nhất): 1 = nhỏ nhất
    by_type = {}
    for i, c in enumerate(legal):
        by_type.setdefault((ctype(c), len(c)), []).append((max(c), i))
    lowest = set()
    for lst in by_type.values():
        lowest.add(min(lst)[1])
    # lá đơn lẻ (không trong bộ, không phải 2) nào là lá TO trong một cặp liền nhau với một lá đơn lẻ khác cũng đánh được
    seen = set(d.get('pub') or []) | hs
    free1 = [c[0] for c in legal if len(c) == 1 and not TWO(c[0]) and c[0] not in inc0]
    eq_hi = {}
    for xx in free1:
        for yy in free1:
            if yy < xx and S(yy) == S(xx) and all((r * 4 + S(xx)) in seen for r in range(R(yy) + 1, R(xx))):
                boss = all((r * 4 + S(xx)) in seen for r in range(R(xx) + 1, 12))
                eq_hi[xx] = 'eq_hi_boss' if boss else 'eq_hi'
                break
    rows = []
    for i, c in enumerate(legal):
        x = np.zeros(NF)
        t = ctype(c)
        x[FI[t]] = 1
        rest = hs - set(c)
        inc1 = combo_cards(rest)
        x[FI['n_cards']] = len(c) / 4
        x[FI['top_rank']] = R(max(c)) / 12
        x[FI['use_2']] = sum(TWO(z) for z in c)
        x[FI['use_A']] = sum(ACE(z) for z in c)
        x[FI['lowest_of_type']] = 1.0 if i in lowest else 0.0
        x[FI['broke']] = len((inc0 & rest) - inc1) / 3  # lá còn lại mất bộ vì nước này
        x[FI['junk_played']] = len(set(c) & junk0)
        junk1 = {z for z in rest if z not in inc1 and not TWO(z)}
        x[FI['junk_after']] = len(junk1) / 5
        x[FI['win_now']] = 1.0 if not rest else 0.0
        if lead:
            x[FI['lead_single']] = 1.0 if t == 'single' else 0.0
            x[FI['lead_ncards']] = len(c) / 4
            x[FI['lead_top']] = R(max(c)) / 12
            x[FI['lead_junk_single']] = 1.0 if t == 'single' and c[0] in junk0 else 0.0
        x[FI['danger_top']] = danger * R(max(c)) / 12
        x[FI['danger_single']] = danger * (1.0 if t == 'single' else 0.0)
        if tbl and TWO(max(tbl['c'])) and t == 'quad':
            x[FI['chop']] = 1.0
        if len(c) == 1 and c[0] in eq_hi:
            x[FI[eq_hi[c[0]]]] = 1.0
        rows.append(x)
    if d['canPass'] and not lead:
        x = np.zeros(NF)
        x[FI['pass']] = 1
        plays = [c for c in legal]
        if plays:
            no2 = [c for c in plays if not any(TWO(z) for z in c)]
            x[FI['pass_need2']] = 1.0 if not no2 else 0.0
            nobreak = [c for c in no2 if not (set(c) & inc0) or ctype(c) != 'single']
            x[FI['pass_needbreak']] = 1.0 if no2 and not nobreak else 0.0
        x[FI['pass_table2']] = 1.0 if tbl and TWO(max(tbl['c'])) else 0.0
        x[FI['pass_danger']] = danger
        owner = next((o['n'] for o in d['opp'] if o['s'] == tbl['by']), 13) if tbl else 13
        x[FI['pass_owner_low']] = 1.0 if owner <= 3 else 0.0
        x[FI['pass_late']] = 1.0 if len(hand) <= 5 else 0.0
        x[FI['pass_np3']] = 1.0 if d['np'] >= 3 else 0.0
        rows.append(x)
    chosen = d['ch'] if d['ch'] >= 0 else len(rows) - 1
    return np.array(rows), chosen


def load_decisions(path='out/decisions.jsonl.gz'):
    with gzip.open(path, 'rt') as f:
        return [json.loads(l) for l in f]


def real(d):
    """Quyết định thật: có hơn một lựa chọn và người chơi tự bấm."""
    return not d['forced'] and d['why'] == 'manual'
