// 手書きの行の先頭から時刻を読み取る(iPad の中だけで動く。インターネットに送らない)
// 試作 prototype/time.html と同じしくみ。直すときは両方そろえる。
// 使い方:TimeReader.readTime(strokes) → { time:'18:30', written:'6:30', margin } または null
(() => {
'use strict';
// =====================================================================
// 時刻の読み取り(すべて iPad の中で動く)
//  1. 線を文字ごとに分ける  2. 数字の見本と形を比べる  3. 時刻としてありえる組み合わせを選ぶ
//  形の比べ方は「$P 点群認識」という、点の集まりどうしの近さを測る方法
// =====================================================================
const TR = (() => {
  const N = 32, P = Math.PI;
  // 形の近さの目安(小さいほど近い)。数字は 0.75 くらいまで、数字でない字(名前など)は 0.8 以上になる(2026-12-20 に測定)
  const NOT_DIGIT = 1.0;     // これより遠ければ「数字ではない」とみなし、そこで時刻を終える
  const STRICT_NO_COLON = 0.8; // 「:」がない読み方は間違いやすいので、どの字もこれより近いときだけ認める
  const d2 = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
  function bbox(pts) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of pts) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
    return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
  }
  // 文字の線 → 正規化した32点
  function cloud(strokes) {
    const pts = [];
    strokes.forEach((s, i) => s.forEach(p => pts.push({ x: p[0], y: p[1], id: i })));
    let len = 0;
    for (let i = 1; i < pts.length; i++) if (pts[i].id === pts[i - 1].id) len += Math.sqrt(d2(pts[i - 1], pts[i]));
    let out;
    if (len < 1e-6) { const c = pts.reduce((a, p) => ({ x: a.x + p.x / pts.length, y: a.y + p.y / pts.length }), { x: 0, y: 0 }); out = Array.from({ length: N }, () => ({ ...c })); }
    else {
      const I = len / (N - 1); let D = 0; out = [{ ...pts[0] }];
      for (let i = 1; i < pts.length; i++) {
        if (pts[i].id !== pts[i - 1].id) continue;
        const d = Math.sqrt(d2(pts[i - 1], pts[i]));
        if (d > 0 && D + d >= I) {
          const t = (I - D) / d, q = { x: pts[i - 1].x + t * (pts[i].x - pts[i - 1].x), y: pts[i - 1].y + t * (pts[i].y - pts[i - 1].y), id: pts[i].id };
          out.push(q); pts.splice(i, 0, q); D = 0;
        } else D += d;
      }
      while (out.length < N) out.push({ ...pts[pts.length - 1] });
      out.length = N;
    }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of out) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    const sz = Math.max(x1 - x0, y1 - y0) || 1;
    const sc = out.map(p => ({ x: (p.x - x0) / sz, y: (p.y - y0) / sz }));
    const cx = sc.reduce((a, p) => a + p.x, 0) / N, cy = sc.reduce((a, p) => a + p.y, 0) / N;
    return sc.map(p => ({ x: p.x - cx, y: p.y - cy }));
  }
  function cd(a, b, start) {
    const used = new Uint8Array(N); let sum = 0, i = start, k = 0;
    do {
      let min = Infinity, idx = 0;
      for (let j = 0; j < N; j++) if (!used[j]) { const d = d2(a[i], b[j]); if (d < min) { min = d; idx = j; } }
      used[idx] = 1; sum += (1 - k / N) * Math.sqrt(min); k++; i = (i + 1) % N;
    } while (i !== start);
    return sum;
  }
  function match(a, b) { let best = Infinity; const step = Math.floor(Math.sqrt(N)); for (let i = 0; i < N; i += step) best = Math.min(best, cd(a, b, i), cd(b, a, i)); return best; }
  const aspectOf = strokes => { const b = bbox(strokes.flat()); return Math.log(Math.min(3, Math.max(0.06, (b.w + 1) / (b.h + 1)))); };

  // ---- 数字の見本(縦100の枠で描いた形。少しずつ傾け・幅を変えて増やす) ----
  const arc = (cx, cy, rx, ry, a0, a1, n = 24) => { const p = []; for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; p.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]); } return p; };
  const eight = () => { const p = []; for (let i = 0; i <= 48; i++) { const t = i / 48 * 2 * P; p.push([50 + 24 * Math.sin(2 * t), 50 - 50 * Math.cos(t)]); } return p; };
  const BASE = {
    '0': [[arc(50, 50, 30, 50, -P / 2, -2.5 * P)], [arc(50, 50, 20, 50, -P / 2, 1.5 * P)]],
    '1': [[[[50, 0], [50, 100]]], [[[32, 22], [50, 0], [50, 100]]], [[[32, 22], [50, 0], [50, 100]], [[30, 100], [70, 100]]]],
    '2': [[[...arc(50, 28, 28, 28, P, 2.25 * P), [22, 100], [80, 100]]], [[...arc(48, 30, 28, 30, 1.1 * P, 2.15 * P), [20, 96], [40, 88], [80, 100]]]],
    '3': [[[...arc(48, 25, 27, 25, 1.1 * P, 2.5 * P), ...arc(48, 75, 28, 25, 1.5 * P, 2.9 * P)]], [[[22, 0], [75, 0], [45, 40], ...arc(48, 72, 28, 28, 1.4 * P, 2.9 * P)]]],
    '4': [[[[60, 0], [15, 70], [85, 70]], [[62, 30], [62, 100]]], [[[20, 0], [15, 60], [80, 60]], [[60, 10], [60, 100]]], [[[62, 100], [62, 0], [15, 68], [85, 68]]]],
    '5': [[[[30, 2], [26, 42], ...arc(48, 68, 28, 30, -0.8 * P, 0.8 * P)], [[30, 0], [75, 0]]], [[[75, 0], [30, 0], [26, 42], ...arc(48, 68, 28, 30, -0.8 * P, 0.8 * P)]]],
    '6': [[[[72, 4], [50, 10], [32, 35], [25, 65], ...arc(50, 75, 25, 25, P, 3 * P)]], [[[65, 0], [30, 45], ...arc(50, 72, 25, 28, P, 3 * P)]]],
    '7': [[[[20, 0], [80, 0], [40, 100]]], [[[20, 0], [80, 0], [40, 100]], [[35, 50], [70, 50]]], [[[20, 12], [20, 0], [80, 0], [45, 100]]]],
    '8': [[arc(50, 25, 22, 25, 0, 2 * P), arc(50, 73, 27, 27, 0, 2 * P)], [eight()]],
    '9': [[arc(48, 28, 26, 28, 0, 2 * P), [[74, 28], [70, 100]]], [[...arc(48, 28, 26, 28, 0.1 * P, 2.1 * P), [72, 70], [55, 100]]]],
  };
  let templates = [];
  function addTemplate(d, strokes, personal) { templates.push({ d, cloud: cloud(strokes), aspect: aspectOf(strokes), personal }); }
  function buildTemplates(personal) {
    templates = [];
    for (const d in BASE) for (const v of BASE[d]) for (const sh of [-0.25, 0, 0.25]) for (const sx of [0.75, 1, 1.3]) {
      addTemplate(d, v.map(s => s.map(([x, y]) => [50 + (x - 50) * sx + sh * (50 - y), y])), false);
    }
    for (const t of personal) addTemplate(t.d, t.strokes, true);
  }
  function classify(strokes) {
    const c = cloud(strokes), a = aspectOf(strokes), best = {};
    for (const t of templates) {
      const s = match(c, t.cloud) + 0.35 * Math.abs(a - t.aspect) - (t.personal ? 0.05 : 0);
      if (!(t.d in best) || s < best[t.d]) best[t.d] = s;
    }
    return Object.entries(best).map(([d, s]) => ({ d, s })).sort((x, y) => x.s - y.s);
  }

  // ---- 線を文字ごとに分ける ----
  function segment(S) {
    const boxes = S.map(bbox);
    const hs = boxes.map(b => b.h).filter(h => h > 8).sort((a, b) => a - b);
    const H = hs.length ? Math.max(40, hs[Math.min(hs.length - 1, Math.floor(hs.length * 0.75))]) : 80;
    const isDot = b => Math.max(b.w, b.h) < 0.25 * H;
    const groups = [], dots = [];
    S.map((s, i) => i).sort((i, j) => boxes[i].x0 - boxes[j].x0).forEach(i => {
      const b = boxes[i];
      if (isDot(b)) { dots.push(i); return; }
      // 同じ文字かどうか:細い線(1 や 4 の縦棒)は、中心が相手の内側にあるときだけ同じ文字とみなす。
      // こうしないと、「15」の 1 が隣の 5 に少し重なっただけでくっついてしまう。
      const narrow = w => w < 0.22 * H;
      const inside = (cx, x0, x1) => { const m = 0.12 * (x1 - x0); return cx > x0 + m && cx < x1 - m; };
      const g = groups.find(g => {
        const gw = g.x1 - g.x0, ov = Math.min(g.x1, b.x1) - Math.max(g.x0, b.x0);
        if (ov <= 0) return false;
        if (narrow(b.w) && narrow(gw)) return ov > 0.5 * Math.min(gw, b.w) && Math.abs((g.x0 + g.x1) / 2 - b.cx) < 0.12 * H;
        if (narrow(b.w)) return inside(b.cx, g.x0, g.x1);
        if (narrow(gw)) return inside((g.x0 + g.x1) / 2, b.x0, b.x1);
        return ov > 0.3 * Math.min(gw, b.w);
      });
      if (g) { g.idx.push(i); g.x0 = Math.min(g.x0, b.x0); g.x1 = Math.max(g.x1, b.x1); g.y0 = Math.min(g.y0, b.y0); g.y1 = Math.max(g.y1, b.y1); }
      else groups.push({ type: 'g', idx: [i], x0: b.x0, x1: b.x1, y0: b.y0, y1: b.y1 });
    });
    // 点が2つ縦に並んでいれば「:」、1つなら「.」(どちらも区切りとして扱う)
    const tokens = groups.slice(), used = new Set();
    dots.forEach(i => {
      if (used.has(i)) return;
      const a = boxes[i];
      const j = dots.find(j => j !== i && !used.has(j) && Math.abs(boxes[j].cx - a.cx) < 0.35 * H && Math.abs(boxes[j].cy - a.cy) > 0.12 * H);
      const parts = j === undefined ? [i] : [i, j];
      parts.forEach(k => used.add(k));
      const bs = parts.map(k => boxes[k]);
      tokens.push({ type: ':', idx: parts, x0: Math.min(...bs.map(b => b.x0)), x1: Math.max(...bs.map(b => b.x1)), y0: Math.min(...bs.map(b => b.y0)), y1: Math.max(...bs.map(b => b.y1)) });
    });
    tokens.sort((a, b) => (a.x0 + a.x1) - (b.x0 + b.x1));
    // 左から、間が大きく空くところ(名前の前)までを時刻とみなす
    // 「1」のような細い字や「:」のまわりは、すき間が広く見えるので少し大目に見る。
    // 「:」のあとは分の2文字が必ず来るので、すき間が広くても2文字までは読む。
    const time = [], narrowT = t => t.type === ':' || (t.x1 - t.x0) < 0.22 * H;
    for (const t of tokens) {
      if (!time.length) { if (t.type === ':') continue; time.push(t); continue; }
      const prev = time[time.length - 1], gap = t.x0 - prev.x1;
      const ci = time.findIndex(x => x.type === ':');
      const needMin = ci >= 0 && time.slice(ci + 1).filter(x => x.type === 'g').length < 2;
      const limit = needMin ? 1.2 * H : (narrowT(t) || narrowT(prev)) ? 0.75 * H : 0.55 * H;
      if (gap > limit || time.length >= 6) break;
      if (ci >= 0 && !needMin) break;   // 分の2文字を読んだら終わり
      time.push(t);
    }
    return { H, tokens, time };
  }

  // ---- 時刻としてありえる組み合わせを選ぶ ----
  function to24(h) { if (h >= 1 && h <= 11) return h + 12; if (h >= 12 && h <= 23) return h; return -1; }
  function parse(seq) {
    const ci = seq.findIndex(t => t.type === ':');
    const digits = seq.filter(t => t.type === 'g');
    const layouts = [];
    if (ci >= 0) {
      const L = seq.slice(0, ci).filter(t => t.type === 'g'), R = seq.slice(ci + 1).filter(t => t.type === 'g');
      if (L.length >= 1 && L.length <= 2) {
        if (R.length >= 2) layouts.push({ h: L, m: R.slice(0, 2), pen: 0 });
        else if (R.length === 0) layouts.push({ h: L, m: [], pen: 0.3 });
      }
    } else {
      const n = digits.length, lay = (h, m) => layouts.push({ h: digits.slice(0, h), m: digits.slice(h, h + m), pen: 0.6 * (n - h - m) });
      if (n >= 1) lay(1, 0); if (n >= 2) lay(2, 0); if (n >= 3) lay(1, 2); if (n >= 4) lay(2, 2);
    }
    const results = [];
    for (const lo of layouts) {
      const toks = [...lo.h, ...lo.m];
      const opts = toks.map(t => t.cands.slice(0, 3));
      const walk = (k, pick) => {
        if (k === toks.length) {
          const hs = pick.slice(0, lo.h.length).map(p => p.d).join(''), ms = pick.slice(lo.h.length).map(p => p.d).join('') || '00';
          const h = +hs, m = +ms, h24 = to24(h);
          if (h24 < 0 || m > 59) return;
          if (ci < 0 && pick.some(p => p.s > STRICT_NO_COLON)) return;
          let s = pick.reduce((a, p) => a + p.s, 0) + lo.pen;
          if (h24 < 16) s += 0.5;                                    // 夜の営業(16〜23時)を優先
          s += m === 0 ? 0 : m === 30 ? 0.05 : (m === 15 || m === 45) ? 0.15 : 0.4;   // よく使う分を優先
          results.push({ time: `${h24}:${String(m).padStart(2, '0')}`, written: `${hs}:${ms}`, s, pick, toks });
          return;
        }
        for (const o of opts[k]) walk(k + 1, [...pick, o]);
      };
      walk(0, []);
    }
    results.sort((a, b) => a.s - b.s);
    const best = results[0];
    if (!best) return null;
    const second = results.find(r => r.time !== best.time);
    best.margin = second ? second.s - best.s : 9;
    best.second = second ? second.time : null;
    return best;
  }

  function read(strokeList) {
    const S = strokeList.map(s => s.map(p => [p[0], p[1]])).filter(s => s.length);
    if (!S.length) return null;
    const seg = segment(S);
    let seq = seg.time.map(t => t.type === 'g' ? { ...t, cands: classify(t.idx.map(i => S[i])) } : t);
    // 数字でない字が出てきたら、そこで時刻を終える(先頭が数字でなければ「読めない」)
    const cut = seq.findIndex(t => t.type === 'g' && t.cands[0].s > NOT_DIGIT);
    if (cut >= 0) seq = seq.slice(0, cut);
    if (!seq.length) return { seg, seq, best: null };
    const best = parse(seq);
    return { seg, seq, best };
  }
  return { read, classify, buildTemplates, bbox };
})();
TR.buildTemplates([]);
window.TimeReader = {
  // strokes は予約の形({ pts:[[x,y,筆圧,時間],...] } の並び)
  readTime(strokes) {
    const r = TR.read(strokes.map(s => s.pts || s));
    return r && r.best ? { time: r.best.time, written: r.best.written, margin: r.best.margin } : null;
  },
};
})();
