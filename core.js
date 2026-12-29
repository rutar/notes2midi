// From the staves the reader found to voices on one time line, a MIDI file and one MusicXML file.
// page = { staffs: [{ system, grand, box, musicXml }], cuts?: [bool] }  cuts[i]: a new system starts at staff i (set by hand)
export const STEP = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const num = (e, s, d) => { const t = e.querySelector(s); return t ? parseFloat(t.textContent) : d; };
const mean = (a) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
const EPS = .02;

/** One staff (or grand staff): its bars in quarter notes, its first clefs and its mean pitch. */
export function parseStaff(xml) {
  const out = { bars: [], clefs: [], mid: null, nodes: [] }; if (!xml) return out;
  const doc = new DOMParser().parseFromString(xml, 'text/xml'), part = doc.querySelector('score-partwise > part'); if (!part) return out;
  let div = 1, nom = 0; const pitches = [[], []];
  for (const m of part.querySelectorAll(':scope > measure')) {
    const bar = { len: 0, nom: 0, ev: [], sounds: false }; let t = 0, last = 0;
    for (const e of m.children) {
      if (e.tagName === 'attributes') {
        div = num(e, 'divisions', div); const b = num(e, 'time > beats', 0), y = num(e, 'time > beat-type', 0); if (b && y) nom = b * 4 / y;
        for (const c of e.querySelectorAll('clef')) { const i = +(c.getAttribute('number') || 1) - 1; out.clefs[i] ??= (c.querySelector('sign')?.textContent || 'G') + (c.querySelector('clef-octave-change')?.textContent || ''); }
      } else if (e.tagName === 'backup') t -= num(e, 'duration', 0) / div;
      else if (e.tagName === 'forward') t += num(e, 'duration', 0) / div;
      else if (e.tagName === 'note') {
        const dur = num(e, 'duration', 0) / div, chord = !!e.querySelector(':scope > chord'), on = chord ? last : t, p = e.querySelector(':scope > pitch');
        if (dur > 0) {
          const st = +(e.querySelector(':scope > staff')?.textContent || 1), ev = { st, v: +(e.querySelector(':scope > voice')?.textContent || 1), on, dur };
          if (p) { ev.midi = 12 * (num(p, 'octave', 4) + 1) + STEP[p.querySelector('step').textContent] + num(p, 'alter', 0); ev.cont = !!e.querySelector(':scope > tie[type="stop"]'); bar.sounds = true; pitches[st - 1]?.push(ev.midi); }
          bar.ev.push(ev);
        }
        if (!chord) { last = t; t += dur; }
        bar.len = Math.max(bar.len, on + dur);
      }
    }
    bar.nom = nom; out.bars.push(bar); out.nodes.push(m);
  }
  out.mid = pitches.flat().length ? mean(pitches.flat()) : null; return out;
}

