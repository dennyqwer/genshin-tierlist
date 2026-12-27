/* 分享長圖：直接用 Canvas 繪製，不依賴外部函式庫 */
(function () {
  'use strict';
  const W = 1080, PAD = 52, IN = W - PAD * 2;
  const SERIF = '"Noto Serif TC","Source Han Serif TC","Songti TC","Microsoft JhengHei",serif';
  const SANS = '"Noto Sans TC","PingFang TC","Microsoft JhengHei",sans-serif';
  const INK = '#f3ecdc', DIM = '#a9afc6', GOLD = '#e2c48a';
  const TIER_COLOR = ['#f0c14b', '#e58f5a', '#8fb7ea', '#8d95b3', '#8a869f'];
  const CARD_W = [132, 112, 104, 96, 96];
  const isFile = location.protocol === 'file:';

  const loadImage = (src) => new Promise((ok, no) => {
    const im = new Image();
    im.onload = () => ok(im);
    im.onerror = () => no(new Error('圖片載入失敗：' + src.slice(0, 80)));
    im.src = src;
  });
  function loadInline() {        // file:// 的圖片會讓畫布無法匯出，改用內嵌的半身圖
    if (window.BUST_INLINE) return Promise.resolve();
    return new Promise((ok, no) => {
      const s = document.createElement('script');
      s.src = 'js/bust-inline.js'; s.onload = ok; s.onerror = () => no(new Error('內嵌圖片載入失敗'));
      document.head.append(s);
    });
  }

  function draw(c, R, art, C) {
    const { items, sum, xp, tiers } = R, top = sum.order;
    let y = 0;
    const font = (size, family, bold) => { c.font = `${bold ? '700 ' : ''}${size}px ${family}`; };
    const text = (s, x, yy, color, align) => { c.fillStyle = color; c.textAlign = align || 'left'; c.textBaseline = 'alphabetic'; c.fillText(s, x, yy); };
    const fit = (s, max) => { let t = s; while (t.length > 1 && c.measureText(t).width > max) t = t.slice(0, -1); return t === s ? s : t.slice(0, -1) + '…'; };
    function wrap(s, x, max, lh, color) {
      let line = '';
      for (const ch of s) {
        if (c.measureText(line + ch).width > max && !'，。、；」！？'.includes(ch)) { text(line, x, y, color); y += lh; line = ''; }
        line += ch;
      }
      text(line, x, y, color); y += lh;
    }
    function frame(it, x, yy, w, h, r, paint) {
      c.save();
      c.beginPath(); c.roundRect(x, yy, w, h, r); c.clip();
      const g = c.createLinearGradient(0, yy, 0, yy + h);
      g.addColorStop(0, C.EL[it.element]); g.addColorStop(1, '#11162a');
      c.fillStyle = '#1a2040'; c.fillRect(x, yy, w, h);
      c.globalAlpha = 0.6; c.fillStyle = g; c.fillRect(x, yy, w, h); c.globalAlpha = 1;
      paint();
      c.fillStyle = C.RARE[it.rarity]; c.fillRect(x, yy + h - 4, w, 4);
      c.restore();
    }
    function bust(i, x, yy, w, h) {
      const it = items[i], im = art.bust[i];
      frame(it, x, yy, w, h, 9, () => {
        const s = Math.max(w / im.width, h / im.height), sw = w / s, sh = h / s;
        c.drawImage(im, (im.width - sw) / 2, (im.height - sh) * 0.28, sw, sh, x, yy, w, h);
      });
    }
    function named(i, x, yy, w) {
      const h = w * 4 / 3;
      bust(i, x, yy, w, h);
      font(w > 130 ? 21 : 18, SANS);
      text(fit(items[i].name, w), x + w / 2, yy + h + 25, INK, 'center');
      return h + 36;
    }
    const heading = (s) => { y += 66; font(36, SERIF, true); text(s, PAD, y, INK); y += 26; };

    /* 標題 */
    y = 78; font(30, SERIF, true); text('從夯到拉 · 原神 XP 報告', PAD, y, GOLD);
    y += 92; font(76, SERIF, true);
    const title = xp.enough ? xp.title : `${items[top[0]].name}推`;
    while (c.measureText(title).width > IN) font(parseInt(c.font.match(/(\d+)px/)[1], 10) - 4, SERIF, true);
    text(title, PAD, y, '#f6cf6b');
    y += 44; font(24, SANS);
    text(`${xp.enough ? `${xp.code} · ${xp.kind} · ` : ''}${items.length} 位角色 · ${R.quality.n} 題 · 排名把握 τ ${sum.tau.toFixed(2)}`, PAD, y, DIM);
    y += 26;

    /* 第一名 */
    const first = items[top[0]], hh = 600;
    if (art.full) {
      frame(first, PAD, y, IN, hh, 18, () => {
        const [x0, y0, x1, y1] = first.box, s = Math.min((IN - 40) / (x1 - x0), (hh - 24) / (y1 - y0));
        c.drawImage(art.full, PAD + IN * 0.56 - s * (x0 + x1) / 2, y + hh / 2 - s * (y0 + y1) / 2, 2048 * s, 1024 * s);
        const g = c.createLinearGradient(PAD, 0, PAD + 420, 0);
        g.addColorStop(0, '#0a0d1ce0'); g.addColorStop(1, '#0a0d1c00');
        c.fillStyle = g; c.fillRect(PAD, y, 420, hh);
      });
      font(26, SANS, true); text('最喜歡', PAD + 34, y + hh - 118, GOLD);
      font(60, SERIF, true); text(first.name, PAD + 32, y + hh - 50, INK);
      y += hh + 18;
      const w = (IN - 3 * 16) / 4;
      top.slice(1, 5).forEach((i, k) => named(i, PAD + k * (w + 16), y, w));
      y += w * 4 / 3 + 36;
    } else {
      const w = (IN - 4 * 14) / 5;
      top.slice(0, 5).forEach((i, k) => named(i, PAD + k * (w + 14), y, w));
      y += w * 4 / 3 + 36;
    }
    if (xp.enough) { y += 34; font(26, SANS); xp.lines.forEach((l) => { wrap(l, PAD, IN, 40, INK); }); y -= 20; }

    /* 五檔 */
    heading('五檔名單');
    tiers.forEach((t, k) => {
      c.fillStyle = 'rgba(226,196,138,.26)'; c.fillRect(PAD, y, IN, 1);
      y += 22;
      font(34, SERIF, true); text(t.name, PAD, y + 34, TIER_COLOR[k]);
      font(19, SANS); text(`${t.ids.length} 位`, PAD, y + 66, DIM); text(t.sub, PAD, y + 92, DIM);
      const x0 = PAD + 124, room = IN - 124, gap = 10, cols = Math.floor((room + gap) / (CARD_W[k] + gap)), w = (room - (cols - 1) * gap) / cols;
      t.ids.forEach((i, m) => named(i, x0 + (m % cols) * (w + gap), y + Math.floor(m / cols) * (w * 4 / 3 + 42), w));
      y += Math.ceil(t.ids.length / cols) * (w * 4 / 3 + 42) + 12;
    });

    /* 口味 */
    if (xp.enough) {
      heading('你的口味');
      const dims = xp.dims.slice(0, 6), max = Math.max(0.4, ...dims.flatMap((d) => d.rows.map((r) => Math.abs(r.eff)))), cw = (IN - 48) / 2;
      for (let k = 0; k < dims.length; k += 2) {
        const y0 = y; let bottom = y;
        dims.slice(k, k + 2).forEach((d, side) => {
          const x = PAD + side * (cw + 48); let yy = y0 + 34;
          font(25, SERIF, true); text(d.label, x, yy, GOLD); yy += 12;
          d.rows.forEach((r) => {
            yy += 32; font(20, SANS, r.strong); const col = r.strong ? '#ffe1a0' : INK;
            text(r.value, x, yy, col); text(window.Analysis.signed(r.eff), x + cw, yy, col, 'right');
            const mid = x + 92 + (cw - 92 - 78) / 2, half = (cw - 92 - 78) / 2, len = Math.abs(r.eff) / max * half;
            c.fillStyle = 'rgba(255,255,255,.08)'; c.fillRect(mid - half, yy - 12, half * 2, 9);
            c.fillStyle = r.eff >= 0 ? GOLD : '#7f8fc9'; c.fillRect(r.eff >= 0 ? mid : mid - len, yy - 12, len, 9);
          });
          bottom = Math.max(bottom, yy);
        });
        y = bottom + 22;
      }
      const odd = [['比預期更喜歡', xp.loved], ['比預期更不喜歡', xp.cold]].filter((o) => o[1].length);
      if (odd.length) {
        heading('說不清的部分');
        let h = 0;
        odd.forEach(([label, list], side) => {
          const x = PAD + side * (cw + 48), w = (cw - 3 * 10) / 4;
          font(22, SANS); text(label, x, y + 26, DIM);
          list.forEach((o, m) => { h = Math.max(h, named(o.i, x + m * (w + 10), y + 44, w)); });
        });
        y += 44 + h;
      }
    }

    y += 56; font(19, SANS);
    text(`${new Date().toLocaleDateString('zh-TW')} · 這是當下的個人喜好，不是強度排名`, W / 2, y, DIM, 'center'); y += 30;
    text('非官方粉絲作品，與 HoYoverse 無關。角色與圖像版權屬於 HoYoverse', W / 2, y, DIM, 'center');
    return y + 48;
  }

  async function render(R, C) {
    if (isFile) await loadInline();
    const art = { full: null, bust: [] };
    art.bust = await Promise.all(R.items.map((it) => loadImage(isFile ? window.BUST_INLINE[it.key] : C.bustURL(it))));
    if (!isFile) art.full = await loadImage(C.fullURL(R.items[R.sum.order[0]]));
    if (document.fonts) await document.fonts.ready;

    const probe = document.createElement('canvas');
    probe.width = probe.height = 8;                      // 先在小畫布上走一遍，量出總高度
    const H = Math.ceil(draw(probe.getContext('2d'), R, art, C));
    const scale = Math.min(1.5, Math.sqrt(16e6 / (W * H)));   // iOS 的畫布上限約 1677 萬像素
    const cv = document.createElement('canvas');
    cv.width = Math.round(W * scale); cv.height = Math.round(H * scale);
    const c = cv.getContext('2d');
    c.scale(scale, scale);
    c.imageSmoothingQuality = 'high';
    const g = c.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#263059'); g.addColorStop(Math.min(1, 1100 / H), '#141a35'); g.addColorStop(1, '#0c1022');
    c.fillStyle = g; c.fillRect(0, 0, W, H);
    draw(c, R, art, C);
    return new Promise((ok, no) => cv.toBlob((b) => (b ? ok(b) : no(new Error('匯出失敗'))), 'image/jpeg', 0.9));
  }

  window.Share = { render };
})();
