// Downloads the music reader (homr-web) once, keeps it in the browser's cache, and reads pictures with it.
const BASE = new URL('reader/1.0.0/', import.meta.url).href, STORE = 'reader-1.0.0';
let worker = null, starting = null, seq = 0;
const store = () => ('caches' in self ? caches.open(STORE).catch(() => null) : Promise.resolve(null));

async function part(c, url, size) {
  const hit = c && await c.match(url).catch(() => null); if (hit) { const b = await hit.blob(); if (b.size === size) return b; }
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url); if (!r.ok) throw new Error('HTTP ' + r.status);
      const b = await r.blob(); if (b.size !== size) throw new Error('short file');
      if (c) await c.put(url, new Response(b)).catch(() => {});
      return b;
    } catch (e) { if (i >= 3) throw e; await new Promise((r) => setTimeout(r, 800 * 2 ** i)); }
  }
}
export async function isDownloaded() {
  const c = await store(); if (!c) return false;
  const m = await c.match(BASE + 'manifest.json'); if (!m) return false;
  const have = new Set((await c.keys()).map((r) => r.url)); return (await m.json()).files.every((f) => f.parts.every((p) => have.has(BASE + p.path)));
}
/** onStep({phase:'download',done,total}|{phase:'load',done,total}) */
export function start(onStep = () => {}) {
  return starting ||= (async () => {
    const c = await store(); navigator.storage?.persist?.().catch(() => {});
    let man, hit = c && await c.match(BASE + 'manifest.json');
    if (hit) man = await hit.json(); else { const r = await fetch(BASE + 'manifest.json'); if (!r.ok) throw new Error('HTTP ' + r.status); if (c) await c.put(BASE + 'manifest.json', r.clone()); man = await r.json(); }
    const files = {}, jobs = []; let done = 0;
    for (const f of man.files) { files[f.name] = { parts: [], sha256: f.sha256, gzip: f.gzip }; f.parts.forEach((p, i) => jobs.push([f.name, i, p])); }
    await Promise.all([0, 1, 2, 3].map(async () => { for (let j; (j = jobs.shift());) { files[j[0]].parts[j[1]] = await part(c, BASE + j[2].path, j[2].size); onStep({ phase: 'download', done: done += j[2].size, total: man.download }); } }));
    const w = files['homr-worker.js']; delete files['homr-worker.js'];
    const src = await new Response(new Blob(w.parts).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    worker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    await new Promise((ok, no) => {
      worker.onmessage = ({ data: d }) => { if (d.type === 'loading') onStep({ phase: 'load', ...d }); else if (d.type === 'ready') ok(); else if (d.type === 'error') no(Object.assign(new Error(d.message), { kind: d.kind })); };
      worker.onerror = (e) => no(new Error(e.message || 'worker'));
      worker.postMessage({ type: 'init', files });
    });
  })().catch(async (e) => { starting = null; worker?.terminate(); worker = null; if (e.kind === 'files' && 'caches' in self) await caches.delete(STORE); throw e; });
}
export function stop() { worker?.terminate(); worker = null; starting = null; }
/** image: ImageData. Resolves to {musicXml, lastTimes, seconds}. */
export function read(image, inheritedTimes, onProgress) {
  const id = ++seq;
  return new Promise((ok, no) => {
    worker.onerror = (e) => no(new Error(e.message || 'worker'));
    worker.onmessage = ({ data: d }) => { if (d.id !== id) return; if (d.type === 'progress') onProgress(d.progress); else if (d.type === 'result') ok(d); else if (d.type === 'error') no(Object.assign(new Error(d.message), { kind: d.kind })); };
    const data = new Uint8Array(image.data.buffer); worker.postMessage({ type: 'read', id, inheritedTimes, image: { width: image.width, height: image.height, channels: 4, data } }, [data.buffer]);
  });
}