/** A grand staff taken apart: the reader joined two staves of a choir by mistake. */
function half(info, st) {
  const bars = info.bars.map((b) => { const ev = b.ev.filter((e) => e.st === st).map((e) => ({ ...e, st: 1 })); return { ...b, ev, sounds: ev.some((e) => e.midi !== undefined), len: Math.max(0, ...ev.map((e) => e.on + e.dur)) || b.len }; });
  const mids = bars.flatMap((b) => b.ev.filter((e) => e.midi !== undefined).map((e) => e.midi));
  const nodes = info.nodes.map((m) => {
    const n = m.cloneNode(true), kids = [...n.children], of = (e) => +(e.querySelector(':scope > staff')?.textContent || 1), first = kids.findIndex((e) => e.tagName === 'note' && of(e) === st);
    kids.forEach((e, i) => { const move = e.tagName === 'backup' || e.tagName === 'forward'; if ((e.tagName === 'note' && of(e) !== st) || (move && (first < 0 || (st === 2 ? i < first : kids.slice(i).find((x) => x.tagName === 'note' && of(x) !== 1) === kids.slice(i).find((x) => x.tagName === 'note'))))) e.remove(); });
    n.querySelectorAll('staves').forEach((e) => e.remove()); n.querySelectorAll('clef').forEach((e) => { if (+(e.getAttribute('number') || 1) !== st) e.remove(); else e.setAttribute('number', 1); }); n.querySelectorAll('note > staff').forEach((e) => { e.textContent = 1; }); return n;
  });
  return { bars, nodes, clefs: [info.clefs[st - 1] || 'G'], mid: mids.length ? mean(mids) : null };
}
/** The staves of a page as they are grouped: parsed, and lone grand staves among many single ones taken apart. */
export function stavesOf(p) {
  if (p.flat) return p.flat;
  const all = p.staffs.map((s) => ({ system: s.system, grand: s.grand, box: s.box, info: parseStaff(s.musicXml) })), grands = all.filter((s) => s.grand).length;
  p.flat = all.length >= 6 && grands / all.length <= .2 ? all.flatMap((s) => { if (!s.grand) return [s]; const [a, b, c, d] = s.box, h = (b + d) / 2; return [{ ...s, grand: false, box: [a, b, c, h], info: half(s.info, 1) }, { ...s, grand: false, box: [a, h, c, d], info: half(s.info, 2) }]; }) : all;
  return p.flat;
}
/** Bar lines read once too often, or missed, in one staff of a system. */
function evenOut(sys) {
  const cnt = sys.map((x) => x.info.bars.length).filter(Boolean), tally = {}; cnt.forEach((c) => (tally[c] = (tally[c] || 0) + 1));
  const want = +(Object.entries(tally).sort((a, b) => b[1] - a[1])[0]?.[0] || 0), ref = sys.filter((x) => x.info.bars.length === want); if (ref.length < 1 || ref.length * 2 <= cnt.length && cnt.length > 2) return sys;
  if (cnt.length === 2 && cnt[0] !== cnt[1]) return sys;
  const L = Array.from({ length: want }, (_, i) => (ref.find((x) => x.info.bars[i].sounds) || ref[0]).info.bars[i].len);
  return sys.map((x) => {
    if (!x.info.bars.length || x.info.bars.length === want) return x;
    const bars = x.info.bars.slice(), nodes = x.info.nodes.slice();
    for (let i = 0; i < want; i++) {
      if (bars.length > want && bars[i + 1] && bars[i].len < L[i] - EPS && Math.abs(bars[i].len + bars[i + 1].len - L[i]) < EPS) {
        const a = bars[i], b = bars[i + 1]; bars.splice(i, 2, { ...a, len: a.len + b.len, sounds: a.sounds || b.sounds, ev: [...a.ev, ...b.ev.map((e) => ({ ...e, on: e.on + a.len }))] });
        const n = nodes[i].cloneNode(true); [...nodes[i + 1].children].forEach((e) => { if (['note', 'backup', 'forward'].includes(e.tagName)) n.append(n.ownerDocument.importNode(e, true)); }); nodes.splice(i, 2, n);
      } else if (bars.length < want && bars[i] && i + 1 < want && Math.abs(bars[i].len - L[i] - L[i + 1]) < EPS) {
        const a = bars[i], f = (z) => { const ev = a.ev.filter((e) => (e.on < L[i] - EPS) !== z).map((e) => ({ ...e, on: z ? e.on - L[i] : e.on })); return { ...a, ev, sounds: ev.some((e) => e.midi !== undefined), len: z ? L[i + 1] : L[i] }; };
        bars.splice(i, 1, f(false), f(true)); nodes.splice(i, 1, nodes[i], null);
      }
    }
    return { ...x, info: { ...x.info, bars, nodes } };
  });
}

/** Where new systems start: the reader's grouping, corrected by bar counts and by the order of clefs. */
export function autoCuts(staffs, info) {
  const n = staffs.length; if (!n) return [];
  const rows = new Map(); staffs.forEach((s) => rows.set(s.system, (rows.get(s.system) || '') + (s.grand ? '1' : '0')));
  const layouts = [...rows.values()], solid = layouts.length > 1 && new Set(layouts).size === 1 && layouts[0].length > 1, trust = solid ? 3 : .8;
  const clef = (i) => (info[i].clefs[0] || 'G')[0], bars = info.map((x) => x.bars.length);
  const cost = (a, b) => { // staffs a..b-1 as one system
    const cnt = bars.slice(a, b).filter(Boolean), tally = {}; cnt.forEach((c) => (tally[c] = (tally[c] || 0) + 1));
    let c = 1.2 * (cnt.length - Math.max(0, ...Object.values(tally)));
    for (let i = a + 1; i < b; i++) { if (staffs[i].system !== staffs[i - 1].system) c += 1; if (!staffs[i].grand && !staffs[i - 1].grand && clef(i - 1) === 'F' && clef(i) !== 'F') c += 1.6; if (staffs[i - 1].grand && !staffs[i].grand) c += .8; }
    if (a > 0 && staffs[a].system === staffs[a - 1].system) c += trust;
    return c + Math.max(0, b - a - 8);
  };
  const best = [0], from = [0];
  for (let b = 1; b <= n; b++) { best[b] = Infinity; for (let a = 0; a < b; a++) { const c = best[a] + cost(a, b); if (c < best[b] - 1e-9) { best[b] = c; from[b] = a; } } }
  const cuts = new Array(n).fill(false); for (let b = n; b > 0; b = from[b]) cuts[from[b]] = true; return cuts;
}

