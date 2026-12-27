/* 介面：選角、答題、報告、存檔 */
(function () {
  'use strict';
  const { items: ALL, attrs: ATTRS, updated } = window.DATA;
  const { Ranker, makeRng } = window.Engine;
  const { analyze, signed } = window.Analysis;
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => [...(r || document).querySelectorAll(s)];
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const BY_ID = new Map(ALL.map((it) => [it.id, it]));

  const STORE = 'genshin-tierlist.v1';
  const MIN_ITEMS = 8;
  /* 平均每檔不確定度：開局約 0.68，降到 0.38 出基礎報告，0.24 算精細 */
  const START = 0.68, BASIC = 0.38, FINE = 0.24;
  const MODES = [
    { k: 2, name: '1v1', note: '二選一，最輕鬆，題數最多', per: 3.1 },
    { k: 3, name: '3 位排序', note: '一次排三位，負擔不大', per: 1.6 },
    { k: 4, name: '4 位排序', note: '題數和負擔最均衡', per: 0.9 },
    { k: 5, name: '5 位排序', note: '題數最少，最花腦力', per: 0.57 },
  ];
  const TIERS = ['夯', '頂級', '人上人', 'NPC', '拉完了'];
  const EL = { 火: '#f0783c', 水: '#43b4ee', 風: '#5fd3ad', 雷: '#b083e6', 草: '#9ccb3b', 冰: '#8fd3ea', 岩: '#e8ae3a', 多元素: '#b9b6c9' };
  const RARE = { 五星: '#dba655', 四星: '#a07bd6' };

  const vars = (it) => `--el:${EL[it.element]};--rare:${RARE[it.rarity]}`;
  const bustURL = (it) => `assets/bust/${it.key}.webp`;
  const fullURL = (it) => `assets/full/${it.key}.webp`;
  const boxVars = (it) => it.box.map((v, i) => `--${['x0', 'y0', 'x1', 'y1'][i]}:${v / 1024}`).join(';');
  const meta = (it) => `<i>${it.rarity} · </i>${it.element}<em> · ${it.weapon}</em>`;

  function cardHTML(it, full, tag, extra) {
    return `<${tag} class="card${full ? ' fullart' : ''}" style="${vars(it)}" ${extra || ''}>
      <img class="bust" src="${bustURL(it)}" alt="" draggable="false">
      <img class="full" ${full ? '' : 'data-'}src="${fullURL(it)}" style="${boxVars(it)}" alt="" draggable="false">
      <span class="badge"></span><div class="cap"><strong>${esc(it.name)}</strong><span>${meta(it)}</span></div></${tag}>`;
  }
  const miniHTML = (it, extra, note, cls) => `<button class="mini ${cls || ''}" style="${vars(it)}" ${extra || ''}><span class="pic"><img src="${bustURL(it)}" alt="" loading="lazy" draggable="false"></span>${note || ''}<span>${esc(it.name)}</span></button>`;

  let toastTimer;
  function toast(msg) {
    $('#toast').textContent = msg;
    $('#toast').classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $('#toast').classList.remove('show'), 2200);
  }
  function confirmBox(title, text, no, yes) {
    const d = $('#dlg');
    $('h2', d).textContent = title; $('p', d).textContent = text;
    const [a, b] = $$('button', d);
    a.textContent = no; b.textContent = yes;
    return new Promise((done) => {
      const end = (v) => () => { if (d.open) d.close(); done(v); };
      a.onclick = end('no'); b.onclick = end('yes');
      d.onclose = end('no');         // 按 Esc 關閉
      d.showModal(); b.focus();
    });
  }

  /* ================= 一局 ================= */
  let S = null;                  // {items, k, ranker, log, pending, screen, prompted, spec}
  let rng = makeRng((Date.now() ^ (Math.random() * 2 ** 32)) >>> 0);

  function newSession(items, k, spec) {
    return { items, k, spec, ranker: new Ranker(items.length), log: [], pending: null, screen: 'play', prompted: false };
  }
  const toObs = (a) => (a.y === undefined ? { rank: a.r } : { pair: a.s, y: a.y });

  let storageOK = true;
  function save() {
    if (!S) return;
    try {
      localStorage.setItem(STORE, JSON.stringify({
        ids: S.items.map((i) => i.id), k: S.k, log: S.log, pending: S.pending, screen: S.screen, prompted: S.prompted, spec: S.spec,
      }));
    } catch (e) {
      if (storageOK) toast('瀏覽器不允許存檔，關掉頁面後進度會消失');
      storageOK = false;
    }
  }
  function load() {
    try {
      const d = JSON.parse(localStorage.getItem(STORE));
      if (!d) return null;
      const items = d.ids.map((id) => BY_ID.get(id)), n = items.length;
      const valid = (s) => Array.isArray(s) && s.length === d.k && new Set(s).size === d.k && s.every((i) => Number.isInteger(i) && i >= 0 && i < n);
      if (n < MIN_ITEMS || items.includes(undefined) || !MODES.some((m) => m.k === d.k)) return null;
      const s = newSession(items, d.k, d.spec);
      for (const a of d.log) {
        if (!valid(a.s) || (d.k === 2 ? ![1, 0, -1].includes(a.y) : !valid(a.r))) return null;
        s.log.push(a); s.ranker.add(toObs(a));
      }
      s.pending = valid(d.pending) ? d.pending : null;
      s.screen = d.screen; s.prompted = !!d.prompted;
      return s;
    } catch (e) { return null; }
  }

  function progress() {
    const n = S.items.length, per = MODES.find((m) => m.k === S.k).per, total = Math.round(n * per);
    if (!S.log.length) return { p: 0, left: total, basic: false, fine: false, decided: 0, tau: 0 };
    const sum = S.ranker.summary(), w = sum.wobble, seen = S.ranker.asked.every((x) => x > 0);
    const basic = seen && w <= BASIC;
    return {
      p: Math.min(1, Math.max(0, (START - w) / (START - FINE))), basic, fine: seen && w <= FINE, tau: sum.tau,
      left: Math.max(1, Math.round(total * Math.min(1, (w - BASIC) / (START - BASIC))), Math.ceil(S.ranker.asked.filter((x) => !x).length / S.k)),
      decided: sum.tierP.filter((p) => Math.max(...p) > 0.75).length,
    };
  }

  function show(name) {
    for (const id of ['home', 'play', 'report']) $(`#${id}`).hidden = id !== name;
    scrollTo(0, 0);
    if (S && name !== 'home') { S.screen = name; save(); }
  }

  /* ================= 首頁 ================= */
  const W = { tab: 'all', filters: {}, custom: new Set(), k: 4 };
  const match = (it, skip) => Object.entries(W.filters).every(([k, v]) => k === skip || v.includes(it[k]));
  const chosen = () => (W.tab === 'custom' ? ALL.filter((i) => W.custom.has(i.id)) : ALL.filter((i) => match(i)));
  const estimate = (n, k) => Math.round(n * MODES.find((m) => m.k === k).per);

  function renderHome() {
    const list = chosen(), n = list.length, tabs = [['all', '全部'], ...ATTRS.map((a) => [a.key, a.label]), ['custom', '自選']];
    $('#tabs').innerHTML = tabs.map(([k, l]) => `<button aria-selected="${W.tab === k}" class="${W.filters[k] ? 'has' : ''}" data-tab="${k}">${l}</button>`).join('');
    const attr = ATTRS.find((a) => a.key === W.tab);
    $('#values').innerHTML = attr ? attr.values.map((v) => {
      const on = (W.filters[attr.key] || []).includes(v), c = ALL.filter((i) => match(i, attr.key) && i[attr.key] === v).length;
      return `<button data-value="${v}" aria-pressed="${on}" ${c || on ? '' : 'disabled'}>${v}<em>${c}</em></button>`;
    }).join('') : '';
    $('#active').innerHTML = W.tab === 'custom' ? '' : ATTRS.flatMap((a) => (W.filters[a.key] || []).map((v) => `<button data-drop="${a.key}" data-value="${v}" aria-label="移除 ${v}">${a.label}：${v} ✕</button>`)).join('');
    $('#custom').hidden = W.tab !== 'custom';
    if (W.tab === 'custom') $$('#pickgrid .mini').forEach((b) => b.setAttribute('aria-pressed', W.custom.has(b.dataset.id)));
    $('#count').textContent = n;
    $('#clear').hidden = W.tab === 'custom' || !Object.keys(W.filters).length;
    $('#modes').innerHTML = MODES.map((m) => `<button data-k="${m.k}" aria-pressed="${W.k === m.k}"><b>${m.name}</b><span>${m.note}</span>${n >= MIN_ITEMS ? `<em>約 ${estimate(n, m.k)} 題</em>` : ''}</button>`).join('');
    $('#start').disabled = n < MIN_ITEMS;
    const five = ALL.filter((i) => i.rarity === '五星').length;
    $('#estimate').innerHTML = n < MIN_ITEMS ? `至少要選 ${MIN_ITEMS} 位角色。`
      : `大約 ${estimate(n, W.k)} 題、點 ${estimate(n, W.k) * Math.max(1, W.k - 1)} 下可以看基礎報告。`
        + (n === ALL.length ? `<br>想快一點，可以<button class="link" id="only5">只排五星（${five} 位，約 ${estimate(five, W.k)} 題）</button>` : '');
    const step = Math.max(1, list.length / 11);
    $('#strip').innerHTML = list.length ? Array.from({ length: Math.min(11, list.length) }, (_, i) => list[Math.floor(i * step)])
      .map((it) => `<div style="${vars(it)}"><img src="${bustURL(it)}" alt=""></div>`).join('') : '';
    const r = $('#resume');
    r.hidden = !(S && S.log.length);
    if (S) r.textContent = `繼續上次：${S.items.length} 位，已答 ${S.log.length} 題`;
  }
  function filterPicks() {
    const q = $('#search').value.trim();
    $$('#pickgrid .mini').forEach((b) => { b.hidden = !BY_ID.get(b.dataset.id).name.includes(q); });
  }
  function initHome() {
    $('#intro').textContent = `${ALL.length} 位角色，沒有標準答案，只看你更喜歡誰。不用排完，過了基礎線就能看報告；所有計算和紀錄都只留在這台裝置。`;
    $('#credit').innerHTML = `角色資料與立繪來自 <a href="https://gi.yatta.moe/" rel="noreferrer">Project Yatta</a>，更新於 ${updated}。玩法參考 <a href="https://dsk1d2a.github.io/conghangdala/" rel="noreferrer">從夯到拉 · 角色喜好報告</a>與其<a href="https://kakikiku676767.github.io/conghangdala-mingchao/" rel="noreferrer">鳴潮版</a>，程式為獨立重寫。<br>非官方的粉絲作品，與 HoYoverse 無關；《原神》的角色、名稱與圖像版權屬於 HoYoverse。`;
    $('#pickgrid').innerHTML = ALL.map((it) => miniHTML(it, `data-id="${it.id}"`)).join('');
    $('#home').addEventListener('click', async (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const d = b.dataset;
      if (d.tab) {
        if (d.tab === 'custom' && W.tab !== 'custom' && Object.keys(W.filters).length) W.custom = new Set(chosen().map((i) => i.id));
        if (d.tab === 'all') W.filters = {};
        W.tab = d.tab;
      } else if (d.drop || (d.value && b.parentNode.id === 'values')) {
        const k = d.drop || W.tab, cur = W.filters[k] || [];
        const next = cur.includes(d.value) ? cur.filter((v) => v !== d.value) : [...cur, d.value];
        if (next.length) W.filters[k] = next; else delete W.filters[k];
      } else if (d.id) { if (!W.custom.delete(d.id)) W.custom.add(d.id); }
      else if (d.k) W.k = +d.k;
      else if (b.id === 'pickall') $$('#pickgrid .mini:not([hidden])').forEach((x) => W.custom.add(x.dataset.id));
      else if (b.id === 'picknone') W.custom.clear();
      else if (b.id === 'clear') W.filters = {};
      else if (b.id === 'only5') { W.filters = { rarity: ['五星'] }; W.tab = 'rarity'; }
      else if (b.id === 'resume') { S.screen === 'report' ? openReport() : openPlay(); return; }
      else if (b.id === 'start') {
        if (S && S.log.length && await confirmBox('要開始新的一局嗎？', `上次排到一半的進度（${S.log.length} 題）會被清除。`, '取消', '開始新局') !== 'yes') return;
        S = newSession(chosen(), W.k, { tab: W.tab, filters: W.filters, custom: [...W.custom], k: W.k });
        openPlay(); return;
      }
      renderHome();
    });
    $('#search').oninput = filterPicks;
  }
  function openHome() {
    if (S && S.spec) Object.assign(W, { tab: S.spec.tab, filters: { ...S.spec.filters }, custom: new Set(S.spec.custom), k: S.spec.k });
    renderHome(); show('home');
  }

  /* ================= 答題 ================= */
  let picked = [], busy = false, shownAt = 0, held = false, holdTimer;
  const phone = matchMedia('(max-width:700px)'), touch = matchMedia('(hover:none)');

  function openPlay() { show('play'); nextQuestion(); }

  function nextQuestion() {
    if (!S.pending) {
      const last = S.log[S.log.length - 1];
      S.pending = S.ranker.next(S.k, rng, last && last.s);
    }
    picked = []; busy = false; save();
    drawQuestion(); drawProgress();
    shownAt = performance.now();
  }
  function drawQuestion() {
    const duel = S.k === 2, its = S.pending.map((i) => S.items[i]), box = $('#cards');
    const full = duel || (S.k === 3 && phone.matches);
    box.className = duel ? 'duel' : `rank k${S.k}`;
    box.style.setProperty('--k', S.k);
    const cards = its.map((it, i) => cardHTML(it, full, 'button', `data-n="${i}"`));
    box.innerHTML = duel ? `${cards[0]}<div class="mid"><em>VS</em><button class="tie" data-n="-1">差不多</button></div>${cards[1]}` : cards.join('');
    $('#ask').textContent = duel ? '你更喜歡誰？' : '從最喜歡的開始，依序點選';
    paintPicks();
  }
  function paintPicks() {
    $$('#cards .card').forEach((c) => {
      const r = picked.indexOf(+c.dataset.n);
      c.classList.toggle('on', r >= 0);
      if (r >= 0) $('.badge', c).textContent = r + 1;
    });
    const left = S.k - 1 - picked.length;
    $('#hint').textContent = S.k === 2 ? (touch.matches ? '' : '鍵盤 ← 選左，→ 選右，空白鍵差不多')
      : picked.length ? (left > 0 ? `還要選 ${left} 位，再點一次可取消` : '')
        : (touch.matches ? '長按卡片可看全身' : `滑鼠停在卡片上可看全身，也可以按數字鍵 1–${S.k}`);
  }
  function drawProgress() {
    const p = progress(), n = S.items.length;
    $('#fill').style.width = `${p.p * 100}%`;
    $('#tick').style.left = `${(START - BASIC) / (START - FINE) * 100}%`;
    $('#ptext').textContent = (p.fine ? '已達精細線，報告很穩了' : p.basic ? '已過基礎線，繼續排會更準' : `大約再 ${p.left} 題可看基礎報告`)
      + ` · 已答 ${S.log.length} 題 · 已定檔 ${p.decided}/${n}`;
    $('#undo').disabled = !S.log.length;
    return p;
  }
  function commit(answer) {
    if (busy) return;
    busy = true;
    const a = { s: S.pending, ...answer, t: Math.round(Math.min(120000, performance.now() - shownAt)) };
    setTimeout(async () => {
      S.log.push(a); S.ranker.add(toObs(a)); S.pending = null;
      nextQuestion();
      if (!S.prompted && progress().basic) {
        S.prompted = true; save();
        const go = await confirmBox('可以看報告了', '現在已經能分出你喜歡和不喜歡的角色。繼續排的話，卡在兩檔之間的角色會更準。', '繼續排', '看報告');
        shownAt = performance.now();
        if (go === 'yes') openReport();
      }
    }, 170);
  }
  function choose(n) {
    if (busy) return;
    if (S.k === 2) {
      $$('#cards .card').forEach((c, i) => c.classList.add(i === n ? 'on' : 'off'));
      if (n < 0) $('.tie').classList.add('on');
      commit({ y: n < 0 ? 0 : n === 0 ? 1 : -1 });
      return;
    }
    if (picked.includes(n)) picked = picked.filter((x) => x !== n);
    else picked.push(n);
    if (picked.length === S.k - 1) picked.push(S.pending.findIndex((_, i) => !picked.includes(i)));
    paintPicks();
    if (picked.length === S.k) commit({ r: picked.map((i) => S.pending[i]) });
  }
  function undo() {
    if (busy || !S.log.length) return;
    if (picked.length) { picked = []; paintPicks(); return; }
    const a = S.log.pop();
    S.ranker.undo(); S.pending = a.s;
    nextQuestion();
  }

  function initPlay() {
    const box = $('#cards');
    const cardOf = (e) => e.target.closest('.rank .card:not(.fullart)');
    const peek = (c, ms) => {
      clearTimeout(holdTimer);
      const f = $('.full', c);
      holdTimer = setTimeout(() => {
        held = true;
        if (!f.src) f.src = f.dataset.src;
        f.decode().catch(() => {}).then(() => { if (held) c.classList.add('peek'); });
      }, ms);
    };
    const unpeek = () => { clearTimeout(holdTimer); held = false; $$('.peek', box).forEach((c) => c.classList.remove('peek')); };
    let swallow = false;
    box.addEventListener('pointerover', (e) => { const c = cardOf(e); if (c && e.pointerType === 'mouse' && !c.contains(e.relatedTarget)) { unpeek(); peek(c, 450); } });
    box.addEventListener('pointerout', (e) => { const c = cardOf(e); if (c && !c.contains(e.relatedTarget)) unpeek(); });
    box.addEventListener('pointerdown', (e) => { swallow = false; const c = cardOf(e); if (c && e.pointerType !== 'mouse') peek(c, 350); });
    box.addEventListener('pointerup', (e) => { if (e.pointerType !== 'mouse') { swallow = held; unpeek(); } });
    box.addEventListener('pointercancel', unpeek);
    box.addEventListener('contextmenu', (e) => e.preventDefault());
    box.addEventListener('click', (e) => {
      const b = e.target.closest('[data-n]');
      if (swallow) { swallow = false; return; }     // 長按看全身之後放開，不算選取
      if (b) choose(+b.dataset.n);
    });
    phone.addEventListener('change', () => { if (S && !$('#play').hidden && !busy) { picked = []; drawQuestion(); } });
    $('#undo').onclick = undo;
    $('#tohome').onclick = () => openHome();
    $('#toreport').onclick = () => (S.log.length ? openReport() : toast('先答幾題，報告才有內容'));
    addEventListener('keydown', (e) => {
      if ($('#play').hidden || e.repeat || $('dialog[open]')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const n = S.k === 2 ? { ArrowLeft: 0, ArrowRight: 1, ' ': -1 }[e.key] : (e.key >= '1' && e.key <= String(S.k) ? e.key - 1 : undefined);
      if (n !== undefined) { e.preventDefault(); choose(n); }
    });
  }

  /* ================= 報告 ================= */
  function quality() {
    const L = S.log, th = S.ranker.theta, t = L.map((a) => a.t).sort((a, b) => a - b);
    let bad = 0, all = 0;
    for (const a of L) {
      const seq = a.y === undefined ? a.r : a.y > 0 ? a.s : a.y < 0 ? [a.s[1], a.s[0]] : [];
      seq.forEach((i, x) => seq.slice(x + 1).forEach((j) => { all++; if (th[i] < th[j]) bad++; }));
    }
    const q = { n: L.length, median: t[t.length >> 1] / 1000, minutes: t.reduce((a, b) => a + b, 0) / 60000, clash: all ? bad / all : 0, seen: S.ranker.asked.filter((x) => x).length };
    if (S.k === 2) {
      const won = L.filter((a) => a.y);
      q.tie = 1 - won.length / L.length;
      q.left = won.length ? won.filter((a) => a.y > 0).length / won.length : 0.5;
    }
    return q;
  }
  function buildReport() {
    const sum = S.ranker.summary(), xp = analyze(S.items, S.ranker.theta, sum.tier, ATTRS), n = S.items.length;
    let c = 0;
    const tiers = sum.sizes.map((size, t) => {
      const ids = sum.order.slice(c, c + size); c += size;
      return { name: TIERS[t], ids, sub: t < 4 ? `前 ${Math.round(c / n * 100)}%` : `後 ${Math.round(size / n * 100)}%` };
    });
    return { items: S.items, mode: MODES.find((m) => m.k === S.k).name, sum, xp, tiers, quality: quality(), progress: progress(), updated };
  }
  const pct = (x) => `${Math.round(x * 100)}%`;

  function openReport() {
    const R = buildReport(), { items, sum, xp, tiers, quality: q, progress: p } = R, n = items.length, top = sum.order;
    const unsure = (i) => Math.max(...sum.tierP[i]) < 0.6;
    const cell = (i, note) => miniHTML(items[i], `data-i="${i}"`, note, unsure(i) ? 'amb' : '');
    const bar = (r, max) => `<div class="row${r.strong ? ' s' : ''}"><span>${r.value}</span><div class="axis"><i class="${r.eff >= 0 ? 'p' : 'n'}" style="width:${Math.abs(r.eff) / max * 50}%"></i></div><span class="num">${signed(r.eff)} <small>${r.n} 位</small></span></div>`;
    const max = xp.enough ? Math.max(0.4, ...xp.dims.flatMap((d) => d.rows.map((r) => Math.abs(r.eff)))) : 1;
    const odd = (list, title) => (list.length ? `<div><h3>${title}</h3><div class="grid">${list.map((o) => `<div>${miniHTML(items[o.i], `data-i="${o.i}"`)}<small>實際第 ${o.rank}，標籤預測第 ${o.expected}</small></div>`).join('')}</div></div>` : '');
    const stat = (v, l, bad) => `<div class="${bad ? 'bad' : ''}"><b>${v}</b><span>${l}</span></div>`;

    $('#rbody').innerHTML = `
      ${p.basic ? '' : '<p class="warn">還沒到基礎線，這份名單會再變動。繼續排幾題會更準。</p>'}
      <div class="hero">
        ${cardHTML(items[top[0]], true, 'button', `data-i="${top[0]}" aria-label="第一名 ${esc(items[top[0]].name)}，看詳細"`)}
        <div>
          ${xp.enough ? `<h1>${esc(xp.title)}</h1><p class="sub">${xp.code} · ${xp.kind}</p><ul>${xp.lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`
    : `<h1>${esc(items[top[0]].name)}推</h1><p class="sub">範圍內不到 ${xp.min} 位角色，看不出口味傾向，所以沒有稱號。</p>`}
          <div class="next4">${top.slice(1, 5).map((i) => cell(i)).join('')}</div>
        </div>
      </div>
      <section><h2>五檔名單</h2><p class="note">依排名比例切檔。標示「?」的角色還在相鄰兩檔之間搖擺。點角色可以看詳細。</p>
        ${tiers.map((t, k) => `<div class="tier" style="--c:var(--t${k})"><header><h3>${t.name}</h3><p>${t.ids.length} 位 · ${t.sub}</p></header><div class="grid" style="--s:${[132, 108, 92, 84, 84][k]}px">${t.ids.map((i) => cell(i)).join('')}</div></div>`).join('')}
      </section>
      ${xp.enough ? `<section><h2>你的口味</h2><p class="note">每組角色的平均喜好分和全體相比。往右是更喜歡，往左是比較不喜歡；亮色字代表差距夠明顯，不像是巧合。</p>
        <div class="dims">${xp.dims.map((d) => `<div class="dim"><h3>${d.label}</h3><p>${esc(d.text)}</p>${d.rows.map((r) => bar(r, max)).join('')}</div>`).join('')}</div></section>` : ''}
      ${xp.enough && (xp.loved.length || xp.cold.length) ? `<section><h2>說不清的部分</h2><p class="note">標籤解釋不了的角色，喜歡或不喜歡都和你平常的口味不同。</p><div class="odd">${odd(xp.loved, '比預期更喜歡')}${odd(xp.cold, '比預期更不喜歡')}</div></section>` : ''}
      <section><h2>這局的作答</h2><p class="note">${R.mode}，${n} 位角色，花了${q.minutes < 1 ? '不到 1' : `約 ${Math.round(q.minutes)}`} 分鐘。</p><div class="stats">
        ${stat(q.n, '題')}${stat(`${q.seen}/${n}`, '出現過的角色', q.seen < n)}${stat(sum.tau.toFixed(2), '排名把握 τ')}${stat(`${p.decided}/${n}`, '已定檔')}
        ${stat(`${q.median.toFixed(1)} 秒`, '每題中位時間')}${stat(pct(q.clash), '前後矛盾', q.clash > 0.3)}
        ${q.tie === undefined ? '' : stat(pct(q.tie), '選「差不多」', q.tie > 0.4) + stat(pct(q.left), '選左邊的比例', q.n >= 30 && Math.abs(q.left - 0.5) > 0.15)}
      </div></section>
      <section><h2>怎麼看這份報告</h2>
        <details><summary>五檔是怎麼分的？</summary><p>依排名固定切成大約 5%、15%、30%、30%、20%。所以檔次代表相對位置，被分到「拉完了」不代表你討厭那位角色。不到 12 位時會盡量平均分。</p></details>
        <details><summary>排名把握 τ 是什麼？</summary><p>隨便抽兩位角色，模型對誰排前面的把握程度。0 是亂猜，1 是完全確定；現在的 ${sum.tau.toFixed(2)} 相當於平均有 ${pct((1 + sum.tau) / 2)} 的把握。</p></details>
        <details><summary>稱號和代碼是什麼意思？</summary><p>稱號取自你明顯偏愛的標籤，最多兩個；都不明顯就是「雜食派」。代碼第一個字母代表標籤能說明你多少偏好：T 是標籤派、H 是半標籤半直覺、S 是直覺派。後面的字母是你最看重的標籤類別：E 元素、W 武器、R 星級、B 體型、G 性別、N 地區、V 版本，X 代表沒有。</p></details>
        <details><summary>旅行者怎麼算？</summary><p>熒和空標為「多元素」，不列入元素偏好的計算，其他標籤照算。</p></details>
        <details><summary>結果準嗎？</summary><p>這是你現在的喜好快照。隔一陣子重排，相鄰的名次通常會變動，這很正常。</p></details>
      </section>`;
    show('report');
    openReport.data = R;
  }

  function openDetail(i) {
    const { items, sum } = openReport.data, it = items[i];
    $('.detailcard').innerHTML = cardHTML(it, true, 'div');
    $('.detailtext').innerHTML = `<b>第 ${sum.rank[i] + 1} 名</b>，可能落在第 ${sum.lo[i] + 1} 到 ${sum.hi[i] + 1} 名之間。出現過 ${S.ranker.asked[i]} 次。<br>${it.region} · ${it.body} · ${it.version}
      <div class="odds">${TIERS.map((t, k) => `<span>${t}</span><i style="width:${sum.tierP[i][k] * 100}%"></i><span>${pct(sum.tierP[i][k])}</span>`).join('')}</div>`;
    $('#detail').showModal();
  }

  let shareURL = null;
  async function makeShare() {
    const btn = $('#share');
    btn.disabled = true; btn.textContent = '產生中…';
    try {
      const blob = await window.Share.render(openReport.data, { EL, RARE, bustURL, fullURL });
      if (shareURL) URL.revokeObjectURL(shareURL);
      shareURL = URL.createObjectURL(blob);
      const name = `原神XP報告-${new Date().toISOString().slice(0, 10)}.jpg`, file = new File([blob], name, { type: blob.type });
      $('#shareimg').src = shareURL;
      $('#sharedl').href = shareURL; $('#sharedl').download = name;
      $('#sharemsg').textContent = touch.matches ? '長按圖片也可以儲存' : `圖片大小 ${(blob.size / 2 ** 20).toFixed(1)} MB`;
      const can = navigator.canShare && navigator.canShare({ files: [file] });
      $('#sharenative').hidden = !can;
      $('#sharenative').onclick = () => navigator.share({ files: [file] }).catch(() => {});
      $('#sharedlg').showModal();
    } catch (e) {
      console.error(e);
      toast('分享圖產生失敗，請再試一次');
    }
    btn.disabled = false; btn.textContent = '生成分享圖';
  }
  function initReport() {
    $('#rbody').addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b) openDetail(+b.dataset.i); });
    $('#back').onclick = openPlay;
    $('#again').onclick = openHome;
    $('#share').onclick = makeShare;
    $('#detailclose').onclick = () => $('#detail').close();
    $('#shareclose').onclick = () => $('#sharedlg').close();
    $$('#detail,#sharedlg').forEach((d) => d.addEventListener('click', (e) => { if (e.target === d) d.close(); }));
  }

  initHome(); initPlay(); initReport();
  S = load();
  if (S && S.log.length) { S.screen === 'report' ? openReport() : openPlay(); } else openHome();
})();
