# Xuất đặc trưng (bản Python) của 3000 quyết định để so với bản JS.
import sys, json
sys.path.insert(0, 'src')
from features import decision_rows, load_decisions, real
D = [d for d in load_decisions() if real(d)][::9][:3000]
out = [{'d': d, 'X': decision_rows(d)[0].tolist(), 'ch': decision_rows(d)[1]} for d in D]
json.dump(out, open('out/policy-parity.json', 'w'))