/** Lines the staves of all systems up in columns: the same column is the same singers or instrument. */
function columns(systems) {
  const cols = [], fit = (c, s) => {
    if (c.grand !== s.grand) return -99;
    const a = c.clef, b = s.info.clefs[0] || a; let v = a === b ? 2 : a[0] === b[0] ? 1.6 : -1;
    if (s.info.mid !== null && c.mids.length) v -= Math.abs(mean(c.mids) - s.info.mid) / 12; return v + .5;
  };
  const order = systems.map((s, i) => i).sort((a, b) => systems[b].length - systems[a].length || a - b), place = [];
  for (const i of order) {
    const S = systems[i], n = S.length, m = cols.length, D = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(-Infinity)), B = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
    for (let x = 0; x <= n; x++) for (let y = 0; y <= m; y++) {
      if (!x && !y) { D[0][0] = 0; continue; }
      const o = [[y ? D[x][y - 1] : -Infinity, 1], [x ? D[x - 1][y] - 1 : -Infinity, 2], [x && y ? D[x - 1][y - 1] + fit(cols[y - 1], S[x - 1]) - y * 1e-4 : -Infinity, 3]];
      for (const [v, k] of o) if (v > D[x][y]) { D[x][y] = v; B[x][y] = k; }
    }
    const got = new Array(n); for (let x = n, y = m; x || y;) { const k = B[x][y]; if (k === 3) { got[--x] = cols[--y]; } else if (k === 1) y--; else { x--; const c = { grand: S[x].grand, clef: S[x].info.clefs[0] || 'G', mids: [] }; cols.splice(y, 0, c); got[x] = c; } }
    got.forEach((c, x) => { if (S[x].info.mid !== null) c.mids.push(S[x].info.mid); }); place[i] = got;
  }
  return { cols, place };
}

const HAND = ['правая рука', 'левая рука'];
/** Splits what one staff line of a choir holds into an upper and a lower voice; a single printed note is sung by both. */
function divide(bars) {
  let duo = 0, chords = 0, onsets = 0, n = 0;
  for (const b of bars) { if (!b) continue; const v = new Set(b.ev.filter((e) => e.midi !== undefined).map((e) => e.v)); if (!v.size) continue; n++; if (v.size > 1) duo++; const o = new Map(); b.ev.forEach((e) => { if (e.midi !== undefined) o.set(e.on, (o.get(e.on) || 0) + 1); }); onsets += o.size; chords += [...o.values()].filter((x) => x > 1).length; }
  if (!(duo >= Math.max(1, n * .1) || chords > onsets * .15)) return [bars.map((b) => b ? b.ev.filter((e) => e.midi !== undefined) : [])];
  const up = [], lo = [];
  bars.forEach((b) => {
    const U = [], L = []; up.push(U); lo.push(L); if (!b) return;
    const keys = [...new Set(b.ev.map((e) => e.v))].sort((x, y) => x - y);
    if (keys.length < 2) {
      const o = new Map(); b.ev.forEach((e) => { if (e.midi !== undefined) o.set(e.on, [...(o.get(e.on) || []), e]); });
      for (const c of o.values()) { c.sort((x, y) => y.midi - x.midi); U.push(c[0]); if (c.length > 1) L.push(...c.slice(1)); else L.push(c[0]); }
      return;
    }
    const A = b.ev.filter((e) => e.v === keys[0]), Z = b.ev.filter((e) => e.v !== keys[0]), note = (e) => e.midi !== undefined;
    const covered = (list, t) => list.some((e) => e.on <= t + EPS && e.on + e.dur > t + EPS);
    U.push(...A.filter(note)); const two = Z.filter(note), same = (e) => U.some((u) => u.midi === e.midi && Math.abs(u.on - e.on) < EPS);
    L.push(...two.filter((e) => !(same(e) && two.some((f) => f !== e && Math.abs(f.on - e.on) < EPS && f.midi !== e.midi))));
    const u0 = U.slice(); u0.forEach((e) => { if (!covered(Z, e.on)) L.push(e); }); two.forEach((e) => { if (!covered(A, e.on)) U.push(e); });
  });
  return [up, lo];
}

