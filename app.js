// 手書き予約帳 Web版
// 予約1件 = 手書きの線(ストローク)の集まり。日付ごとに iPad の中(IndexedDB)へ保存する。
// 線は「点の並び(x, y, 筆圧, 時刻)」で持つ。第2段階で文字を読み取るとき、この形がそのまま使える。
(() => {
  'use strict';
  const VERSION = 'Web版 v0.1';
  const PAD_W = 1200, PAD_H = 300;           // 書く枠の座標(画面の大きさが変わっても同じ座標で保存する)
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

  let entries = [];                 // 全予約(メモリ上の写し)
  const today = new Date();
  let selected = ymd(today), viewY = today.getFullYear(), viewM = today.getMonth();
  let editingId = null;             // 直している予約の ID

  function showMsg(el, text, kind) { el.textContent = text; el.className = 'msg ' + (text ? kind : ''); }

  // ---------- 線を描く ----------
  function drawStroke(ctx, st, scale) {
    const p = st.pts; if (!p.length) return;
    ctx.strokeStyle = '#1f2328'; ctx.fillStyle = '#1f2328'; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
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
  function paint(canvas, strokes, cssWidth, guide) {
    const dpr = window.devicePixelRatio || 1;
    const scaleCss = cssWidth / PAD_W;
    canvas.width = Math.round(cssWidth * dpr); canvas.height = Math.round(PAD_H * scaleCss * dpr);
    canvas.style.height = (PAD_H * scaleCss) + 'px';
    const ctx = canvas.getContext('2d'); ctx.clearRect(0, 0, canvas.width, canvas.height);
    const s = scaleCss * dpr;
    if (guide) {
      ctx.strokeStyle = '#eef0f3'; ctx.lineWidth = 1 * dpr;
      [PAD_H / 2].forEach(y => { ctx.beginPath(); ctx.setLineDash([6 * dpr, 6 * dpr]); ctx.moveTo(0, y * s); ctx.lineTo(canvas.width, y * s); ctx.stroke(); });
      ctx.setLineDash([]);
      if (!strokes.length) {
        ctx.fillStyle = '#c4c9d0'; ctx.font = `${28 * s}px -apple-system, "Hiragino Sans", sans-serif`;
        ctx.fillText('ここに1件を1行で書く', 24 * s, 60 * s);
      }
    }
    strokes.forEach(st => drawStroke(ctx, st, s));
  }

  // ---------- 書く枠 ----------
  const pad = $('pad');
  let strokes = [], history = [], tool = 'pen', current = null, penOnly = meta.get('penOnly') !== '0';
  const padWidth = () => pad.parentElement.clientWidth;
  const redraw = () => { paint(pad, strokes, padWidth(), true); updateButtons(); };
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
    current = null; updateButtons();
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
  const setPenOnly = v => { penOnly = v; meta.set('penOnly', v ? '1' : '0'); $('modePen').classList.toggle('on', v); $('modeAny').classList.toggle('on', !v); };
  $('modePen').onclick = () => setPenOnly(true); $('modeAny').onclick = () => setPenOnly(false);
  setPenOnly(penOnly);

  function updateButtons() {
    $('undo').disabled = !history.length; $('clear').disabled = !strokes.length; $('save').disabled = !strokes.length;
    $('target').innerHTML = `${jpDate(selected)}<small>${editingId ? 'の予約を直しています' : 'に登録します'}</small>`;
    $('save').textContent = editingId ? '直した内容で保存' : 'この日に登録';
    $('cancelEdit').classList.toggle('hidden', !editingId);
    $('padwrap').classList.toggle('editing', !!editingId);
  }
  const resetPad = () => { strokes = []; history = []; editingId = null; setTool('pen'); redraw(); };

  $('save').onclick = async () => {
    if (!strokes.length) return;
    const now = new Date().toISOString();
    let e;
    if (editingId) { e = entries.find(x => x.id === editingId); e.strokes = strokes; e.updatedAt = now; }
    else { e = { id: newId(), date: selected, strokes, status: 'ok', createdAt: now, updatedAt: now }; }
    try {
      await store.put(e);
      if (!entries.includes(e)) entries.push(e);
      showMsg($('msg'), `${jpDate(e.date)}に${editingId ? '保存' : '登録'}しました。`, 'ok');
      resetPad(); render();
    } catch (err) {
      showMsg($('msg'), '保存できませんでした。書いた内容は消していません。もう一度押してください。(' + err.message + ')', 'warn');
    }
  };
  $('cancelEdit').onclick = () => { resetPad(); showMsg($('msg'), '', ''); };

  // ---------- カレンダーと一覧 ----------
  const dayEntries = key => entries.filter(x => x.date === key).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  function render() {
    $('monthTitle').textContent = `${viewY}年${viewM + 1}月`;
    const cal = $('cal'); cal.innerHTML = '';
    WEEK.split('').forEach(w => cal.insertAdjacentHTML('beforeend', `<div class="dow">${w}</div>`));
    const first = new Date(viewY, viewM, 1), start = new Date(first); start.setDate(1 - first.getDay());
    for (let i = 0; i < 42; i++) {
      const d = new Date(start); d.setDate(start.getDate() + i); const key = ymd(d);
      const n = dayEntries(key).filter(x => x.status === 'ok').length;
      const b = document.createElement('button');
      b.className = 'day' + (d.getMonth() !== viewM ? ' other' : '') + (key === selected ? ' sel' : '') + (key === ymd(today) ? ' today' : '');
      b.innerHTML = `<span class="n">${d.getDate()}</span>` + (n ? `<span class="cnt">${n}組</span>` : '');
      b.onclick = () => selectDay(key);
      cal.appendChild(b);
    }
    const list = dayEntries(selected), ok = list.filter(x => x.status === 'ok').length;
    $('dayTitle').textContent = `${jpDate(selected)}の予約`;
    $('daySum').textContent = list.length ? `${ok}組(キャンセル ${list.length - ok}件)` : '';
    const box = $('dayList'); box.innerHTML = list.length ? '' : '<p class="sum">予約はまだありません</p>';
    const w = box.clientWidth || 400;
    list.forEach((x, i) => {
      const div = document.createElement('div'); div.className = 'entry' + (x.status === 'cancel' ? ' cancel' : '');
      const img = document.createElement('div'); img.className = 'img';
      const c = document.createElement('canvas'); img.appendChild(c); div.appendChild(img);
      paint(c, x.strokes, w - 2, false);
      const row = document.createElement('div'); row.className = 'row';
      row.innerHTML = `<span class="no">${i + 1}件目</span>`;
      const mk = (label, fn) => { const b = document.createElement('button'); b.className = 'small'; b.textContent = label; b.onclick = fn; row.appendChild(b); };
      mk('直す', () => { editingId = x.id; strokes = x.strokes.map(s => ({ pts: s.pts.slice() })); history = []; redraw(); window.scrollTo({ top: 0, behavior: 'smooth' }); });
      mk(x.status === 'ok' ? 'キャンセル' : 'キャンセルを戻す', async () => { x.status = x.status === 'ok' ? 'cancel' : 'ok'; x.updatedAt = new Date().toISOString(); await store.put(x); render(); });
      mk('削除', async () => {
        if (!confirm(`${jpDate(x.date)}の${i + 1}件目を削除します。元に戻せません。よろしいですか?`)) return;
        await store.remove(x.id); entries = entries.filter(y => y !== x); if (editingId === x.id) resetPad(); render();
      });
      div.appendChild(row); box.appendChild(div);
    });
    updateButtons(); checkBackup();
  }
  function selectDay(key) {
    if (editingId) resetPad();
    selected = key; const d = new Date(key + 'T00:00'); viewY = d.getFullYear(); viewM = d.getMonth();
    showMsg($('msg'), '', ''); render();
  }
  $('prevM').onclick = () => { if (--viewM < 0) { viewM = 11; viewY--; } render(); };
  $('nextM').onclick = () => { if (++viewM > 11) { viewM = 0; viewY++; } render(); };
  $('todayBtn').onclick = () => selectDay(ymd(new Date()));

  // ---------- バックアップ(書き出し・読み込み) ----------
  function checkBackup() {
    const last = meta.get('lastBackup');
    $('lastBackup').textContent = last ? `前回の書き出し:${new Date(last).toLocaleDateString('ja-JP')}` : 'まだ書き出していません';
    const days = last ? (Date.now() - new Date(last)) / 864e5 : Infinity;
    showMsg($('backupWarn'), entries.length && days >= 7 ? '1週間以上書き出していません。「ファイルに書き出す」で保存してください。' : '', 'warn');
  }
  $('exportBtn').onclick = () => {
    const data = JSON.stringify({ app: 'tegaki-yoyaku', version: 1, exportedAt: new Date().toISOString(), entries });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    a.download = `tegaki-yoyaku-${ymd(new Date())}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    meta.set('lastBackup', new Date().toISOString()); checkBackup();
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
      render();   // 先に画面を作り直す(作り直すとバックアップの知らせが上書きされるため)
      showMsg($('backupWarn'), `戻しました:追加 ${added}件、更新 ${updated}件(同じ予約は新しい方を残しました)`, 'ok');
    } catch (err) { showMsg($('backupWarn'), '読み込めませんでした:' + err.message, 'warn'); }
  };

  // ---------- 起動 ----------
  let resizeTimer;
  window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { redraw(); render(); }, 150); });
  (async () => {
    try {
      await store.open(); entries = await store.all();
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist();   // 勝手に消されにくくする
    } catch (err) { showMsg($('msg'), '保存場所を開けませんでした。プライベートブラウズでは使えません。(' + err.message + ')', 'warn'); }
    redraw(); render();
    if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
  })();
})();
