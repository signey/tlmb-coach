"""Gom kết quả giai đoạn 2 thành các bảng nhỏ cho trang xem (out/report/*.json, dạng {rows, meta})."""
import json
import os
import time

PLAYERS = ['Tùng', 'Việt', 'VA', 'Duy']
os.makedirs('out/report', exist_ok=True)
model = json.load(open('out/model.json'))
hab = json.load(open('out/habits.json'))
ing = json.load(open('out/ingest-report.json'))
code = {f: open(f'src/{f}').read() for f in ('features.py', 'model.py', 'habits.py', 'report.py')}
stamp = time.strftime('%Y-%m-%d %H:%M', time.localtime())


def save(name, rows, files, note):
    meta = [{'label': 'Dữ liệu', 'value': f"{ing['games']} ván từ {os.path.basename(ing['source'])}, chạy lúc {stamp}"}, {'label': 'Cách tính', 'value': note}]
    meta += [{'label': f, 'value': code[f], 'type': 'code', 'lang': 'python'} for f in files]
    json.dump({'rows': rows, 'meta': meta}, open(f'out/report/{name}.json', 'w'), ensure_ascii=False)


# 1. Tổng quan dữ liệu
G = [json.loads(l) for l in __import__('gzip').open('out/games.jsonl.gz', 'rt')]
rows = []
for p in PLAYERS:
    gs = [g for g in G if g['active'][g['names'].index(p)]]
    s = g_idx = None
    money = sum(g['delta'][g['names'].index(p)] for g in gs)
    wins = sum(1 for g in gs if g['winner'] == g['names'].index(p))
    rows.append({'player': p, 'games': len(gs), 'wins': wins, 'win_pct': round(100 * wins / len(gs), 1), 'money_k': round(money / 1000), 'decisions': ing['byPlayer'][p]['decisions']})
save('players', rows, ['report.py'], 'Số ván có mặt, số ván thắng, tổng tiền (nghìn đồng) và số quyết định thật (bỏ nước bị ép và nước do hết giờ/mất mạng).')
save('dataset', [{'games': ing['games'], 'decisions': ing['decisions'], 'real': ing['real'], 'g2': ing['bySize']['2'], 'g3': ing['bySize']['3'], 'g4': ing['bySize']['4'], 'test_games': model['test_games'], 'test_decisions': model['n']['test']}], ['report.py'], 'Phát lại mọi ván bằng đúng engine lúc chơi; tiền tính lại khớp 100% số ván.')

# 2. Độ chính xác của mô hình trên 20% ván giấu
rows = []
for p in PLAYERS + ['Cả bàn']:
    b = model['overall'] if p == 'Cả bàn' else model['by_player'][p]
    rows.append({'player': p, 'n': b['n'],
                 'random': round(100 * b['random']['top1'], 1), 'rule': round(100 * b['rule']['top1'], 1),
                 'shared': round(100 * b['shared']['top1'], 1), 'personal': round(100 * b['personal']['top1'], 1),
                 'personal_lo': round(100 * b['personal']['ci'][0], 1), 'personal_hi': round(100 * b['personal']['ci'][1], 1),
                 'gain': round(100 * (b['personal']['top1'] - b['shared']['top1']), 1),
                 'll_gain': round(b['personal_vs_shared_ll']['mean'], 4), 'll_lo': round(b['personal_vs_shared_ll']['ci'][0], 4), 'll_hi': round(b['personal_vs_shared_ll']['ci'][1], 4),
                 'distinct': b['personal_vs_shared_ll']['ci'][0] > 0})
save('accuracy', rows, ['features.py', 'model.py'], f"Mô hình lựa chọn (conditional logit), mỗi người có trọng số riêng co về mức chung (λ = {model['lambda']}). Học trên 80% ván, chấm trên 20% ván giấu hẳn ({model['test_games']} ván). Đúng = nước mô hình cho xác suất cao nhất trùng nước thật. Khoảng tin cậy 90% bằng bootstrap.")

# 3. Thói quen trong tình huống khó
rows = []
order = ['hold2', 'hold2_late', 'ov2', 'break', 'lead_combo', 'lead_vs1', 'pass_free']
for k in order:
    v = hab['situations'][k]
    for p in PLAYERS + ['Cả bàn']:
        x = v['all'] if p == 'Cả bàn' else v['players'][p]
        rows.append({'key': f'{k}|{p}', 'sit': k, 'title': v['title'], 'desc': v['desc'], 'what': v['what'], 'player': p, 'k': x['k'], 'n': x['n'],
                     'pct': None if x['p'] is None else round(100 * x['p'], 1), 'lo': round(100 * x['lo'], 1), 'hi': round(100 * x['hi'], 1)})
save('habits', rows, ['features.py', 'habits.py'], 'Đếm trên mọi quyết định thật của 1413 ván. Khoảng tin cậy 90%: phân phối Beta(1+k, 1+n−k).')

# 4. Thời gian nghĩ có lộ bài không
rows = []
for p in PLAYERS:
    t = hab['tell'][p]
    rows.append({'player': p, 'auc': round(100 * t['auc'], 1), 'lo': round(100 * t['lo'], 1), 'hi': round(100 * t['hi'], 1),
                 'med_had': round(t['med_had'], 1), 'med_none': round(t['med_none'], 1), 'n_had': t['n_had'], 'n_none': t['n_none'],
                 'slow_had': round(100 * t['slow_had']['p'], 1), 'slow_n': t['slow_had']['n']})
save('tell', rows, ['habits.py'], 'Mọi lần bỏ lượt khi trên bàn là lá đơn (không phải 2), bỏ lượt quá 30 giây. "Đọc được" = xác suất một lần bỏ lượt khi có bài chặn nghĩ lâu hơn một lần bỏ lượt khi không có (50% = không lộ gì). Khoảng tin cậy 90% bằng bootstrap 1000 lần.')
print(os.listdir('out/report'))
