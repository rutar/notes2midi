import { parsePage, build, midi } from './core.js';
import * as reader from './reader.js';
const $ = (i) => document.getElementById(i), COL = ['#1f4e79', '#c2571a', '#2c7a4b', '#8a3b8f', '#a3341f', '#4d5f8a', '#7a6a12', '#22767d'];
const NOTE = ['до', 'до♯', 'ре', 'ми♭', 'ми', 'фа', 'фа♯', 'соль', 'ля♭', 'ля', 'си♭', 'си'];
let xmls = [], pages = [], song = null, title = '', mute = new Set(), solo = null, busy = 0;

/* ---------- choosing and reading ---------- */
async function pdf(file) {
  const lib = await import('./vendor/pdfjs/pdf.min.mjs'); lib.GlobalWorkerOptions.workerSrc = new URL('vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
  const d = await lib.getDocument({ data: await file.arrayBuffer(), wasmUrl: new URL('vendor/pdfjs/wasm/', import.meta.url).href }).promise, out = [];
  for (let i = 1; i <= d.numPages; i++) out.push(async () => { const p = await d.getPage(i), v = p.getViewport({ scale: 1 }), vp = p.getViewport({ scale: 2000 / Math.min(v.width, v.height) }), c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height; const x = c.getContext('2d', { willReadFrequently: true }); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); await p.render({ canvasContext: x, viewport: vp, canvas: c }).promise; return c; });
  return out;
}
const photo = (file) => async () => { const b = await createImageBitmap(file), k = Math.min(1, 4000 / Math.max(b.width, b.height)), c = document.createElement('canvas'); c.width = Math.round(b.width * k); c.height = Math.round(b.height * k); c.getContext('2d', { willReadFrequently: true }).drawImage(b, 0, 0, c.width, c.height); b.close(); return c; };
const fail = (m) => { $('err').textContent = m; $('err').hidden = !m; };
const bar = (f) => $('pb').style.width = Math.max(0, Math.min(1, f)) * 100 + '%';
const mb = (n) => Math.round(n / 1e6);
const mins = (s) => s < 50 ? 'меньше минуты' : 'около ' + Math.max(1, Math.round(s / 60)) + ' мин';

