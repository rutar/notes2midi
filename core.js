// MusicXML -> staves/voices on one time line, and -> a MIDI file. No DOM needed except DOMParser.
export const STEP = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const num = (e, s, d) => { const t = e.querySelector(s); return t ? parseFloat(t.textContent) : d; };

/** One page: rows of systems per part; a row is a list of bars {len, nom, ev:[{v,on,dur,midi,cont}]} in quarter notes. */
export function parsePage(xml) {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  if (doc.querySelector('parsererror')) throw new Error('bad MusicXML');
  return [...doc.querySelectorAll('score-partwise > part')].map((part) => {
    const rows = [[]]; let div = 1, nom = 0;
    for (const m of part.querySelectorAll(':scope > measure')) {
      if (m.querySelector(':scope > print[new-system="yes"]') && rows[rows.length - 1].length) rows.push([]);
      const bar = { len: 0, nom: 0, ev: [] }; let t = 0, last = 0;
      for (const e of m.children) {
        if (e.tagName === 'attributes') {
          div = num(e, 'divisions', div);
          const b = num(e, 'time > beats', 0), y = num(e, 'time > beat-type', 0); if (b && y) nom = b * 4 / y;
        } else if (e.tagName === 'backup') t -= num(e, 'duration', 0) / div;
        else if (e.tagName === 'forward') t += num(e, 'duration', 0) / div;
        else if (e.tagName === 'note') {
          const dur = num(e, 'duration', 0) / div, chord = !!e.querySelector(':scope > chord'), on = chord ? last : t;
          const p = e.querySelector(':scope > pitch');
          if (p && dur > 0) bar.ev.push({ v: (e.querySelector(':scope > staff')?.textContent || '1') + '.' + (e.querySelector(':scope > voice')?.textContent || '1'),
            on, dur, midi: 12 * (num(p, 'octave', 4) + 1) + STEP[p.querySelector('step').textContent] + num(p, 'alter', 0), cont: !!e.querySelector(':scope > tie[type="stop"]') });
          if (!chord) { last = t; t += dur; }
          bar.len = Math.max(bar.len, on + dur);
        }
      }
      bar.nom = nom; rows[rows.length - 1].push(bar);
    }
    return rows;
  });
}

/** Joins pages. together = 0: as the reader grouped the staves; N: every N staves down the page sound together. */
export function build(pages, together = 0) {
  const tracks = new Map(), bars = []; let T = 0;
  for (let pi = 0; pi < pages.length; pi++) {
    const parts = pages[pi], n = Math.max(0, ...parts.map((p) => p.length)); let systems = [];
    for (let s = 0; s < n; s++) systems.push(parts.map((p) => p[s] || []));
    if (together) { const all = systems.flat().filter((r) => r.length); systems = []; for (let i = 0; i < all.length; i += together) systems.push(all.slice(i, i + together)); }
    for (const sys of systems) {
      const count = Math.max(0, ...sys.map((r) => r.length));
      for (let b = 0; b < count; b++) {
        const lens = sys.map((r) => r[b]?.len || 0).filter((x) => x > 0), tally = new Map();
        lens.forEach((l) => { const k = l.toFixed(3); tally.set(k, (tally.get(k) || 0) + 1); });
        const nom = sys.map((r) => r[b]?.nom || 0).find((x) => x) || 0;
        // the length most staves agree on; when they disagree evenly, the one the time signature asks for
        let len = lens.length ? [...tally].sort((x, y) => y[1] - x[1] || Math.abs(x[0] - nom) - Math.abs(y[0] - nom))[0][0] * 1 : nom || 4;
        const odd = lens.some((l) => Math.abs(l - len) > .02) || (sys.some((r) => !r[b]) && sys.length > 1);
        bars.push({ t: T, len, page: pi, odd, short: nom > 0 && Math.abs(len - nom) > .02 });
        sys.forEach((r, st) => { for (const e of r[b]?.ev || []) {
          if (e.on >= len - .01) continue;
          const id = st + '|' + e.v; if (!tracks.has(id)) tracks.set(id, { id, staff: st, v: e.v, notes: [] });
          const N = tracks.get(id).notes, s = T + e.on, d = Math.min(e.dur, len - e.on);
          const prev = e.cont && N.findLast((x) => x.m === e.midi && Math.abs(x.s + x.d - s) < .02);
          if (prev) prev.d += d; else N.push({ s, d, m: e.midi });
        } });
        T += len;
      }
    }
  }
  const list = [...tracks.values()].sort((a, b) => a.staff - b.staff || (a.v < b.v ? -1 : 1));
  // a bar that is too short is suspicious unless it begins or ends the piece, or the next one completes it
  bars.forEach((b, i) => { const pick = i === 0 || i === bars.length - 1 || Math.abs(b.len + (bars[i + 1]?.len || 0) - bars[i].len) < .01; b.bad = b.odd || (b.short && !pick); });
  return { tracks: list, bars, end: T };
}

const vlq = (n) => { const o = [n & 127]; while ((n >>= 7)) o.unshift((n & 127) | 128); return o; };
const chunk = (id, d) => [...new TextEncoder().encode(id), d.length >>> 24, (d.length >> 16) & 255, (d.length >> 8) & 255, d.length & 255, ...d];
const text = (type, s) => { const b = [...new TextEncoder().encode(s)]; return [0, 255, type, ...vlq(b.length), ...b]; };
/** A type 1 MIDI file, one track per voice. bpm counts quarter notes. */
export function midi(tracks, bpm, title = '') {
  const Q = 480, us = Math.round(6e7 / bpm);
  const out = [chunk('MTrk', [...text(3, title), 0, 255, 81, 3, us >> 16, (us >> 8) & 255, us & 255, 0, 255, 47, 0])];
  tracks.forEach((t, i) => {
    const ch = i % 15 >= 9 ? i % 15 + 1 : i % 15, ev = [];
    for (const n of t.notes) { ev.push([Math.round(n.s * Q), 1, n.m], [Math.max(Math.round(n.s * Q) + 1, Math.round((n.s + n.d) * Q)), 0, n.m]); }
    ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const d = [...text(3, t.label || 'Voice ' + (i + 1)), 0, 192 | ch, 52]; let at = 0;
    for (const [k, on, m] of ev) { d.push(...vlq(k - at), (on ? 144 : 128) | ch, m, on ? 90 : 0); at = k; }
    d.push(0, 255, 47, 0); out.push(chunk('MTrk', d));
  });
  return new Uint8Array([...chunk('MThd', [0, 1, 0, out.length, Q >> 8, Q & 255]), ...out.flat()]);
}
