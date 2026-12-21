"""Giai đoạn 2: mô hình lựa chọn cho từng người (conditional logit có co về mức chung).

P(chọn a | tình huống) ∝ exp(w_người · x_a),  w_người = w_chung + d_người,
phạt λ·||d_người||² để người ít dữ liệu bị kéo về mức chung của bàn.

Kiểm chứng: chia theo VÁN (không theo nước) — 64% học, 16% chọn λ, 20% giấu hẳn để chấm cuối.
Cách chạy: python3 src/model.py   → out/model.json
"""
import json
import random
import sys

import numpy as np
from scipy.optimize import minimize

sys.path.insert(0, 'src')
from features import FEATS, NF, decision_rows, load_decisions, real  # noqa: E402

PLAYERS = ['Tùng', 'Việt', 'VA', 'Duy']
PI = {p: i for i, p in enumerate(PLAYERS)}
import os  # noqa: E402
# FEAT_DROP=eq_hi,eq_hi_boss: bỏ đặc trưng (đặt cột = 0) để so mô hình cũ/mới. MODEL_OUT: nơi ghi kết quả.
DROP = [FEATS.index(f) for f in os.environ.get('FEAT_DROP', '').split(',') if f]
OUT = os.environ.get('MODEL_OUT', 'out/model.json')


def build(ds):
    """Gộp mọi quyết định thành mảng phẳng để tính nhanh."""
    X, grp, ch, who, idx = [], [], [], [], []
    for j, d in enumerate(ds):
        rows, c = decision_rows(d)
        if DROP:
            rows[:, DROP] = 0.0
        X.append(rows)
        grp.extend([j] * len(rows))
        ch.append(len(grp) - len(rows) + c)
        who.append(PI[d['p']])
        idx.append(len(grp) - len(rows))
    return dict(X=np.vstack(X), grp=np.array(grp), ch=np.array(ch), who=np.array(who), start=np.array(idx), n=len(ds))


def unpack(theta):
    return theta[:NF], theta[NF:].reshape(len(PLAYERS), NF)


def scores(B, w, D, personal=True):
    W = w + (D[B['who']] if personal else 0)  # mỗi quyết định một vector trọng số
    return np.einsum('ij,ij->i', B['X'], W[B['grp']])


def group_logsumexp(s, grp, n):
    m = np.full(n, -np.inf)
    np.maximum.at(m, grp, s)
    e = np.exp(s - m[grp])
    z = np.bincount(grp, weights=e, minlength=n)
    return m + np.log(z), e, z


def nll_grad(theta, B, lam, lam0=1e-3):
    w, D = unpack(theta)
    s = scores(B, w, D)
    lse, e, z = group_logsumexp(s, B['grp'], B['n'])
    nll = (lse - s[B['ch']]).sum()
    p = e / z[B['grp']]
    # gradient: Σ (p - y) x
    r = p.copy()
    r[B['ch']] -= 1
    G = r[:, None] * B['X']
    gw = G.sum(0)
    wr = B['who'][B['grp']]
    gD = np.stack([G[wr == i].sum(0) for i in range(len(PLAYERS))])
    nll += lam0 * (w @ w) + lam * (D * D).sum()
    gw += 2 * lam0 * w
    gD += 2 * lam * D
    return nll / B['n'], np.concatenate([gw, gD.ravel()]) / B['n']


def fit(B, lam):
    th0 = np.zeros(NF * (1 + len(PLAYERS)))
    r = minimize(nll_grad, th0, args=(B, lam), jac=True, method='L-BFGS-B', options={'maxiter': 2000})
    return r.x


def evaluate(B, theta, personal=True):
    w, D = unpack(theta)
    s = scores(B, w, D, personal)
    lse, _, _ = group_logsumexp(s, B['grp'], B['n'])
    ll = s[B['ch']] - lse  # log xác suất nước thật
    best = np.full(B['n'], -np.inf)
    np.maximum.at(best, B['grp'], s)
    top1 = s[B['ch']] >= best - 1e-12
    return ll, top1


def baseline(ds):
    """Mốc so sánh: (a) chọn ngẫu nhiên, (b) luật đơn giản 'đánh nhỏ nhất, không phá bộ, không dùng 2 khi theo'."""
    from features import TWO, combo_cards  # noqa
    uni, rule = [], []
    for d in ds:
        k = len(d['legal']) + (1 if d['canPass'] and not d['lead'] else 0)
        uni.append(-np.log(k))
        inc = combo_cards(d['h'])
        if d['lead']:
            junk = [c for c in d['legal'] if len(c) == 1 and c[0] not in inc and not TWO(c[0])]
            pick = min(junk, key=lambda c: c[0]) if junk else min(d['legal'], key=lambda c: (max(c), len(c)))
            guess = d['legal'].index(pick)
        else:
            ok = [c for c in d['legal'] if not any(TWO(z) for z in c) and not (len(c) == 1 and c[0] in inc)]
            guess = d['legal'].index(min(ok, key=max)) if ok else -1
        rule.append(guess == d['ch'])
    return np.array(uni), np.array(rule)