async function run(files) {
  const me = ++busy; halt(); fail(''); $('res').hidden = true; $('work').hidden = false; $('thumbs').hidden = false; $('thumbs').textContent = ''; $('eta').textContent = ''; bar(0); $('stage').textContent = 'Открываю ноты…';
  let lock = null; const awake = async () => { try { lock = await navigator.wakeLock?.request('screen'); } catch {} }; awake(); const vis = () => document.visibilityState === 'visible' && awake(); document.addEventListener('visibilitychange', vis);
  try {
    const jobs = []; for (const f of files) jobs.push(...(f.type === 'application/pdf' || /\.pdf$/i.test(f.name) ? await pdf(f) : [photo(f)]));
    if (me !== busy) return;
    await reader.start((s) => { if (me !== busy) return; if (s.phase === 'download') { $('stage').textContent = `Скачиваю распознаватель: ${mb(s.done)} из ${mb(s.total)} МБ. Это нужно один раз.`; bar(s.done / s.total); } else { $('stage').textContent = 'Запускаю распознаватель…'; bar(s.done / s.total); } });
    showDl(); if (me !== busy) return;
    const got = [], empty = []; let times = null, took = 0;
    for (let i = 0; i < jobs.length; i++) {
      const c = await jobs[i](); if (me !== busy) return;
      const fg = document.createElement('figure'), th = document.createElement('canvas'), cap = document.createElement('figcaption'); th.width = 168; th.height = 220; th.getContext('2d').drawImage(c, 0, 0, 168, 168 * c.height / c.width); cap.textContent = 'читаю'; fg.append(th, cap); $('thumbs').append(fg); fg.scrollIntoView({ inline: 'nearest', block: 'nearest' });
      const t0 = performance.now(), im = c.getContext('2d').getImageData(0, 0, c.width, c.height); c.width = c.height = 0;
      try {
        const r = await reader.read(im, times, (p) => {
          if (me !== busy) return; let f = 0;
          if (p.phase === 'segment') f = .25 * p.done / Math.max(1, p.total); else if (p.phase === 'staffs') f = .26; else if (p.phase === 'read') f = .27 + .72 * (p.staff + Math.min(.95, p.step / 150)) / Math.max(1, p.staffs); else f = 1;
          $('stage').textContent = `Страница ${i + 1} из ${jobs.length}: ` + (p.phase === 'read' ? `строчка ${p.staff + 1} из ${p.staffs}` : p.phase === 'write' ? 'собираю' : 'ищу ноты');
          bar((i + f) / jobs.length); const s = (performance.now() - t0) / 1000; if (f > .15 && s > 5) $('eta').textContent = 'Осталось ' + mins((s / f) * (1 - f) + (jobs.length - i - 1) * (s / f)) + '. Не закрывай страницу и не гаси экран.';
        });
        if (me !== busy) return; got.push(r.musicXml); times = r.lastTimes; cap.textContent = 'готово';
      } catch (e) { if (me !== busy) return; if (e.kind !== 'no-music') throw e; empty.push(i + 1); cap.textContent = 'нот нет'; }
      took += performance.now() - t0;
    }
    if (!got.length) throw Object.assign(new Error('no music'), { kind: 'no-music' });
    title = files[0].name.replace(/\.[^.]+$/, ''); open(got, 0, 90); if (empty.length) fail('Не нашёл нот на странице ' + empty.join(', ') + '.');
  } catch (e) {
    if (me !== busy) return; console.error(e);
    fail(e.kind === 'no-music' ? 'Нотных строчек не видно. Сними ближе и ровнее, при хорошем свете.' : e.kind === 'files' ? 'Распознаватель скачался с ошибкой. Выбери ноты ещё раз, и он скачается заново.' : /HTTP|fetch|network|short file/i.test(e.message) ? 'Не удалось скачать распознаватель. Проверь интернет и выбери ноты ещё раз: скачанное не пропадёт.' : 'Не получилось прочесть: ' + e.message);
  } finally { document.removeEventListener('visibilitychange', vis); lock?.release?.().catch(() => {}); if (me === busy) $('work').hidden = true; }
}
$('file').onchange = (e) => { const f = [...e.target.files]; e.target.value = ''; if (f.length) run(f); };
$('stop').onclick = () => { busy++; reader.stop(); $('work').hidden = true; $('thumbs').hidden = true; if (song) $('res').hidden = false; };

