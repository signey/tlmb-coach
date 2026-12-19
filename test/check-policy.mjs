// So đặc trưng JS (src/sim/policy.mjs) với bản Python trên cùng các quyết định.
import { readFileSync } from 'node:fs';
import { features } from '../src/sim/policy.mjs';
export function stateOf(d) {
  return { hand: d.h, legal: d.legal, canPass: d.canPass, lead: d.lead, table: d.tbl ? d.tbl.c : null,
    oppN: d.opp.map((o) => o.n), ownerN: d.tbl ? (d.opp.find((o) => o.s === d.tbl.by) || { n: 13 }).n : null, np: d.np, seen: d.pub };
}
const P = JSON.parse(readFileSync('out/policy-parity.json'));
let bad = 0;
for (const { d, X } of P) {
  const Y = features(stateOf(d));
  const same = Y.length === X.length && Y.every((r, i) => r.every((v, k) => Math.abs(v - X[i][k]) < 1e-9));
  if (!same) { bad++; if (bad < 4) console.log(d.g, d.k, JSON.stringify(X), JSON.stringify(Y.map((r) => [...r]))); }
}
console.log(`Đặc trưng JS = Python: ${P.length - bad}/${P.length}`);
if (bad) process.exitCode = 1;