export function build(pages) {
  const systems = [], cutsOf = [];
  pages.forEach((p, pi) => {
    const F = stavesOf(p), info = F.map((s) => s.info), cuts = p.cuts?.length === F.length ? p.cuts : autoCuts(F, info); cutsOf.push(cuts);
    F.forEach((s, i) => { if (cuts[i] || !i) systems.push([]); systems[systems.length - 1].push({ grand: s.grand, info: info[i], page: pi }); });
  });
  const live = systems.filter((s) => s.some((x) => x.info.bars.length)).map(evenOut), { cols, place } = columns(live), bars = [], cells = cols.map(() => []); let T = 0;
  live.forEach((sys, si) => {
    const count = Math.max(...sys.map((x) => x.info.bars.length));
    for (let b = 0; b < count; b++) {
      const all = sys.map((x) => x.info.bars[b]), act = all.filter((x) => x?.sounds), use = act.length ? act : all.filter((x) => x?.len > 0), tally = new Map();
      use.forEach((x) => { const k = x.len.toFixed(3); tally.set(k, (tally.get(k) || 0) + 1); });
      const nom = use.find((x) => x.nom)?.nom || 0, len = use.length ? +[...tally].sort((x, y) => y[1] - x[1] || Math.abs(x[0] - nom) - Math.abs(y[0] - nom))[0][0] : nom || 4;
      bars.push({ t: T, len, page: sys[0].page, system: si, bar: b, odd: use.some((x) => Math.abs(x.len - len) > EPS) || all.some((x) => !x), short: nom > 0 && Math.abs(len - nom) > EPS });
      cols.forEach((c, ci) => { const k = place[si].indexOf(c); cells[ci].push(k < 0 ? null : all[k] || null); }); T += len;
    }
  });
  bars.forEach((b, i) => { const ok = i === 0 || i === bars.length - 1 || (bars[i + 1] && Math.abs(b.len + bars[i + 1].len - bars[i - 1].len) < .01) || (Math.abs(b.len + bars[i - 1].len - (bars[i + 1]?.len || 0)) < .01); b.bad = b.odd || (b.short && !ok); });

  const line = (per) => { // events per bar -> notes, ties joined
    const N = []; per.forEach((ev, i) => { const B = bars[i]; [...ev].sort((x, y) => x.on - y.on).forEach((e) => { if (e.on >= B.len - .01) return; const s = B.t + e.on, d = Math.min(e.dur, B.len - e.on), prev = e.cont && N.findLast((x) => x.m === e.midi && Math.abs(x.s + x.d - s) < EPS); if (prev) prev.d += d; else if (!N.some((x) => x.m === e.midi && Math.abs(x.s - s) < EPS)) N.push({ s, d, m: e.midi }); }); }); return N;
  };
  const sung = cols.some((c) => !c.grand), groups = [], tracks = [];
  cols.forEach((c, ci) => {
    const half = (st) => cells[ci].map((b) => b ? { ...b, ev: b.ev.filter((e) => e.st === st) } : null);
    if (!c.grand) groups.push({ clef: c.clef, parts: divide(cells[ci]) });
    else if (!sung) [1, 2].forEach((st) => groups.push({ clef: st === 1 ? 'G' : 'F', parts: divide(half(st)) }));
    else [1, 2].forEach((st) => tracks.push({ id: `a${ci}.${st}`, acc: true, name: 'Аккомпанемент, ' + HAND[st - 1], label: `Accompaniment ${st === 1 ? 'right' : 'left'}`, notes: line(half(st).map((b) => b ? b.ev.filter((e) => e.midi !== undefined) : [])) }));
  });
  const flat = groups.flatMap((g, gi) => g.parts.map((per, k) => ({ g, gi, k, per }))), total = flat.length, F = (g) => g.clef[0] === 'F' || g.clef === 'G-1'; let names = null;
  if (total === 4 && F(groups[groups.length - 1])) names = [['Сопрано', 'Soprano'], ['Альт', 'Alto'], ['Тенор', 'Tenor'], ['Бас', 'Bass']];
  else if (total === 3 && groups.length === 2 && groups[0].parts.length === 2 && F(groups[1])) names = [['Сопрано', 'Soprano'], ['Альт', 'Alto'], ['Бас', 'Bass']];
  else if (total === 2 && groups.length === 1) names = F(groups[0]) ? [['Тенор', 'Tenor'], ['Бас', 'Bass']] : [['Сопрано', 'Soprano'], ['Альт', 'Alto']];
  const voices = flat.map((f, i) => ({ id: `v${f.gi}.${f.k}`, acc: false, name: names?.[i][0] || `Строчка ${f.gi + 1}` + (f.g.parts.length > 1 ? [', верхний голос', ', нижний голос'][f.k] : ''), label: names?.[i][1] || `Staff ${f.gi + 1}` + (f.g.parts.length > 1 ? [' upper', ' lower'][f.k] : ''), notes: line(f.per) }));
  return { tracks: [...voices, ...tracks].filter((t) => t.notes.length), bars, end: T, cuts: cutsOf, live, cols, place };
}