/* ---------- the result ---------- */
function open(x, grp, bpm) { xmls = x; pages = x.map(parsePage); mute.clear(); solo = null; $('grp').value = grp; $('bpm').value = bpm; $('bpmv').textContent = $('bpm').value; pos = 0; rebuild(); $('ttl').textContent = title; $('res').hidden = false; draw(); keep(); }
function rebuild() {
  song = build(pages, +$('grp').value); const cnt = {}; song.tracks.forEach((t) => (cnt[t.staff] = (cnt[t.staff] || 0) + 1)); const seen = {};
  song.tracks.forEach((t, i) => { seen[t.staff] = (seen[t.staff] || 0) + 1; t.name = `Строчка ${t.staff + 1}` + (cnt[t.staff] > 1 ? ', ' + (cnt[t.staff] === 2 ? ['верхний голос', 'нижний голос'][seen[t.staff] - 1] : 'голос ' + seen[t.staff]) : ''); t.label = `Staff ${t.staff + 1}` + (cnt[t.staff] > 1 ? ' voice ' + seen[t.staff] : ''); t.col = COL[i % COL.length]; });
  const all = song.tracks.flatMap((t) => t.notes.map((n) => n.m)); song.lo = Math.min(...all, 60) - 2; song.hi = Math.max(...all, 72) + 2;
  const bad = song.bars.map((b, i) => b.bad ? i + 1 : 0).filter(Boolean); $('bad').textContent = bad.length ? `Проверь такты, где не сошёлся счёт: ${bad.slice(0, 14).join(', ')}${bad.length > 14 ? ' и ещё ' + (bad.length - 14) : ''}. На ленте они красные.` : '';
  const box = $('tracks'); box.textContent = '';
  for (const t of song.tracks) { const d = document.createElement('div'); d.className = 'tr'; const i = document.createElement('i'), b = document.createElement('b'), on = document.createElement('button'), so = document.createElement('button'); i.style.background = t.col; b.textContent = t.name; on.textContent = 'Звучит'; so.textContent = 'Соло'; on.setAttribute('aria-pressed', !mute.has(t.id)); so.setAttribute('aria-pressed', solo === t.id);
    on.onclick = () => { mute.has(t.id) ? mute.delete(t.id) : mute.add(t.id); again(); }; so.onclick = () => { solo = solo === t.id ? null : t.id; again(); }; d.append(i, b, on, so); box.append(d); }
}
const again = () => { const p = playing; if (p) halt(); rebuild(); draw(); if (p) go(); };
const heard = (t) => solo ? t.id === solo : !mute.has(t.id);
$('grp').onchange = () => { const p = playing; if (p) halt(); mute.clear(); solo = null; pos = 0; rebuild(); draw(); keep(); };
$('bpm').oninput = () => { $('bpmv').textContent = $('bpm').value; if (playing) { halt(); go(); } keep(); };
const save = (data, name, type) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); };
$('mid').onclick = () => save(midi(song.tracks, +$('bpm').value, title), title + '.mid', 'audio/midi');
$('mxl').onclick = () => xmls.forEach((x, i) => save(x, title + (xmls.length > 1 ? '-' + (i + 1) : '') + '.musicxml', 'application/vnd.recordare.musicxml+xml'));
function keep() { try { localStorage.setItem('n2m', JSON.stringify({ xmls, title, grp: +$('grp').value, bpm: +$('bpm').value })); } catch {} }

/* ---------- the ribbon ---------- */
const cv = $('roll'), g = cv.getContext('2d'); let pos = 0, W = 0, H = 0; const PX = 46;
function draw() {
  if (!song || $('res').hidden) return; const dpr = devicePixelRatio || 1, r = cv.getBoundingClientRect(); W = r.width; H = r.height; if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H); const X0 = Math.min(120, W * .3), L = 46, top = 22, rh = (H - top - 6) / (song.hi - song.lo + 1), x = (t) => X0 + (t - pos) * PX, y = (m) => top + (song.hi - m) * rh;
  g.font = '13px AS,sans-serif'; g.textBaseline = 'middle';
  song.bars.forEach((b, i) => { const a = x(b.t), z = x(b.t + b.len); if (z < 0 || a > W) return; if (b.bad) { g.fillStyle = '#b3341f1f'; g.fillRect(a, 0, z - a, H); } g.fillStyle = '#b9c2cd'; g.fillRect(a, 0, 1, H); g.fillStyle = b.bad ? '#b3341f' : '#566173'; g.fillText(i + 1, a + 4, 11); });
  for (const loud of [0, 1]) for (const t of song.tracks) { if (heard(t) != loud) continue; g.globalAlpha = loud ? 1 : .22; g.fillStyle = t.col; for (const n of t.notes) { const a = x(n.s), w = n.d * PX - 2; if (a + w < 0 || a > W) continue; g.beginPath(); g.roundRect(a, y(n.m), Math.max(3, w), Math.max(4, rh - 1), 3); g.fill(); } } g.globalAlpha = 1;
  g.fillStyle = '#ffffffe6'; g.fillRect(0, 0, L, H); g.fillStyle = '#566173'; let last = -99; for (let m = song.hi; m >= song.lo; m--) if ([0, 2, 4, 5, 7, 9, 11].includes(m % 12)) { const v = y(m) + rh / 2; if (v - last > 13) { g.fillText(NOTE[m % 12], 6, v); last = v; } }
  g.fillStyle = '#e08a1e'; g.fillRect(X0 - 1, 0, 2, H);
}
new ResizeObserver(draw).observe(cv); document.fonts?.ready.then(draw);
let drag = null; cv.onpointerdown = (e) => { drag = [e.clientX, pos, playing]; if (playing) halt(); cv.setPointerCapture(e.pointerId); };
cv.onpointermove = (e) => { if (drag) { pos = Math.max(0, Math.min(song.end, drag[1] - (e.clientX - drag[0]) / PX)); draw(); } };
cv.onpointerup = cv.onpointercancel = () => { const d = drag; drag = null; if (d?.[2]) go(); };
cv.onkeydown = (e) => { const k = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (k) { e.preventDefault(); const p = playing; if (p) halt(); pos = Math.max(0, Math.min(song.end, pos + k)); draw(); if (p) go(); } };

