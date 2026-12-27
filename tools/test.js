/* 引擎與分析的檢查：node tools/test.js */
'use strict';
const assert = require('node:assert/strict');
globalThis.window = globalThis;
require('../js/data.js');
const E = require('../js/engine.js');
const A = require('../js/analysis.js');
const { items, attrs } = globalThis.DATA;
const { Ranker, makeRng, tierSizes } = E;
const ok = (name) => console.log('通過', name);

/* 資料 */
assert.equal(new Set(items.map((i) => i.id)).size, items.length);
for (const it of items) {
  for (const a of attrs) assert.ok(a.values.includes(it[a.key]), `${it.name} ${a.key}`);
  const [x0, y0, x1, y1] = it.box;
  assert.ok(0 <= x0 && x0 < x1 && x1 <= 2048 && 0 <= y0 && y0 < y1 && y1 <= 1024, it.name);
}
ok(`資料 ${items.length} 位`);

/* 分檔 */
for (let n = 8; n <= 200; n++) { const s = tierSizes(n); assert.equal(s.reduce((a, b) => a + b), n); assert.ok(s.every((x) => x >= 1)); }
assert.deepEqual(tierSizes(126), [6, 19, 38, 38, 25]);
ok('分檔人數');

/* 梯度與海森矩陣對數值微分 */
{
  const R = new Ranker(6), th = Float64Array.from([0.3, -0.8, 1.1, 0, -0.2, 0.6]);
  R.add({ pair: [0, 1], y: 1 }); R.add({ pair: [2, 3], y: 0 }); R.add({ pair: [4, 5], y: -1 }); R.add({ rank: [2, 0, 5, 1] });
  const { g, H } = R.curvature(th), h = 1e-5;
  for (let i = 0; i < 6; i++) {
    const p = th.slice(), m = th.slice(); p[i] += h; m[i] -= h;
    assert.ok(Math.abs((R.logPost(p) - R.logPost(m)) / (2 * h) - g[i]) < 1e-6);
    const gp = R.curvature(p).g, gm = R.curvature(m).g;
    for (let j = 0; j < 6; j++) assert.ok(Math.abs(-(gp[j] - gm[j]) / (2 * h) - H[i * 6 + j]) < 1e-5);
  }
  ok('梯度與曲率');
}

/* 回退後要和從沒答過那題一樣 */
{
  const R = new Ranker(20), Q = new Ranker(20), rng = makeRng(5);
  for (let q = 0; q < 25; q++) { const o = { rank: R.next(4, rng, []) }; R.add(o); Q.add(o); }
  Q.fit(); R.add({ rank: [3, 1, 2, 9] }); R.fit(); R.undo(); R.fit();
  R.theta.forEach((t, i) => assert.ok(Math.abs(t - Q.theta[i]) < 1e-6));
  assert.deepEqual([...R.asked], [...Q.asked]); assert.deepEqual([...R.met], [...Q.met]);
  while (R.undo()); R.fit();
  assert.ok(R.theta.every((t) => Math.abs(t) < 1e-9));
  ok('回退');
}

/* 每題人選不重複、每人都會出現 */
for (const [k, n] of [[2, 8], [3, 8], [4, 8], [5, 8], [4, 126]]) {
  const R = new Ranker(n), rng = makeRng(k * n); let last = [];
  for (let q = 0; q < Math.ceil(n / k) * 2 + 4; q++) {
    const s = R.next(k, rng, last); assert.equal(new Set(s).size, k); last = s;
    R.add(k === 2 ? { pair: s, y: 1 } : { rank: s });
  }
  assert.ok(R.asked.every((x) => x > 0), `k=${k} n=${n} 有人沒出現`);
}
ok('出題');

/* 一致且極端的作答不能讓數值爆掉 */
{
  const R = new Ranker(8);
  for (let q = 0; q < 300; q++) R.add({ rank: [0, 1, 2, 3, 4, 5, 6, 7].slice(q % 5, q % 5 + 4) });
  const S = R.summary(); assert.deepEqual(S.order, [0, 1, 2, 3, 4, 5, 6, 7]); assert.ok(S.tau <= 1 && Number.isFinite(S.wobble));
  ok('極端作答');
}

/* 分析：無偏好的人不該被亂貼標籤；有偏好的人要抓得到 */
{
  const rng = makeRng(99), tier = (th) => { const o = [...th.keys()].sort((a, b) => th[b] - th[a]), t = []; let r = 0; tierSizes(th.length).forEach((c, k) => { while (c--) t[o[r++]] = k; }); return t; };
  let named = 0, r2 = 0; const N = 60;
  for (let i = 0; i < N; i++) { const th = items.map(() => 1.3 * rng.normal()), a = A.analyze(items, th, tier(th), attrs); named += a.title !== '雜食派'; r2 += a.r2 / N; }
  assert.ok(named / N < 0.25, `誤報 ${named}/${N}`); assert.ok(r2 < 0.06, `虛高 R² ${r2}`);
  const th = items.map((it) => 0.8 * rng.normal() + (it.element === '冰' ? 1.6 : 0) + (it.body === '成女' ? 1.2 : 0));
  const a = A.analyze(items, th, tier(th), attrs);
  assert.ok(a.title.includes('冰') && a.title.includes('成女'), a.title); assert.ok(a.r2 > 0.25);
  assert.equal(a.dims.find((d) => d.key === 'element').rows.some((r) => r.value === '多元素'), false);
  for (const v of ['冰', '草']) { const s = items.filter((i) => i.element === v), t = s.map(() => rng.normal()); A.analyze(s, t, tier(t), attrs); }
  assert.equal(A.analyze(items.slice(0, 8), new Array(8).fill(0), [], attrs).enough, false);
  assert.ok(A.analyze(items, items.map(() => 0), items.map(() => 2), attrs).enough);
  ok(`分析（隨機口味誤報 ${named}/${N}，平均 R² ${r2.toFixed(3)}；植入偏好得到「${a.title}」R² ${a.r2.toFixed(2)}）`);
}