/** One MusicXML file for the whole piece, one part per column of staves. */
export function musicXml(song, title) {
  const esc = (s) => s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]), S = new XMLSerializer();
  const list = song.cols.map((c, i) => `<score-part id="P${i + 1}"><part-name>${c.grand ? 'Accompaniment' : 'Voice ' + (i + 1)}</part-name></score-part>`).join('');
  const parts = song.cols.map((c, ci) => `<part id="P${ci + 1}">` + song.bars.map((b, i) => {
    const k = song.place[b.system].indexOf(c), node = k < 0 ? null : song.live[b.system][k].info.nodes[b.bar];
    if (!node) return `<measure number="${i + 1}"><attributes><divisions>48</divisions></attributes><note><rest measure="yes"/><duration>${Math.round(b.len * 48)}</duration><voice>1</voice></note></measure>`;
    const n = node.cloneNode(true); n.setAttribute('number', i + 1); return S.serializeToString(n);
  }).join('') + '</part>').join('');
  return `<?xml version="1.0" encoding="utf-8"?>\n<score-partwise version="4.0"><work><work-title>${esc(title)}</work-title></work><part-list>${list}</part-list>${parts}</score-partwise>`;
}

const vlq = (n) => { const o = [n & 127]; while ((n >>= 7)) o.unshift((n & 127) | 128); return o; };
const chunk = (id, d) => [...new TextEncoder().encode(id), d.length >>> 24, (d.length >> 16) & 255, (d.length >> 8) & 255, d.length & 255, ...d];
const text = (type, s) => { const b = [...new TextEncoder().encode(s)]; return [0, 255, type, ...vlq(b.length), ...b]; };
/** A type 1 MIDI file, one track per voice, starting at quarter note `from`. bpm counts quarter notes. */
export function midi(tracks, bpm, title = '', from = 0) {
  const Q = 480, us = Math.round(6e7 / bpm);
  const out = [chunk('MTrk', [...text(3, title), 0, 255, 81, 3, us >> 16, (us >> 8) & 255, us & 255, 0, 255, 47, 0])];
  tracks.forEach((t, i) => {
    const ch = i % 15 >= 9 ? i % 15 + 1 : i % 15, ev = [];
    for (const n of t.notes) { const a = Math.round((n.s - from) * Q); ev.push([a, 1, n.m], [Math.max(a + 1, Math.round((n.s - from + n.d) * Q) - 5), 0, n.m]); }
    ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const d = [...text(3, t.label || 'Voice ' + (i + 1)), 0, 192 | ch, t.acc ? 21 : 52]; let at = 0;
    for (const [k, on, m] of ev) { d.push(...vlq(k - at), (on ? 144 : 128) | ch, m, on ? 90 : 0); at = k; }
    d.push(0, 255, 47, 0); out.push(chunk('MTrk', d));
  });
  return new Uint8Array([...chunk('MThd', [0, 1, 0, out.length, Q >> 8, Q & 255]), ...out.flat()]);
}