/* ---------- sound: a soft sine per note, scheduled a little ahead ---------- */
let ac = null, out = null, playing = false, t0 = 0, p0 = 0, queue = [], qi = 0, timer = 0, live = new Set();
function go() {
  if (!ac) { ac = new (window.AudioContext || window.webkitAudioContext)(); const c = ac.createDynamicsCompressor(); out = ac.createGain(); out.gain.value = .5; out.connect(c); c.connect(ac.destination); }
  ac.resume(); if (pos >= song.end - .05) pos = 0; playing = true; $('play').textContent = 'Пауза'; p0 = pos; t0 = ac.currentTime + .12; const loud = song.tracks.filter(heard), amp = .5 / Math.sqrt(Math.max(1, loud.length));
  queue = loud.flatMap((t) => t.notes.filter((n) => n.s + n.d > pos + .02).map((n) => ({ s: Math.max(n.s, pos), e: n.s + n.d, m: n.m, amp }))).sort((a, b) => a.s - b.s); qi = 0; feed(); timer = setInterval(feed, 100); requestAnimationFrame(tick);
}
const sec = () => 60 / $('bpm').value;
function feed() { const lim = ac.currentTime + .5; while (qi < queue.length) { const n = queue[qi], a = t0 + (n.s - p0) * sec(); if (a > lim) break; qi++; const z = Math.max(a + .06, t0 + (n.e - p0) * sec() - .02), o = ac.createOscillator(), v = ac.createGain(); o.frequency.value = 440 * 2 ** ((n.m - 69) / 12); v.gain.setValueAtTime(0, a); v.gain.linearRampToValueAtTime(n.amp, a + .025); v.gain.setValueAtTime(n.amp, Math.max(a + .025, z - .03)); v.gain.linearRampToValueAtTime(0, z + .02); o.connect(v); v.connect(out); o.start(a); o.stop(z + .05); live.add(o); o.onended = () => live.delete(o); } }
function halt() { if (!playing) return; playing = false; clearInterval(timer); $('play').textContent = 'Слушать'; const n = ac.currentTime; out.gain.cancelScheduledValues(n); out.gain.setTargetAtTime(0, n, .01); const old = [...live], og = out; live = new Set(); setTimeout(() => { old.forEach((o) => { try { o.stop(); } catch {} }); og.disconnect(); }, 80); out = ac.createGain(); out.gain.value = .5; out.connect(ac.destination); }
function tick() { if (!playing) return; pos = Math.max(p0, p0 + (ac.currentTime - t0) / sec()); if (pos >= song.end) { halt(); pos = 0; draw(); return; } draw(); requestAnimationFrame(tick); }
$('play').onclick = () => { if (playing) halt(); else go(); }; $('back').onclick = () => { const p = playing; if (p) halt(); pos = 0; draw(); if (p) go(); };

/* ---------- start ---------- */
const showDl = () => reader.isDownloaded().then((y) => $('dl').textContent = y ? 'Распознаватель уже на устройстве, можно работать без интернета.' : 'В первый раз скачается распознаватель, 163 МБ. Лучше через Wi-Fi.').catch(() => {});
showDl(); try { const o = JSON.parse(localStorage.getItem('n2m') || 'null'); if (o?.xmls?.length) { title = o.title; open(o.xmls, o.grp, o.bpm); } } catch (e) { console.error(e); }
if ('serviceWorker' in navigator && location.protocol === 'https:' || location.hostname === '127.0.0.1') navigator.serviceWorker?.register('sw.js').catch(() => {});
window.__n = { get song() { return song; }, midi, get pos() { return pos; } };