def boot_ci(v, n=1000, seed=1):
    rng = np.random.default_rng(seed)
    m = [v[rng.integers(0, len(v), len(v))].mean() for _ in range(n)]
    return float(np.percentile(m, 5)), float(np.percentile(m, 95))


def main():
    D = [d for d in load_decisions() if real(d) and d['p'] in PI]
    games = sorted({d['g'] for d in D})
    rnd = random.Random(20261218)
    rnd.shuffle(games)
    n = len(games)
    split = {g: ('train' if i < 0.64 * n else 'val' if i < 0.8 * n else 'test') for i, g in enumerate(games)}
    part = {k: [d for d in D if split[d['g']] == k] for k in ('train', 'val', 'test')}
    B = {k: build(v) for k, v in part.items()}
    print({k: v['n'] for k, v in B.items()}, file=sys.stderr)

    # chọn λ trên phần val
    tried = []
    for lam in [0.1, 0.3, 1.0, 3.0, 10.0, 30.0]:
        th = fit(B['train'], lam)
        ll, _ = evaluate(B['val'], th)
        tried.append((lam, float(ll.mean())))
        print('λ', lam, round(float(ll.mean()), 4), file=sys.stderr)
    lam = max(tried, key=lambda t: t[1])[0]

    # chấm cuối trên phần test (học lại trên train+val)
    BT = build(part['train'] + part['val'])
    th = fit(BT, lam)
    th_g = fit(BT, 1e6)  # chỉ mô hình chung (mọi người như nhau)
    llp, t1p = evaluate(B['test'], th)
    w_tv, D_tv = unpack(th)
    llg, t1g = evaluate(B['test'], th_g)
    uni, rule = baseline(part['test'])
    who = B['test']['who']
    res = {'lambda': lam, 'lambda_curve': tried, 'n': {k: v['n'] for k, v in B.items()}, 'games': n, 'test_games': sum(1 for g in games if split[g] == 'test'), 'overall': {}, 'by_player': {}}

    def summary(mask):
        out = {}
        for name, v in [('random', np.exp(uni[mask])), ('rule', rule[mask].astype(float)), ('shared', t1g[mask].astype(float)), ('personal', t1p[mask].astype(float))]:
            out[name] = {'top1': float(v.mean()), 'ci': boot_ci(v)}
        out['ll'] = {'random': float(uni[mask].mean()), 'shared': float(llg[mask].mean()), 'personal': float(llp[mask].mean())}
        gain = llp[mask] - llg[mask]
        out['personal_vs_shared_ll'] = {'mean': float(gain.mean()), 'ci': boot_ci(gain)}
        out['n'] = int(mask.sum())
        return out

    res['overall'] = summary(np.ones(len(who), bool))
    for p, i in PI.items():
        res['by_player'][p] = summary(who == i)

    # trọng số học được: chung + riêng (học lại trên toàn bộ dữ liệu để báo cáo)
    BA = build(D)
    thA = fit(BA, lam)
    w, Dp = unpack(thA)
    res['weights'] = {'feats': FEATS, 'shared': w.tolist(), 'personal': {p: (w + Dp[i]).tolist() for p, i in PI.items()}}
    # trọng số học trên train+val (không thấy ván test) — để kiểm tra việc đoán bài trên ván test cho công bằng
    res['weights_tv'] = {'personal': {p: (w_tv + D_tv[i]).tolist() for p, i in PI.items()}}
    res['split_test'] = [g for g in games if split[g] == 'test']
    res['ll_test'] = float(llp.mean())
    # độ bất định của trọng số riêng: bootstrap theo ván (20 lần)
    rng = np.random.default_rng(7)
    by_game = {}
    for d in D:
        by_game.setdefault(d['g'], []).append(d)
    gl = list(by_game)
    boots = []
    for _ in range(20):
        pick = [gl[k] for k in rng.integers(0, len(gl), len(gl))]
        thb = fit(build([d for g in pick for d in by_game[g]]), lam)
        wb, Db = unpack(thb)
        boots.append(wb + Db)
    boots = np.array(boots)  # [20, 4, NF]
    res['weights']['personal_ci'] = {p: [np.percentile(boots[:, i, :], 5, axis=0).tolist(), np.percentile(boots[:, i, :], 95, axis=0).tolist()] for p, i in PI.items()}
    json.dump(res, open(OUT, 'w'), ensure_ascii=False, indent=1)
    print(json.dumps({k: res[k] for k in ('lambda', 'll_test')}, ensure_ascii=False), 'top1', round(res['overall']['personal']['top1'], 4))
    for p in PLAYERS:
        b = res['by_player'][p]
        print(p, b['n'], {k: round(b[k]['top1'], 3) for k in ('random', 'rule', 'shared', 'personal')}, round(b['personal_vs_shared_ll']['mean'], 4), [round(x, 4) for x in b['personal_vs_shared_ll']['ci']])


if __name__ == '__main__':
    main()
