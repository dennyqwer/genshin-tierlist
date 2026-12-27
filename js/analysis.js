/* 口味分析：把喜好分 θ 對應回角色標籤。全部是描述統計，不代表因果。
 *
 * 1. 每個標籤組的平均喜好分比全體高或低多少，並和「隨機抽同樣人數」比較是否夠特別
 * 2. 標籤能解釋多少偏好：用留一法算 R²（預測某人時不看他自己），避免標籤一多就虛高
 * 3. 實際名次和標籤預測差很多的人，就是「說不清的部分」
 */
(function (root) {
  'use strict';
  const { cholesky, inverse } = root.Engine || require('./engine.js');
  const NEUTRAL = '多元素';      // 旅行者不計入元素偏好
  const MIN = 12;
  const STRONG = 2.8;           // 約 40 個標籤組同時比較，門檻要比慣用的 2 嚴格

  const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
  const chance = (d) => Math.round(100 / (1 + Math.exp(-d)));
  const signed = (x) => (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(2);

  function groups(items, attr) {
    const g = new Map(attr.values.map((v) => [v, []]));
    items.forEach((it, i) => { if (it[attr.key] !== NEUTRAL) g.get(it[attr.key]).push(i); });
    return [...g].filter(([, ids]) => ids.length);
  }

  /* 留一法脊迴歸；回傳每個人「不看自己」的預測值與 R² */
  function crossPredict(items, y, attrs) {
    const n = items.length, cols = [];
    for (const a of attrs) {
      const gs = groups(items, a);
      if (gs.length < 2) continue;
      for (const [, ids] of gs) {
        const c = new Float64Array(n).fill(-ids.length / n);
        ids.forEach((i) => { c[i] += 1; });
        cols.push(c);
      }
    }
    const sst = y.reduce((s, v) => s + v * v, 0);
    let best = { r2: 0, pred: new Array(n).fill(0) };
    if (!cols.length || sst < 1e-9) return best;
    const K = new Float64Array(n * n);          // 用 n×n 的核矩陣，與欄數無關
    for (const c of cols) for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) K[i * n + j] += c[i] * c[j];
    for (const lam of [1, 3, 8, 20, 50, 120]) {
      const A = K.slice();
      for (let i = 0; i < n; i++) A[i * n + i] += lam;
      const inv = inverse(cholesky(A, n), n);
      let press = 0;
      const pred = y.map((v, i) => {
        let a = 0;
        for (let j = 0; j < n; j++) a += inv[i * n + j] * y[j];
        const e = a / inv[i * n + i];           // 留一殘差的封閉解
        press += e * e;
        return v - e;
      });
      const r2 = 1 - press / sst;
      if (r2 > best.r2) best = { r2, pred };
    }
    return best;
  }

  function analyze(items, theta, tier, attrs) {
    const n = items.length;
    if (n < MIN) return { enough: false, min: MIN };
    const m0 = mean(Array.from(theta)), y = Array.from(theta, (t) => t - m0);
    const s2 = y.reduce((s, v) => s + v * v, 0) / (n - 1);

    const dims = [];
    for (const a of attrs) {
      const rows = groups(items, a).filter(([, ids]) => ids.length >= 2 && ids.length < n).map(([value, ids]) => {
        const eff = mean(ids.map((i) => y[i])), m = ids.length;
        const se = Math.sqrt(s2 / m * (n - m) / (n - 1)) || 1;
        return { value, eff, n: m, z: eff / se, strong: Math.abs(eff / se) >= STRONG && Math.abs(eff) >= 0.25 };
      }).sort((p, q) => q.eff - p.eff);
      if (rows.length < 2) continue;
      const top = rows[0], low = rows[rows.length - 1], bits = [];
      if (top.strong && top.eff > 0) bits.push(`明顯偏愛「${top.value}」，和一般角色相比有 ${chance(top.eff)}% 的機率選它`);
      if (low.strong && low.eff < 0) bits.push(`比較不吃「${low.value}」`);
      const span = top.eff - low.eff;
      if (!bits.length) bits.push(span >= 0.8 ? '看起來有些差距，但人數少或題數不夠，還不能確定' : '沒有明顯偏好');
      dims.push({ key: a.key, label: a.label, rows, span, strong: rows.some((r) => r.strong), text: bits.join('；') + '。' });
    }
    dims.sort((p, q) => q.strong - p.strong || q.span - p.span);

    const { r2, pred } = crossPredict(items, y, attrs);

    /* 稱號：最多兩個明顯偏愛的標籤；體型已包含性別，不重複取 */
    const loves = dims.map((d) => ({ d, r: d.rows[0] })).filter((x) => x.r.strong && x.r.eff > 0).sort((p, q) => q.r.z - p.r.z);
    const used = [];
    for (const x of loves) {
      const clash = used.some((u) => ['body', 'gender'].includes(u.d.key) && ['body', 'gender'].includes(x.d.key));
      if (!clash && used.length < 2) used.push(x);
    }
    const kind = r2 >= 0.4 ? ['T', '標籤派'] : r2 >= 0.18 ? ['H', '半標籤半直覺'] : ['S', '直覺派'];
    const letter = { element: 'E', weapon: 'W', rarity: 'R', body: 'B', gender: 'G', region: 'N', version: 'V' };
    const pct = Math.round(r2 * 100);
    const lines = [];
    if (used.length) lines.push(`「${used[0].r.value}」是你的第一加分項，和一般角色相比有 ${chance(used[0].r.eff)}% 的機率選它。`);
    else if (dims.some((d) => d.strong)) lines.push('你的偏好主要表現在「不吃哪一種」，還沒有穩定的加分項。');
    else lines.push('目前沒有哪個標籤特別突出，可能是口味很廣，也可能是題數還不夠。');
    const calm = dims.filter((d) => !d.strong).sort((p, q) => p.span - q.span)[0];
    if (calm) lines.push(`你最不在意的是「${calm.label}」。`);
    lines.push(pct >= 5 ? `標籤大約能說明你 ${pct}% 的偏好，其餘是只屬於你的感覺。` : '標籤幾乎說明不了你的偏好，你喜歡的是角色本身。');

    /* 說不清的部分 */
    const byPred = pred.map((_, i) => i).sort((a, b) => pred[b] - pred[a]);
    const byReal = y.map((_, i) => i).sort((a, b) => y[b] - y[a]);
    const pRank = [], rRank = [];
    byPred.forEach((i, r) => { pRank[i] = r + 1; });
    byReal.forEach((i, r) => { rRank[i] = r + 1; });
    const res = y.map((v, i) => v - pred[i]), sd = Math.sqrt(mean(res.map((e) => e * e))) || 1;
    const pickOut = (sign, ok) => res.map((e, i) => ({ i, z: sign * e / sd, rank: rRank[i], expected: pRank[i] }))
      .filter((x) => x.z > 0.8 && ok(tier[x.i]) && sign * (x.expected - x.rank) >= n * 0.1).sort((a, b) => b.z - a.z).slice(0, 4);

    return {
      enough: true, r2, dims,
      title: used.length ? used.map((x) => x.r.value).join('·') + '控' : '雜食派',
      code: `${kind[0]}-${used.length ? used.map((x) => letter[x.d.key]).join('') : 'X'}`,
      kind: kind[1], lines,
      loved: pickOut(1, (t) => t <= 1), cold: pickOut(-1, (t) => t >= 3),
    };
  }

  root.Analysis = { analyze, signed, MIN };
  if (typeof module !== 'undefined') module.exports = root.Analysis;
})(typeof window !== 'undefined' ? window : globalThis);
