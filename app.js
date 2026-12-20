// 手書き予約帳 Web版
// 画面:S-1 カレンダー / S-2 予約を書く / S-3 設定(docs/04-screen-design.md)
// データ:予約1件 = 手書きの線の集まり。日付ごとに iPad の中(IndexedDB)へ保存(docs/05-data-design.md)
(() => {
  'use strict';
  const VERSION = 'Web版 v0.3';
  // 書く枠の座標(画面の大きさが変わっても同じ座標で保存する)。v0.3 で枠を高くした(300→400)。
  // 予約ごとに書いたときの高さ padH を残す。padH がない予約(v0.2 まで)は 300 として表示する。
  const PAD_W = 1200, PAD_H = 400, OLD_PAD_H = 300;
  const $ = id => document.getElementById(id);
  const pad2 = n => String(n).padStart(2, '0');
  const ymd = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const WEEK = '日月火水木金土';
  const jpDate = key => { const d = new Date(key + 'T00:00'); return `${d.getMonth() + 1}月${d.getDate()}日(${WEEK[d.getDay()]})`; };
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  $('ver').textContent = VERSION;

  // ---------- 保存を担当する部分(第3段階でサーバーに替えるときは、ここだけ入れ替える) ----------
  const store = (() => {
    let db;
    const open = () => new Promise((res, rej) => {
      const r = indexedDB.open('tegaki-yoyaku', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('entries', { keyPath: 'id' });
      r.onsuccess = () => { db = r.result; res(); };
      r.onerror = () => rej(r.error);
    });
    const tx = (mode, fn) => new Promise((res, rej) => {
      const t = db.transaction('entries', mode); const s = t.objectStore('entries');
      const out = fn(s); t.oncomplete = () => res(out && out.result); t.onerror = () => rej(t.error);
    });
    return {
      open,
      all: () => tx('readonly', s => s.getAll()),
      put: e => tx('readwrite', s => s.put(e)),
      remove: id => tx('readwrite', s => s.delete(id)),
    };
  })();
  const meta = {
    get: k => localStorage.getItem('tegaki-yoyaku:' + k),
    set: (k, v) => localStorage.setItem('tegaki-yoyaku:' + k, v),
  };

  let entries = [];
  const today = new Date();
  let selected = ymd(today), viewY = today.getFullYear(), viewM = today.getMonth();
  let weekStart = startOfWeek(selected);
  let editingId = null;

  function startOfWeek(key) { const d = new Date(key + 'T00:00'); d.setDate(d.getDate() - d.getDay()); return ymd(d); }
  function addDays(key, n) { const d = new Date(key + 'T00:00'); d.setDate(d.getDate() + n); return ymd(d); }
  function showMsg(el, text, kind) { el.textContent = text; el.className = 'msg ' + (text ? kind : ''); }

  // ---------- 画面の切り替え ----------
  function show(id) {
    document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === id));
    window.scrollTo(0, 0);
    if (id === 's1') render();
    if (id === 's2') redraw();
    if (id === 's3') renderSettings();
  }

  // ---------- 確認の窓(D-1 削除 / D-2 書きかけ) ----------
  function ask(title, text, yes, no) {
    return new Promise(res => {
      $('dlgTitle').textContent = title; $('dlgText').textContent = text;
      $('dlgYes').textContent = yes; $('dlgNo').textContent = no;
      $('dialog').classList.add('show');
      const done = v => { $('dialog').classList.remove('show'); $('dlgYes').onclick = $('dlgNo').onclick = null; res(v); };
      $('dlgYes').onclick = () => done(true); $('dlgNo').onclick = () => done(false);
    });
  }

  // ---------- 線を描く ----------
  function drawStroke(ctx, st, scale) {
    const p = st.pts; if (!p.length) return;
    ctx.strokeStyle = '#1f1a16'; ctx.fillStyle = '#1f1a16'; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const w = pr => (1.6 + 3.2 * (pr || 0.5)) * scale;
    if (p.length === 1) { ctx.beginPath(); ctx.arc(p[0][0] * scale, p[0][1] * scale, w(p[0][2]) / 2, 0, Math.PI * 2); ctx.fill(); return; }
    for (let i = 1; i < p.length; i++) {
      const a = p[i - 1], b = p[i], c = p[i + 1];
      ctx.lineWidth = w((a[2] + b[2]) / 2);
      ctx.beginPath();
      const ax = i === 1 ? a[0] : (a[0] + b[0]) / 2, ay = i === 1 ? a[1] : (a[1] + b[1]) / 2;
      const ex = c ? (b[0] + c[0]) / 2 : b[0], ey = c ? (b[1] + c[1]) / 2 : b[1];
      ctx.moveTo(ax * scale, ay * scale); ctx.quadraticCurveTo(b[0] * scale, b[1] * scale, ex * scale, ey * scale); ctx.stroke();
    }
  }
  function paint(canvas, strokes, cssWidth, guide, padH = PAD_H) {
    const dpr = window.devicePixelRatio || 1;
    const scaleCss = cssWidth / PAD_W;
    canvas.width = Math.max(1, Math.round(cssWidth * dpr)); canvas.height = Math.max(1, Math.round(padH * scaleCss * dpr));
    canvas.style.height = (padH * scaleCss) + 'px';
    const ctx = canvas.getContext('2d'); ctx.clearRect(0, 0, canvas.width, canvas.height);
    const s = scaleCss * dpr;
    if (guide) {
      ctx.strokeStyle = '#efe5d0'; ctx.lineWidth = 1 * dpr; ctx.setLineDash([6 * dpr, 6 * dpr]);
      ctx.beginPath(); ctx.moveTo(0, padH / 2 * s); ctx.lineTo(canvas.width, padH / 2 * s); ctx.stroke(); ctx.setLineDash([]);
      if (!strokes.length) {
        ctx.fillStyle = '#cbbfa8'; ctx.font = `${30 * s}px -apple-system, "Hiragino Sans", sans-serif`;
        ctx.fillText('ここに1件を1行で書く', 24 * s, 62 * s);
      }
    }
    strokes.forEach(st => drawStroke(ctx, st, s));
  }

  // ---------- S-2 書く枠 ----------
  const pad = $('pad');
  let strokes = [], history = [], tool = 'pen', current = null, penOnly = meta.get('penOnly') !== '0';
  const redraw = () => { const w = pad.parentElement.clientWidth; if (w) paint(pad, strokes, w, true); updateWriteButtons(); };
  const toPad = e => { const r = pad.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * PAD_W, (e.clientY - r.top) / r.height * PAD_H]; };
  const allowed = e => e.pointerType === 'pen' || e.pointerType === 'mouse' || !penOnly;

  function eraseAt(x, y) {
    const R = 14;
    const hit = strokes.findIndex(st => st.pts.some(p => (p[0] - x) ** 2 + (p[1] - y) ** 2 < R * R));
    if (hit >= 0) { history.push({ type: 'erase', stroke: strokes[hit], index: hit }); strokes.splice(hit, 1); redraw(); }
  }
  pad.addEventListener('pointerdown', e => {
    if (!allowed(e)) return;
    e.preventDefault();
    try { pad.setPointerCapture(e.pointerId); } catch (_) { /* 枠の外に出ても線を続けるため。失敗しても書くことはできる */ }
    const [x, y] = toPad(e);
    if (tool === 'eraser') { current = { erase: true, id: e.pointerId }; eraseAt(x, y); return; }
    current = { id: e.pointerId, t0: performance.now(), st: { pts: [[+x.toFixed(1), +y.toFixed(1), +(e.pressure || 0.5).toFixed(2), 0]] } };
    strokes.push(current.st); redraw();
  });
  pad.addEventListener('pointermove', e => {
    if (!current || e.pointerId !== current.id) return;
    e.preventDefault();
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of (evs.length ? evs : [e])) {
      const [x, y] = toPad(ev);
      if (current.erase) { eraseAt(x, y); continue; }
      const last = current.st.pts[current.st.pts.length - 1];
      if ((last[0] - x) ** 2 + (last[1] - y) ** 2 < 1) continue;   // 近すぎる点は省いて軽くする
      current.st.pts.push([+x.toFixed(1), +y.toFixed(1), +(ev.pressure || 0.5).toFixed(2), Math.round(performance.now() - current.t0)]);
    }
    if (!current.erase) redraw();
  });
  const end = e => {
    if (!current || e.pointerId !== current.id) return;
    if (!current.erase) history.push({ type: 'add' });
    current = null; updateWriteButtons();
  };
  pad.addEventListener('pointerup', end); pad.addEventListener('pointercancel', end);

  $('undo').onclick = () => {
    const h = history.pop(); if (!h) return;
    if (h.type === 'add') strokes.pop(); else if (h.type === 'erase') strokes.splice(h.index, 0, h.stroke); else if (h.type === 'clear') strokes = h.strokes;
    redraw();
  };
  $('clear').onclick = () => { if (!strokes.length) return; history.push({ type: 'clear', strokes }); strokes = []; redraw(); };
  const setTool = t => { tool = t; $('toolPen').classList.toggle('on', t === 'pen'); $('toolEraser').classList.toggle('on', t === 'eraser'); };
  $('toolPen').onclick = () => setTool('pen'); $('toolEraser').onclick = () => setTool('eraser');
  // 書く道具(書く画面で切り替える)。「Apple Pencil」なら手のひらや指が触れても線が出ない
  const showPenMode = () => { $('modePen').classList.toggle('on', penOnly); $('modeAny').classList.toggle('on', !penOnly); };
  const setPenOnly = v => { penOnly = v; meta.set('penOnly', v ? '1' : '0'); showPenMode(); };
  $('modePen').onclick = () => setPenOnly(true); $('modeAny').onclick = () => setPenOnly(false);
  showPenMode();

  function updateWriteButtons() {
    $('undo').disabled = !history.length; $('clear').disabled = !strokes.length; $('save').disabled = !strokes.length;
    $('writeTitle').textContent = editingId ? `${jpDate(selected)}の予約を直す` : `${jpDate(selected)} に登録`;
    $('save').textContent = editingId ? '保存' : '登録';
    $('padwrap').classList.toggle('editing', !!editingId);
  }
  function openWrite(entry) {
    editingId = entry ? entry.id : null;
    strokes = entry ? entry.strokes.map(s => ({ pts: s.pts.slice() })) : [];
    history = []; setTool('pen'); showMsg($('writeMsg'), '', '');
    show('s2');
  }
  const dirty = () => history.length > 0;   // 何か書いた・消した
  $('backFromWrite').onclick = async () => {
    if (dirty() && !(await ask('書きかけの内容を捨てますか?', '登録していない線は消えます。', '捨てて戻る', '書き続ける'))) return;
    editingId = null; show('s1');
  };
  $('save').onclick = async () => {
    if (!strokes.length) return;
    const now = new Date().toISOString();
    let e;
    if (editingId) { e = entries.find(x => x.id === editingId); e = Object.assign({}, e, { strokes, padH: PAD_H, updatedAt: now }); }
    else { e = { id: newId(), date: selected, strokes, padH: PAD_H, status: 'ok', createdAt: now, updatedAt: now }; }
    try {
      await store.put(e);
      const i = entries.findIndex(x => x.id === e.id); if (i >= 0) entries[i] = e; else entries.push(e);
      const wasEdit = !!editingId; editingId = null; strokes = []; history = [];
      show('s1');
      showMsg($('msg'), `${jpDate(e.date)}${wasEdit ? 'の予約を直しました。' : 'に登録しました。'}`, 'ok');
    } catch (err) {
      showMsg($('writeMsg'), '保存できませんでした。書いた内容は消していません。もう一度「登録」を押してください。(' + err.message + ')', 'warn');
    }
  };

  // ---------- S-1 カレンダーと一覧 ----------
  const dayEntries = key => entries.filter(x => x.date === key).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const hasBooking = key => entries.some(x => x.date === key && x.status === 'ok');
  function dayButton(key, cls, inner) {
    const b = document.createElement('button');
    b.className = 'day' + cls + (key === selected ? ' sel' : '') + (key === ymd(today) ? ' today' : '');
    b.innerHTML = inner + (hasBooking(key) ? '<span class="dot"></span>' : '');
    b.onclick = () => selectDay(key);
    return b;
  }
  function render() {
    // 月のカレンダー(横向き)
    $('monthTitle').textContent = `${viewY}年${viewM + 1}月`;
    const cal = $('cal'); cal.innerHTML = '';
    WEEK.split('').forEach((w, i) => cal.insertAdjacentHTML('beforeend', `<div class="dow${i === 0 ? ' sun' : i === 6 ? ' sat' : ''}">${w}</div>`));
    const first = new Date(viewY, viewM, 1), start = new Date(first); start.setDate(1 - first.getDay());
    for (let i = 0; i < 42; i++) {
      const d = new Date(start); d.setDate(start.getDate() + i); const key = ymd(d);
      cal.appendChild(dayButton(key, d.getMonth() !== viewM ? ' other' : '', `<span class="n">${d.getDate()}</span>`));
    }
    // 1週間(縦向き)
    const wk = $('week'); wk.innerHTML = '';
    for (let i = 0; i < 7; i++) {
      const key = addDays(weekStart, i), d = new Date(key + 'T00:00');
      wk.appendChild(dayButton(key, '', `<small>${d.getMonth() + 1}/${WEEK[i]}</small><span class="n">${d.getDate()}</span>`));
    }
    // その日の予約
    const list = dayEntries(selected), ok = list.filter(x => x.status === 'ok').length;
    $('dayTitle').textContent = jpDate(selected);
    $('dayCount').textContent = `${ok}組` + (list.length - ok ? `(キャンセル ${list.length - ok}件)` : '');
    const box = $('dayList'); box.innerHTML = list.length ? '' : '<p class="empty">予約はまだありません</p>';
    const w = box.clientWidth;
    list.forEach((x, i) => {
      const div = document.createElement('div'); div.className = 'entry' + (x.status === 'cancel' ? ' cancel' : '');
      const img = document.createElement('div'); img.className = 'img';
      const c = document.createElement('canvas'); img.appendChild(c); div.appendChild(img);
      if (w) paint(c, x.strokes, w - 2, false, x.padH || OLD_PAD_H);
      const row = document.createElement('div'); row.className = 'row';
      row.innerHTML = `<span class="no">${i + 1}件目${x.status === 'cancel' ? '<b>キャンセル</b>' : ''}</span>`;
      const mk = (label, fn, cls) => { const b = document.createElement('button'); b.textContent = label; if (cls) b.className = cls; b.onclick = fn; row.appendChild(b); };
      mk('直す', () => openWrite(x));
      mk(x.status === 'ok' ? 'キャンセル' : '戻す', async () => {
        x.status = x.status === 'ok' ? 'cancel' : 'ok'; x.updatedAt = new Date().toISOString();
        await store.put(x); showMsg($('msg'), '', ''); render();
      });
      mk('削除', async () => {
        if (!(await ask('この予約を削除しますか?', `${jpDate(x.date)}の${i + 1}件目を削除します。元に戻せません。`, '削除する', 'やめる'))) return;
        await store.remove(x.id); entries = entries.filter(y => y !== x); showMsg($('msg'), '削除しました。', 'ok'); render();
      }, 'danger');
      div.appendChild(row); box.appendChild(div);
    });
    $('backupAlert').classList.toggle('hidden', !backupOverdue());
  }
  function selectDay(key) {
    selected = key; const d = new Date(key + 'T00:00'); viewY = d.getFullYear(); viewM = d.getMonth();
    weekStart = startOfWeek(key); showMsg($('msg'), '', ''); render();
  }
  $('prevM').onclick = () => { if (--viewM < 0) { viewM = 11; viewY--; } render(); };
  $('nextM').onclick = () => { if (++viewM > 11) { viewM = 0; viewY++; } render(); };
  $('prevW').onclick = () => { weekStart = addDays(weekStart, -7); render(); };
  $('nextW').onclick = () => { weekStart = addDays(weekStart, 7); render(); };
  $('todayBtn').onclick = () => selectDay(ymd(new Date()));
  $('newBtn').onclick = () => openWrite(null);
  $('toSettings').onclick = () => show('s3');
  $('backupAlert').onclick = () => show('s3');
  $('backFromSettings').onclick = () => show('s1');

  // ---------- S-3 設定(バックアップ・書く道具) ----------
  function backupOverdue() {
    const last = meta.get('lastBackup');
    return entries.length > 0 && (!last || (Date.now() - new Date(last)) / 864e5 >= 7);
  }
  function renderSettings() {
    const last = meta.get('lastBackup');
    $('lastBackup').textContent = last ? `前回の書き出し:${new Date(last).toLocaleDateString('ja-JP')}` : 'まだ書き出していません';
    showMsg($('backupWarn'), !backupOverdue() ? '' : (last ? '1週間以上書き出していません。' : 'まだ一度も書き出していません。') + '「ファイルに書き出す」で保存してください。', 'warn');
  }
  $('exportBtn').onclick = () => {
    const data = JSON.stringify({ app: 'tegaki-yoyaku', version: 1, exportedAt: new Date().toISOString(), entries });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    a.download = `tegaki-yoyaku-${ymd(new Date())}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    meta.set('lastBackup', new Date().toISOString()); renderSettings();
  };
  $('importBtn').onclick = () => $('importFile').click();
  $('importFile').onchange = async ev => {
    const f = ev.target.files[0]; ev.target.value = ''; if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (data.app !== 'tegaki-yoyaku' || !Array.isArray(data.entries)) throw new Error('この予約帳のファイルではありません');
      let added = 0, updated = 0;
      for (const e of data.entries) {
        const mine = entries.find(x => x.id === e.id);
        if (!mine) { await store.put(e); entries.push(e); added++; }
        else if (e.updatedAt > mine.updatedAt) { await store.put(e); Object.assign(mine, e); updated++; }
      }
      renderSettings();
      showMsg($('backupWarn'), `戻しました:追加 ${added}件、更新 ${updated}件(同じ予約は新しい方を残しました)`, 'ok');
    } catch (err) { showMsg($('backupWarn'), '読み込めませんでした:' + err.message, 'warn'); }
  };

  // ---------- 起動 ----------
  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if ($('s1').classList.contains('active')) render(); if ($('s2').classList.contains('active')) redraw(); }, 150);
  });
  (async () => {
    try {
      await store.open(); entries = await store.all();
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist();   // 勝手に消されにくくする
    } catch (err) { showMsg($('msg'), '保存場所を開けませんでした。プライベートブラウズでは使えません。(' + err.message + ')', 'warn'); }
    show('s1');   // 開くと今日が選ばれたカレンダー
    if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
  })();
})();
