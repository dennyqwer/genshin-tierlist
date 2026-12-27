/* 排序引擎
 *
 * 每位角色有一個看不見的「喜好分」θ，先驗為 N(0, PRIOR_SD²)。
 *   二選一：帶「差不多」區間的有序 logit
 *   多人排序：Plackett-Luce（每一步都是從剩下的人裡挑最喜歡的）
 * 兩者的對數概似都是凹函數，用牛頓法求唯一的最高點，再以該點的曲率近似後驗分布，
 * 抽樣得到每個人落在各檔的機率。出題時挑「預期最能釐清分檔」的組合。
 */
(function (root) {
  'use strict';

  const PRIOR_SD = 2;
  const TIE = 0.45;              // 差距在這以內時傾向選「差不多」
  const DRAWS = 256;
  const TIERS = [0.05, 0.15, 0.30, 0.30, 0.20];

  const sig = (x) => (x >= 0 ? 1 / (1 + Math.exp(-x)) : Math.exp(x) / (1 + Math.exp(x)));
  const logSig = (x) => (x >= 0 ? -Math.log1p(Math.exp(-x)) : x - Math.log1p(Math.exp(x)));

  function makeRng(seed) {
    let s = seed >>> 0;
    const next = () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    next.normal = () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
    return next;
  }

  /* ---- 線性代數：n×n 矩陣以一維 Float64Array 存放 ---- */
  function cholesky(A, n) {
    const L = new Float64Array(n * n);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j <= i; j++) {
        let s = A[i * n + j];
        for (let k = 0; k < j; k++) s -= L[i * n + k] * L[j * n + k];
        if (i === j) {
          if (!(s > 0)) throw new Error('矩陣不是正定');
          L[i * n + i] = Math.sqrt(s);
        } else L[i * n + j] = s / L[j * n + j];
      }
    }
    return L;
  }
  function backward(L, n, y) {   // 解 Lᵀx = y
    const x = new Float64Array(n);
    for (let i = n - 1; i >= 0; i--) {
      let s = y[i];
      for (let k = i + 1; k < n; k++) s -= L[k * n + i] * x[k];
      x[i] = s / L[i * n + i];
    }
    return x;
  }
  function forward(L, n, b) {    // 解 Ly = b
    const y = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let s = b[i];
      for (let k = 0; k < i; k++) s -= L[i * n + k] * y[k];
      y[i] = s / L[i * n + i];
    }
    return y;
  }
  const solve = (L, n, b) => backward(L, n, forward(L, n, b));
  function inverse(L, n) {
    const inv = new Float64Array(n * n), e = new Float64Array(n);
    for (let c = 0; c < n; c++) {
      e.fill(0); e[c] = 1;
      const x = solve(L, n, e);
      for (let r = 0; r < n; r++) inv[r * n + c] = x[r];
    }
    return inv;
  }

  /* 依比例分配每檔人數；人少時平均分，餘數優先給中間檔 */
  function tierSizes(n) {
    const k = TIERS.length;
    if (n < 12) {
      const out = new Array(k).fill(Math.floor(n / k));
      [2, 3, 1, 4, 0].slice(0, n % k).forEach((i) => { out[i]++; });
      return out;
    }
    const want = TIERS.map((p) => p * n);
    const out = want.map((w) => Math.max(1, Math.floor(w)));
    const order = want.map((w, i) => [w - Math.floor(w), i]).sort((a, b) => b[0] - a[0]).map((x) => x[1]);
    let left = n - out.reduce((a, b) => a + b, 0);
    for (let i = 0; left > 0; i++, left--) out[order[i % k]]++;
    return out;
  }

  class Ranker {
    constructor(n) {
      this.n = n;
      this.obs = [];             // {pair:[i,j], y: 1|0|-1} 或 {rank:[最愛…最不愛]}
      this.reset();
    }

    reset() {
      const n = this.n;
      this.theta = new Float64Array(n);
      this.asked = new Uint16Array(n);
      this.met = new Uint16Array(n * n);
      this.dirty = true;
    }

    track(o, d) {
      const ids = o.rank || o.pair;
      ids.forEach((a, x) => {
        this.asked[a] += d;
        ids.forEach((b, y) => { if (x !== y) this.met[a * this.n + b] += d; });
      });
      this.dirty = true;
    }
    add(o) { this.obs.push(o); this.track(o, 1); }
    undo() { const o = this.obs.pop(); if (o) this.track(o, -1); return o; }

    logPost(th) {
      let v = 0;
      for (let i = 0; i < this.n; i++) v -= th[i] * th[i];
      v /= 2 * PRIOR_SD * PRIOR_SD;
      for (const o of this.obs) {
        if (o.pair) {
          const d = th[o.pair[0]] - th[o.pair[1]];
          if (o.y > 0) v += logSig(d - TIE);
          else if (o.y < 0) v += logSig(-d - TIE);
          else v += logSig(d + TIE) + logSig(TIE - d);     // 差一個常數，不影響最高點
        } else {
          let sum = 0;
          for (let t = o.rank.length - 1; t >= 0; t--) {
            const x = th[o.rank[t]];
            sum = sum === 0 ? Math.exp(x) : sum + Math.exp(x);
            v += x - Math.log(sum);
          }
        }
      }
      return v;
    }

    curvature(th) {
      const n = this.n, g = new Float64Array(n), H = new Float64Array(n * n);
      const pr = 1 / (PRIOR_SD * PRIOR_SD);
      for (let i = 0; i < n; i++) { g[i] = -pr * th[i]; H[i * n + i] = pr; }
      for (const o of this.obs) {
        if (o.pair) {
          const [a, b] = o.pair, d = th[a] - th[b];
          let gd, h;
          if (o.y > 0) { const s = sig(d - TIE); gd = 1 - s; h = s * (1 - s); }
          else if (o.y < 0) { const s = sig(-d - TIE); gd = s - 1; h = s * (1 - s); }
          else { const u = sig(d + TIE), w = sig(d - TIE); gd = 1 - u - w; h = u * (1 - u) + w * (1 - w); }
          g[a] += gd; g[b] -= gd;
          H[a * n + a] += h; H[b * n + b] += h; H[a * n + b] -= h; H[b * n + a] -= h;
        } else {
          for (let t = 0; t < o.rank.length - 1; t++) {
            const set = o.rank.slice(t), e = set.map((i) => Math.exp(th[i]));
            const sum = e.reduce((x, y) => x + y, 0);
            g[set[0]] += 1;
            set.forEach((i, x) => {
              const p = e[x] / sum;
              g[i] -= p;
              H[i * n + i] += p;
              set.forEach((j, y) => { H[i * n + j] -= p * e[y] / sum; });
            });
          }
        }
      }
      return { g, H };
    }

    fit() {
      if (!this.dirty) return;
      const n = this.n;
      let th = this.theta, f = this.logPost(th);
      for (let it = 0; it < 30; it++) {
        const { g, H } = this.curvature(th);
        const step = solve(cholesky(H, n), n, g);
        let t = 1, next, fn;
        do {
          next = th.map((x, i) => x + t * step[i]);
          fn = this.logPost(next);
          t /= 2;
        } while (fn < f - 1e-10 && t > 1e-6);
        const move = step.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
        if (fn >= f - 1e-10) { th = next; f = fn; }
        if (move < 1e-7) break;
      }
      const L = cholesky(this.curvature(th).H, n);
      this.theta = th;
      this.L = L;
      this.cov = inverse(L, n);
      this.sum = null;
      this.dirty = false;
    }

    /* 後驗抽樣：名次、分檔與各檔機率 */
    summary() {
      this.fit();
      if (this.sum) return this.sum;
      const n = this.n, K = TIERS.length, th = this.theta, rng = makeRng(20201);
      const sizes = tierSizes(n), tierOf = new Uint8Array(n);
      for (let t = 0, r = 0; t < K; t++) for (let c = 0; c < sizes[t]; c++) tierOf[r++] = t;

      const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => th[b] - th[a] || a - b);
      const rank = new Uint16Array(n), tier = new Uint8Array(n);
      order.forEach((i, r) => { rank[i] = r; tier[i] = tierOf[r]; });

      const hist = new Uint16Array(n * n), z = new Float64Array(n), idx = order.slice();
      for (let d = 0; d < DRAWS; d++) {
        for (let i = 0; i < n; i++) z[i] = rng.normal();
        const e = backward(this.L, n, z);
        for (let i = 0; i < n; i++) e[i] += th[i];
        idx.sort((a, b) => e[b] - e[a]);
        idx.forEach((i, r) => { hist[i * n + r]++; });
      }
      const tierP = [], lo = new Uint16Array(n), hi = new Uint16Array(n);
      let wobble = 0;
      for (let i = 0; i < n; i++) {
        const p = new Array(K).fill(0);
        let c = 0, seenLo = false, seenHi = false;
        for (let r = 0; r < n; r++) {
          const h = hist[i * n + r];
          p[tierOf[r]] += h / DRAWS;
          c += h;
          if (!seenLo && c >= DRAWS * 0.05) { lo[i] = r; seenLo = true; }
          if (!seenHi && c >= DRAWS * 0.95) { hi[i] = r; seenHi = true; }
        }
        tierP.push(p);
        wobble += 1 - Math.max(...p);
      }
      wobble /= n;

      /* τ：任取一對角色，模型對先後順序的平均把握（0 = 亂猜，1 = 完全確定） */
      let tau = 0;
      for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) {
        const m = Math.abs(th[i] - th[j]) / Math.sqrt(this.pairVar(i, j));
        tau += 2 * normCdf(m) - 1;
      }
      tau /= (n * (n - 1)) / 2;
      this.sum = { order, rank, tier, tierP, lo, hi, tau, wobble, sizes };
      return this.sum;
    }

    pairVar(i, j) {
      const n = this.n, C = this.cov;
      return Math.max(1e-9, C[i * n + i] + C[j * n + j] - 2 * C[i * n + j]);
    }

    /* 問 i 對 j 預期能得到多少資訊：後驗預測的熵 − 平均條件熵 */
    gain(i, j) {
      const mu = this.theta[i] - this.theta[j], sd = Math.sqrt(this.pairVar(i, j));
      let p = 0, h = 0;
      for (let k = 0; k < NODES.length; k++) {
        const q = sig(mu + sd * NODES[k][0]);
        p += NODES[k][1] * q;
        h += NODES[k][1] * entropy(q);
      }
      return Math.max(1e-6, entropy(p) - h);
    }

    /* 選出下一題的 k 位角色；recent 是上一題出現過的人，盡量錯開 */
    next(k, rng, recent) {
      this.fit();
      const n = this.n, warm = this.obs.length > 0, S = new Float64Array(n * n);
      const tp = warm ? this.summary().tierP : null;
      const just = new Set(recent || []);
      const load = Array.from(this.asked, (a, i) => (a === 0 ? 1.6 : 1 / (1 + 0.35 * a)) * (just.has(i) ? 0.35 : 1));
      let best = -1, pair = [0, 1];
      for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) {
        let v = this.gain(i, j);
        if (tp) {
          let same = 0;
          for (let t = 0; t < TIERS.length; t++) same += tp[i][t] * tp[j][t];
          v *= 0.3 + 0.7 * (1 - same);          // 幾乎確定同檔的兩人，不必再分高下
        }
        v *= (1 + 0.05 * rng()) / (1 + 3 * this.met[i * n + j]);
        S[i * n + j] = S[j * n + i] = v;
        const w = v * load[i] * load[j];
        if (w > best) { best = w; pair = [i, j]; }
      }
      const pick = pair.slice();
      while (pick.length < Math.min(k, n)) {
        let b = -1, who = -1;
        for (let c = 0; c < n; c++) {
          if (pick.includes(c)) continue;
          const v = pick.reduce((s, p) => s + S[p * n + c], 0) * load[c];
          if (v > b) { b = v; who = c; }
        }
        pick.push(who);
      }
      for (let i = pick.length - 1; i > 0; i--) {   // 打散位置，避免左右偏好
        const j = Math.floor(rng() * (i + 1));
        [pick[i], pick[j]] = [pick[j], pick[i]];
      }
      return pick;
    }
  }

  function entropy(p) {
    if (p <= 1e-12 || p >= 1 - 1e-12) return 0;
    return -p * Math.log(p) - (1 - p) * Math.log(1 - p);
  }
  function normCdf(x) {          // Abramowitz-Stegun 26.2.17，x ≥ 0
    const t = 1 / (1 + 0.2316419 * x);
    const q = t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
    return 1 - q * Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI);
  }
  /* 標準常態的數值積分節點（等距取樣後正規化） */
  const NODES = (() => {
    const xs = [];
    for (let x = -3; x <= 3.001; x += 0.6) xs.push([x, Math.exp(-x * x / 2)]);
    const s = xs.reduce((a, b) => a + b[1], 0);
    return xs.map(([x, w]) => [x, w / s]);
  })();

  root.Engine = { Ranker, makeRng, tierSizes, cholesky, solve, inverse, normCdf, TIERS, DRAWS };
  if (typeof module !== 'undefined') module.exports = root.Engine;
})(typeof window !== 'undefined' ? window : globalThis);
