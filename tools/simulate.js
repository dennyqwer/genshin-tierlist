/* 用虛擬玩家驗證引擎。
 *   node tools/simulate.js <模式k> <人數> <次數> [random]
 * 虛擬玩家有已知的真實喜好（含隨機誤差地作答），輸出達到基礎線、精細線的題數，
 * 以及當時排出的順序和真實喜好有多接近。加 random 會改成隨機出題作對照。 */
'use strict';
const { Ranker, makeRng } = require('../js/engine.js');
const [k, n, runs, mode] = [+process.argv[2] || 4, +process.argv[3] || 126, +process.argv[4] || 3, process.argv[5]];
const BASIC = 0.38, FINE = 0.24;

function kendall(a, b) {
  let s = 0, c = 0;
  for (let i = 0; i < a.length; i++) for (let j = 0; j < i; j++) { s += Math.sign((a[i] - a[j]) * (b[i] - b[j])); c++; }
  return s / c;
}
const rows = [];
let slow = 0;
for (let run = 0; run < runs; run++) {
  const rng = makeRng(1000 * k + n + run * 77), R = new Ranker(n);
  const truth = Array.from({ length: n }, () => 1.8 * rng.normal());
  const gumbel = () => -Math.log(-Math.log(rng() || 1e-12));
  const real = truth.map((_, i) => i).sort((a, b) => truth[b] - truth[a]), sizes = require('../js/engine.js').tierSizes(n);
  const realTier = []; let r = 0; sizes.forEach((c, t) => { for (let x = 0; x < c; x++) realTier[real[r++]] = t; });
  let last = [], basic = null, start = null;
  for (let q = 1; q <= n * 8; q++) {
    const t0 = process.hrtime.bigint();
    let set;
    if (mode === 'random') { set = []; while (set.length < k) { const c = Math.floor(rng() * n); if (!set.includes(c)) set.push(c); } }
    else set = R.next(k, rng, last);
    last = set;
    if (k === 2) {
      const [i, j] = set, d = truth[i] - truth[j], u = rng(), s = (x) => 1 / (1 + Math.exp(-x));
      R.add({ pair: [i, j], y: u < s(d - 0.45) ? 1 : u < s(d + 0.45) ? 0 : -1 });
    } else {
      const v = new Map(set.map((i) => [i, truth[i] + gumbel()]));
      R.add({ rank: set.slice().sort((a, b) => v.get(b) - v.get(a)) });
    }
    const S = R.summary();
    slow = Math.max(slow, Number(process.hrtime.bigint() - t0) / 1e6);
    if (start === null) start = S.wobble;
    const at = () => ({ q, tau: S.tau, real: kendall(Array.from(R.theta), truth), near: S.order.filter((i) => Math.abs(S.tier[i] - realTier[i]) <= 1).length / n, exact: S.order.filter((i) => S.tier[i] === realTier[i]).length / n });
    if (!basic && S.wobble <= BASIC) basic = at();
    if (S.wobble <= FINE || (basic && q > basic.q * 3.5)) { rows.push({ start, basic, fine: at(), done: S.wobble <= FINE }); break; }
  }
  if (!rows[run]) rows.push({ start, basic, fine: null });
}
const avg = (f) => { const v = rows.map(f).filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN; };
const show = (p) => `${avg((r) => r[p] && r[p].q).toFixed(0)}題(每人${(avg((r) => r[p] && r[p].q) / n).toFixed(2)}) τ估${avg((r) => r[p] && r[p].tau).toFixed(2)} 實${avg((r) => r[p] && r[p].real).toFixed(2)} 同檔${(100 * avg((r) => r[p] && r[p].exact)).toFixed(0)}% 差一檔內${(100 * avg((r) => r[p] && r[p].near)).toFixed(0)}%`;
console.log(`k=${k} n=${n} ${mode || 'adaptive'} 起始${avg((r) => r.start).toFixed(2)} | 基礎 ${show('basic')} | 精細(${rows.filter((r) => r.done).length}/${runs}達標) ${show('fine')} | 單題最慢 ${slow.toFixed(0)}ms`);
