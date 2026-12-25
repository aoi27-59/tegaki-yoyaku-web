// 手書き予約帳 Web版
// 画面:S-1 最初の画面 / S-2 予約を書く / S-3 設定 / S-4 バックアップ(docs/04-screen-design.md 10〜14章)
// データ:予約1件 = 手書きの線 + 選んだ時刻とコース。日付ごとに iPad の中(IndexedDB)へ保存(docs/05-data-design.md)
(() => {
  'use strict';
  const VERSION = 'Web版 v0.5';
  // 書く枠の座標(画面の大きさが変わっても同じ座標で保存する)。予約ごとに書いたときの高さ padH も残す
  const PAD_W = 1200, PAD_H = 400;
  const FIRST_COURSES = ['天ぷらコース', '天ぷら会席コース', 'フグフルコース', 'フグ唐揚げコース', 'フグコース', 'ふぐ焼きコース', 'フグおすすめコース'];
  const NO_COURSE = 'コースなし';
  const $ = id => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const pad2 = n => String(n).padStart(2, '0');
  const ymd = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const WEEK = '日月火水木金土';
  const jpDate = key => { const d = new Date(key + 'T00:00'); return `${d.getMonth() + 1}月${d.getDate()}日(${WEEK[d.getDay()]})`; };
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  // 時刻の選択肢(16:00〜23:45 の15分ごと)
  const TIMES = []; for (let h = 16; h <= 23; h++) for (const m of [0, 15, 30, 45]) TIMES.push(`${h}:${pad2(m)}`);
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


  // ---------- 設定(店名・コース) ----------
  const getShop = () => meta.get('shopName') || '';
  const getCourses = () => { try { const v = JSON.parse(meta.get('courses')); if (Array.isArray(v)) return v.filter(x => typeof x === 'string' && x); } catch (_) { /* 初期のコースを使う */ } return FIRST_COURSES.slice(); };
  const setCourses = list => meta.set('courses', JSON.stringify(list));

  let entries = [];
  let todayKey = ymd(new Date()), selected = todayKey, viewY, viewM;
  const viewOf = key => { const d = new Date(key + 'T00:00'); viewY = d.getFullYear(); viewM = d.getMonth(); };
  viewOf(selected);
  let editing = null;   // 直している予約(新しく書くときは null)
  function showMsg(box, text, kind) { box.textContent = text; box.className = 'msg ' + (text ? kind : ''); }

  // ---------- 画面の切り替え ----------
  function show(id) {
    document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === id));
    window.scrollTo(0, 0);
    if (id === 's1') render();
    if (id === 's2') redraw();
    if (id === 's3') { showMsg($('setMsg'), '', ''); $('shopInput').value = getShop(); $('courseInput').value = ''; renderCourses(); }
    if (id === 's4') { showMsg($('backupMsg'), '', ''); renderBackup(); }
  }
  document.querySelectorAll('.toHome').forEach(b => { b.onclick = () => show('s1'); });

  // ---------- 小窓 ----------
  function ask(title, text, yes, no) {
    return new Promise(res => {
      $('dlgTitle').textContent = title; $('dlgText').textContent = text;
      $('dlgYes').textContent = yes; $('dlgNo').textContent = no;
      $('dialog').classList.add('show');
      const done = v => { $('dialog').classList.remove('show'); res(v); };
      $('dlgYes').onclick = () => done(true); $('dlgNo').onclick = () => done(false);
    });
  }
  function pickTime(title, now) {
    return new Promise(res => {
      const done = v => { $('pickDlg').classList.remove('show'); res(v); };
      $('pickTitle').textContent = title;
      $('pickTimes').replaceChildren(...TIMES.map(t => { const b = el('button', t === now ? 'on' : '', t); b.onclick = () => done(t); return b; }));
      $('pickNo').onclick = () => done(null); $('pickDlg').classList.add('show');
    });
  }

  // ---------- 線を描く ----------
  function drawStroke(ctx, st, scale) {
    const p = st.pts; if (!p.length) return;
    ctx.strokeStyle = '#1d1d27'; ctx.fillStyle = '#1d1d27'; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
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
  // area = 座標のうち見せる範囲 {x, y, w, h}。k = 座標1あたりの画面の大きさ
  function paint(canvas, strokes, area, k) {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(area.w * k * dpr)); canvas.height = Math.max(1, Math.round(area.h * k * dpr));
    canvas.style.width = area.w * k + 'px'; canvas.style.height = area.h * k + 'px';
    const ctx = canvas.getContext('2d'); ctx.translate(-area.x * k * dpr, -area.y * k * dpr);
    strokes.forEach(st => drawStroke(ctx, st, k * dpr));
    return ctx;
  }
  // 書いたところだけを切り取って表示する(1行なら低く、2行なら高くなる:Q20)。字が大きくなりすぎないよう上限を付ける
  function paintCrop(canvas, strokes, width, maxK) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    strokes.forEach(s => s.pts.forEach(p => { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }));
    if (x0 === Infinity || width <= 0) return;
    const M = 12, area = { x: x0 - M, y: y0 - M, w: x1 - x0 + M * 2, h: y1 - y0 + M * 2 };
    paint(canvas, strokes, area, Math.min(width / area.w, maxK));
  }

  // ---------- S-2 予約を書く ----------
  const pad = $('pad');
  let strokes = [], history = [], tool = 'pen', current = null, penOnly = meta.get('penOnly') !== '0';
  let time = null, course = null, before = '';
  function redraw() {
    const w = $('padwrap').clientWidth;
    if (w) {
      const k = w / PAD_W, ctx = paint(pad, strokes, { x: 0, y: 0, w: PAD_W, h: PAD_H }, k);
      if (!strokes.length) { const s = k * (window.devicePixelRatio || 1); ctx.fillStyle = '#8a8a98'; ctx.font = `${30 * s}px "Noto Sans JP", sans-serif`; ctx.fillText('ここに名前・人数・席などを書く', 32 * s, 66 * s); }
    }
    updateWriteButtons();
  }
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
    if (h.type === 'add') strokes.pop(); else if (h.type === 'erase') strokes.splice(h.index, 0, h.stroke); else strokes = h.strokes;
    redraw();
  };
  $('clear').onclick = () => { if (!strokes.length) return; history.push({ type: 'clear', strokes }); strokes = []; redraw(); };
  const mark = (a, b, first) => { $(a).classList.toggle('on', first); $(b).classList.toggle('on', !first); $(a).setAttribute('aria-pressed', first); $(b).setAttribute('aria-pressed', !first); };
  const setTool = t => { tool = t; mark('toolPen', 'toolEraser', t === 'pen'); };
  $('toolPen').onclick = () => setTool('pen'); $('toolEraser').onclick = () => setTool('eraser');
  // 「Pencil」なら、手のひらや指が触れても線が出ない
  const setPenOnly = v => { penOnly = v; meta.set('penOnly', v ? '1' : '0'); mark('modePen', 'modeAny', v); };
  $('modePen').onclick = () => setPenOnly(true); $('modeAny').onclick = () => setPenOnly(false);
  mark('modePen', 'modeAny', penOnly);

  // 時刻・コースのリスト(押すと下に開く。外を押すと閉じる)
  function closeLists() { document.querySelectorAll('.field.show').forEach(f => { f.classList.remove('show'); f.querySelector('.sel-btn').setAttribute('aria-expanded', 'false'); }); }
  function openList(field, items, now, onPick, scrollTo) {
    const wasOpen = field.classList.contains('show'); closeLists(); if (wasOpen) return;
    const box = field.querySelector('.list');
    box.replaceChildren(...items.map(v => { const b = el('button', v === now ? 'on' : '', v); b.onclick = () => { onPick(v); closeLists(); updateWriteButtons(); }; return b; }));
    field.classList.add('show'); field.querySelector('.sel-btn').setAttribute('aria-expanded', 'true');
    const i = items.indexOf(scrollTo); box.scrollTop = i > 0 ? box.children[i].offsetTop - 60 : 0;
  }
  $('timeBtn').onclick = () => openList($('timeField'), TIMES.includes(time) || !time ? TIMES : [time, ...TIMES], time, v => { time = v; }, time || '18:00');
  $('courseBtn').onclick = () => {
    const list = getCourses(); if (course && !list.includes(course)) list.unshift(course);   // 設定で消したコースの予約を直すとき
    openList($('courseField'), [NO_COURSE, ...list], course || NO_COURSE, v => { course = v === NO_COURSE ? null : v; }, course);
  };
  document.addEventListener('pointerdown', e => {
    if (!document.querySelector('.field.show') || e.target.closest('.field.show')) return;
    closeLists(); if (e.target === pad) e.stopPropagation();   // 閉じるために押しただけで線が出ないようにする
  }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeLists(); setMenu(false); } });

  function updateWriteButtons() {
    $('timeBtn').firstChild.textContent = time || '選ぶ'; $('courseBtn').firstChild.textContent = course || NO_COURSE;
    $('undo').disabled = !history.length; $('clear').disabled = !strokes.length;
    $('save').disabled = !strokes.length || !time;
    $('saveNote').textContent = !strokes.length ? '' : time ? '' : '時刻を選ぶと登録できます';
    $('save').textContent = editing ? '保存' : '登録';
    $('writeTitle').textContent = jpDate(selected) + (editing ? 'の予約を直す' : 'の予約を書く');
    $('delBtn').classList.toggle('hidden', !editing);
  }
  const snapshot = () => JSON.stringify([strokes, time, course]);
  function openWrite(entry) {
    editing = entry || null; current = null; closeLists();
    // 前の版の予約は枠が低い(300)。線はそのまま上に置かれるので、書き足しても位置はずれない
    strokes = entry ? entry.strokes.map(s => ({ pts: s.pts.slice() })) : [];
    history = []; time = entry && entry.time || null; course = entry && entry.course || null; before = snapshot();
    setTool('pen'); show('s2');
  }
  $('backFromWrite').onclick = async () => {
    if (snapshot() !== before && !(await ask('書きかけの内容を捨てますか?', '登録していない内容は消えます。', '捨ててもどる', '書き続ける'))) return;
    show('s1');
  };
  $('save').onclick = () => {
    if (!strokes.length || !time) return;
    $('checkDate').textContent = jpDate(selected); $('checkTime').textContent = time; $('checkCourse').textContent = course || NO_COURSE;
    $('checkYes').textContent = editing ? 'OK、保存する' : 'OK、登録する'; showMsg($('checkMsg'), '', '');
    $('checkDlg').classList.add('show');
    paintCrop($('checkHw').firstElementChild, strokes, $('checkHw').clientWidth - 16, 0.5);
  };
  $('checkNo').onclick = () => $('checkDlg').classList.remove('show');
  let saving = false;   // 続けて2回押されても、1件だけ登録する
  $('checkYes').onclick = async () => {
    if (saving) return; saving = true;
    const now = new Date().toISOString(), add = { strokes, padH: PAD_H, time, timeBy: 'pick', course, updatedAt: now };
    if (editing && editing.time === time) add.timeBy = editing.timeBy;
    const e = editing ? Object.assign({}, editing, add) : Object.assign({ id: newId(), date: selected, status: 'ok', createdAt: now }, add);
    try {
      await store.put(e);
      const i = entries.findIndex(x => x.id === e.id); if (i >= 0) entries[i] = e; else entries.push(e);
      $('checkDlg').classList.remove('show'); show('s1');
      showMsg($('msg'), `${jpDate(e.date)} ${e.time} ${editing ? 'の予約を直しました。' : 'に登録しました。'}`, 'ok');
    } catch (err) {
      showMsg($('checkMsg'), '保存できませんでした。書いた内容は消えていません。もう一度押してください。(' + err.message + ')', 'warn');
    } finally { saving = false; }
  };
  $('delBtn').onclick = async () => {
    const x = editing; if (!x) return;
    if (!(await ask('この予約を削除しますか?', `${jpDate(x.date)} ${x.time || ''} の予約を削除します。元に戻せません。`, '削除する', 'やめる'))) return;
    try { await store.remove(x.id); } catch (err) { $('saveNote').textContent = '削除できませんでした。もう一度押してください。'; return; }
    entries = entries.filter(y => y.id !== x.id); show('s1'); showMsg($('msg'), '予約を削除しました。', 'ok');
  };

  // ---------- S-1 最初の画面 ----------
  // 時刻の早い順(時刻がない予約はいちばん上)。同じ時刻は書いた順
  const timeKey = t => { if (!t) return -1; const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  const dayEntries = key => entries.filter(x => x.date === key).sort((a, b) => (timeKey(a.time) - timeKey(b.time)) || a.createdAt.localeCompare(b.createdAt));
  async function change(x, add, msg) {
    const e = Object.assign({}, x, add, { updatedAt: new Date().toISOString() });
    try { await store.put(e); entries[entries.findIndex(y => y.id === x.id)] = e; showMsg($('msg'), msg, 'ok'); }
    catch (err) { showMsg($('msg'), '保存できませんでした。もう一度押してください。(' + err.message + ')', 'warn'); }
    render();
  }
  function render() {
    $('shop').textContent = getShop() || '手書き予約帳'; $('shopSub').classList.toggle('hidden', !getShop());
    // カレンダー
    $('monthTitle').textContent = `${viewY}年${viewM + 1}月`;
    const counts = {}; entries.forEach(x => { if (x.status === 'ok') counts[x.date] = (counts[x.date] || 0) + 1; });
    const cal = $('cal'); cal.replaceChildren(...WEEK.split('').map((w, i) => el('div', 'dow' + (i === 0 ? ' sun' : i === 6 ? ' sat' : ''), w)));
    const first = new Date(viewY, viewM, 1).getDay(), days = new Date(viewY, viewM + 1, 0).getDate();
    for (let i = 0; i < first; i++) cal.append(el('div'));
    for (let d = 1; d <= days; d++) {
      const key = ymd(new Date(viewY, viewM, d)), wd = (first + d - 1) % 7;
      const b = el('button', 'day' + (key === selected ? ' sel' : '') + (key === todayKey ? ' today' : ''));
      b.append(el('span', 'n' + (wd === 0 ? ' sun' : wd === 6 ? ' sat' : ''), d)); if (counts[key]) b.append(el('span', 'k', counts[key] + '組'));
      b.onclick = () => selectDay(key); cal.append(b);
    }
    // その日の予約
    const list = dayEntries(selected), ok = counts[selected] || 0;
    $('dayTitle').textContent = jpDate(selected) + 'の予約'; $('dayCount').textContent = ok + '組';
    $('dayCancel').textContent = list.length > ok ? `キャンセル ${list.length - ok}件` : '';
    const box = $('dayList'); box.replaceChildren(); if (!list.length) box.append(el('p', 'empty', '予約はまだありません'));
    list.forEach(x => {
      const cancel = x.status === 'cancel', row = el('div', 'entry' + (cancel ? ' cancel' : ''));
      const when = el('div', 'when'), tb = el('button', 'tbtn' + (x.time ? '' : ' unk'), x.time || '時刻?');
      tb.setAttribute('aria-label', (x.time || '時刻なし') + ' 時刻を直す');
      tb.onclick = async () => { const t = await pickTime(jpDate(x.date) + 'の予約の時刻を選ぶ', x.time); if (t) change(x, { time: t, timeBy: 'pick' }, `時刻を ${t} に直しました。`); };
      when.append(tb); if (x.course) when.append(el('span', '', x.course)); if (cancel) when.append(el('span', 'cx', 'キャンセル'));
      const img = el('div', 'img'), c = el('canvas'); img.append(c);
      const btns = el('div', 'rowbtns'), fix = el('button', '', '直す'), can = el('button', cancel ? '' : 'danger', cancel ? '戻す' : 'キャンセル');
      fix.onclick = () => openWrite(x);
      can.onclick = () => change(x, { status: cancel ? 'ok' : 'cancel' }, cancel ? '予約を元に戻しました。' : '予約をキャンセルにしました。');
      btns.append(fix, can); row.append(when, img, btns); box.append(row);
      paintCrop(c, x.strokes, img.clientWidth, 0.4);   // 幅を測るため、画面に入れてから描く
    });
    // バックアップのお知らせ
    const late = backupOverdue();
    $('menuDot').classList.toggle('hidden', !late); $('menuBtn').setAttribute('aria-label', late ? 'メニュー(バックアップしてください)' : 'メニュー');
    $('menuBackup').className = late ? 'warn' : ''; $('menuBackup').textContent = late ? (meta.get('lastBackup') ? '1週間以上していません' : 'まだ一度もしていません') : '予約の控えを保存';
  }
  function selectDay(key) { selected = key; viewOf(key); showMsg($('msg'), '', ''); render(); }
  const moveMonth = n => { const d = new Date(viewY, viewM + n, 1); viewY = d.getFullYear(); viewM = d.getMonth(); render(); };
  $('prevM').onclick = () => moveMonth(-1); $('nextM').onclick = () => moveMonth(1);
  $('todayBtn').onclick = () => { todayKey = ymd(new Date()); selectDay(todayKey); };
  $('newBtn').onclick = () => openWrite(null);
  // 左右にはらうと月が変わる
  let swipe = null, swiped = 0;
  $('calbox').addEventListener('pointerdown', e => { swipe = { id: e.pointerId, x: e.clientX, y: e.clientY }; });
  window.addEventListener('pointerup', e => {
    if (!swipe || e.pointerId !== swipe.id) return;
    const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y; swipe = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) { swiped = Date.now(); moveMonth(dx < 0 ? 1 : -1); }
  });
  window.addEventListener('pointercancel', () => { swipe = null; });
  $('calbox').addEventListener('click', e => { if (Date.now() - swiped < 400) { e.stopPropagation(); e.preventDefault(); } }, true);   // はらった指の下の日付は選ばない
  // メニュー
  const setMenu = v => { $('s1').classList.toggle('open', v); $('menuBtn').setAttribute('aria-expanded', v); };
  $('menuBtn').onclick = () => setMenu(!$('s1').classList.contains('open')); $('menuShade').onclick = () => setMenu(false);
  $('toSettings').onclick = () => { setMenu(false); show('s3'); }; $('toBackup').onclick = () => { setMenu(false); show('s4'); };

  // ---------- S-3 設定 ----------
  const trySet = (fn, msg) => { try { fn(); showMsg($('setMsg'), msg, 'ok'); return true; } catch (err) { showMsg($('setMsg'), '保存できませんでした。(' + err.message + ')', 'warn'); return false; } };
  $('shopForm').onsubmit = ev => { ev.preventDefault(); const v = $('shopInput').value.trim(); $('shopInput').blur(); trySet(() => meta.set('shopName', v), v ? `店名を「${v}」にしました。` : '店名を空にしました。左上には「手書き予約帳」と出ます。'); };
  // 名前が使えるか確かめる(空・同じ名前はだめ)
  function badName(v, others) {
    const why = !v ? 'コースの名前を入れてください。' : v === NO_COURSE || others.includes(v) ? `「${v}」はもうあります。` : '';
    if (why) showMsg($('setMsg'), why, 'warn'); return !!why;
  }
  function renderCourses(editAt = -1) {
    const list = getCourses();
    $('courseList').replaceChildren(...list.map((name, i) => {
      const li = el('li'), mk = (t, fn, cls, label) => { const b = el('button', cls, t); b.type = 'button'; b.onclick = fn; b.setAttribute('aria-label', label || `${name}を${t}`); return b; };
      if (i === editAt) {
        const inp = el('input'); inp.type = 'text'; inp.maxLength = 30; inp.value = name; inp.setAttribute('aria-label', 'コースの名前');
        const ok = () => { const v = inp.value.trim(); if (badName(v, list.filter((_, j) => j !== i))) return; list[i] = v; if (trySet(() => setCourses(list), `「${v}」に直しました。`)) renderCourses(); };
        inp.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) ok(); };
        li.append(inp, mk('保存', ok, 'primary'), mk('やめる', () => renderCourses(), '', '編集をやめる')); return li;
      }
      const move = n => () => { [list[i], list[i + n]] = [list[i + n], list[i]]; trySet(() => setCourses(list), '並び順を変えました。'); renderCourses(); };
      const up = mk('↑', move(-1), '', name + 'を上へ'), down = mk('↓', move(1), '', name + 'を下へ'); up.disabled = i === 0; down.disabled = i === list.length - 1;
      li.append(el('span', '', name), up, down, mk('編集', () => { renderCourses(i); const inp = $('courseList').querySelector('input'); inp.focus(); }),
        mk('削除', async () => {
          if (!(await ask(`「${name}」を削除しますか?`, 'これから書く予約で選べなくなります。登録済みの予約の表示は変わりません。', '削除する', 'やめる'))) return;
          trySet(() => setCourses(list.filter((_, j) => j !== i)), `「${name}」を削除しました。`); renderCourses();
        }, 'danger'));
      return li;
    }));
    $('courseList').classList.toggle('hidden', !list.length);
  }
  $('courseForm').onsubmit = ev => {
    ev.preventDefault(); const v = $('courseInput').value.trim(), list = getCourses(); if (badName(v, list)) return;
    if (trySet(() => setCourses([...list, v]), `「${v}」を追加しました。`)) { $('courseInput').value = ''; renderCourses(); }
  };

  // ---------- S-4 バックアップ ----------
  const daysSince = iso => Math.floor((Date.now() - new Date(iso)) / 864e5);
  function backupOverdue() { const last = meta.get('lastBackup'); return entries.length > 0 && (!last || daysSince(last) >= 7); }
  function renderBackup() {
    const last = meta.get('lastBackup'), late = backupOverdue();
    $('backupState').classList.toggle('warn', late);
    $('backupTitle').textContent = !last ? 'まだ一度もバックアップしていません' : late ? `${daysSince(last)}日間、バックアップしていません` : 'バックアップできています';
    $('lastBackup').textContent = last ? '最後のバックアップ:' + jpDate(ymd(new Date(last))) : '週に1回、保存してください。';
  }
  $('exportBtn').onclick = () => {
    const settings = { shopName: getShop(), courses: getCourses() };
    const data = JSON.stringify({ app: 'tegaki-yoyaku', version: 1, exportedAt: new Date().toISOString(), settings, entries });
    const a = el('a'); a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' })); a.download = `tegaki-yoyaku-${ymd(new Date())}.json`;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    meta.set('lastBackup', new Date().toISOString()); renderBackup();
    showMsg($('backupMsg'), `予約 ${entries.length}件をファイルにしました。「ファイル」アプリに保存されたか確かめてください。`, 'ok');
  };
  $('importBtn').onclick = () => $('importFile').click();
  $('importFile').onchange = async ev => {
    const f = ev.target.files[0]; ev.target.value = ''; if (!f) return;
    try {
      let data; try { data = JSON.parse(await f.text()); } catch (_) { throw new Error('バックアップのファイルではありません'); }
      const good = e => e && typeof e.id === 'string' && /^\d{4}-\d\d-\d\d$/.test(e.date) && Array.isArray(e.strokes) && e.strokes.every(s => s && Array.isArray(s.pts)) && typeof e.createdAt === 'string';
      if (!data || data.app !== 'tegaki-yoyaku' || !Array.isArray(data.entries) || !data.entries.every(good)) throw new Error('この予約帳のファイルではありません');
      let added = 0, updated = 0;
      for (const e of data.entries) {
        const i = entries.findIndex(x => x.id === e.id);
        if (i < 0) { await store.put(e); entries.push(e); added++; }
        else if (e.updatedAt > entries[i].updatedAt) { await store.put(e); entries[i] = e; updated++; }
      }
      // 店名とコースは、この iPad でまだ決めていないときだけ戻す
      const s = data.settings || {};
      if (meta.get('shopName') === null && typeof s.shopName === 'string' && s.shopName) meta.set('shopName', s.shopName.slice(0, 30));
      if (meta.get('courses') === null && Array.isArray(s.courses)) setCourses(s.courses.filter(x => typeof x === 'string' && x));
      renderBackup(); showMsg($('backupMsg'), `戻しました:追加 ${added}件、更新 ${updated}件`, 'ok');
    } catch (err) { showMsg($('backupMsg'), '戻せませんでした:' + err.message, 'warn'); }
  };

  // ---------- 起動 ----------
  const active = id => $(id).classList.contains('active');
  let resizeTimer;
  window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { if (active('s1')) render(); if (active('s2')) redraw(); }, 150); });
  // 開いたまま日付が変わったら、今日に合わせる
  document.addEventListener('visibilitychange', () => { const k = ymd(new Date()); if (!document.hidden && k !== todayKey) { todayKey = k; if (active('s1')) selectDay(k); } });
  (async () => {
    let failed = '';
    try {
      await store.open(); entries = await store.all();
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist();   // 勝手に消されにくくする
    } catch (err) { failed = '保存場所を開けませんでした。プライベートブラウズでは使えません。(' + err.message + ')'; }
    show('s1'); if (failed) showMsg($('msg'), failed, 'warn');
    if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
  })();
})();
