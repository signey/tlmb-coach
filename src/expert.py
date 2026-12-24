"""Tự đấu — phần học: khớp chính sách nhanh (bản năng) của máy đánh hộ vào lựa chọn của tìm kiếm.

Mỗi lượt ghi trong out/expert-data-*.jsonl có X (đặc trưng từng nước) và q (giá trị tìm kiếm, cây).
Mục tiêu mềm p* = softmax(q / tau); tìm w cực tiểu  Σ -p*·log softmax(X w) + λ‖w − w0‖²  (w0 = trọng số đang dùng).
λ chọn theo phần giữ lại (20% lượt). Cách chạy:
  python3 src/expert.py <w0: file|shared> <file ra> <data1.jsonl> [data2.jsonl ...]
"""
import json
import sys

import numpy as np
from scipy.optimize import minimize

TAU = 0.5


def load(files):
    X, q, grp = [], [], []
    g = 0
    for f in files:
        for line in open(f):
            if not line.strip():
                continue
            r = json.loads(line)
            if len(r['q']) < 2:
                continue
            X.extend(r['X'])
            q.extend(r['q'])
            grp.extend([g] * len(r['q']))
            g += 1
    return np.array(X, float), np.array(q, float), np.array(grp), g


def gsoftmax(s, grp, n):
    m = np.full(n, -np.inf)
    np.maximum.at(m, grp, s)
    e = np.exp(s - m[grp])
    z = np.bincount(grp, weights=e, minlength=n)
    return e / z[grp]


def fit(X, q, grp, n, w0, lam):
    pt = gsoftmax(q / TAU, grp, n)

    def f(w):
        p = gsoftmax(X @ w, grp, n)
        ll = -(pt * np.log(p + 1e-12)).sum() / n
        g = X.T @ (p - pt) / n  # Σ p*=1 mỗi nhóm → đạo hàm gọn
        d = w - w0
        return ll + lam * d @ d, g + 2 * lam * d

    return minimize(f, w0.copy(), jac=True, method='L-BFGS-B').x


def agree(X, q, grp, n, w):
    """Tỉ lệ lượt mà nước có xác suất cao nhất của bản năng trùng nước tìm kiếm cho là tốt nhất."""
    s = X @ w
    best_s = np.full(n, -np.inf); np.maximum.at(best_s, grp, s)
    best_q = np.full(n, -np.inf); np.maximum.at(best_q, grp, q)
    hit = np.zeros(n)
    np.maximum.at(hit, grp, ((s == best_s[grp]) & (q == best_q[grp])).astype(float))
    return float(hit.mean())


def main():
    w0f, out, *files = sys.argv[1:]
    M = json.load(open('out/model.json'))
    w0 = np.array(M['weights']['shared'] if w0f == 'shared' else json.load(open(w0f))['w'], float)
    X, q, grp, n = load(files)
    rng = np.random.default_rng(7)
    test = rng.random(n) < 0.2
    tr_g, te_g = np.where(~test)[0], np.where(test)[0]

    def sub(gs):
        keep = np.isin(grp, gs)
        remap = -np.ones(n, int); remap[gs] = np.arange(len(gs))
        return X[keep], q[keep], remap[grp[keep]], len(gs)

    Xtr, qtr, gtr, ntr = sub(tr_g)
    Xte, qte, gte, nte = sub(te_g)
    best = None
    for lam in [0.003, 0.01, 0.03, 0.1, 0.3]:
        w = fit(Xtr, qtr, gtr, ntr, w0, lam)
        a = agree(Xte, qte, gte, nte, w)
        print(f'λ={lam}: khớp phần giữ lại {a:.3f}')
        if best is None or a > best[1]:
            best = (lam, a)
    lam = best[0]
    w = fit(X, q, grp, n, w0, lam)
    res = {'w': w.tolist(), 'n': int(n), 'tau': TAU, 'lambda': lam,
           'agree_w0': agree(Xte, qte, gte, nte, w0), 'agree_new': best[1]}
    json.dump(res, open(out, 'w'))
    print(json.dumps({k: v for k, v in res.items() if k != 'w'}))


if __name__ == '__main__':
    main()
