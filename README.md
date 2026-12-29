# notes2midi

Turns photos or PDFs of printed sheet music into MIDI, entirely in the browser. Nothing is uploaded.

1. Pick pictures or a PDF.
2. The reader finds the notes (about a minute or two per page, depending on the device).
3. Listen, mute or solo voices, set the tempo, download MIDI or MusicXML.

The first use downloads the reader (163 MB); the browser keeps it, so later the page works offline.
Staves are grouped into systems by the reader's guess, bar counts and clefs; the grouping and the page order can be changed by hand.
Choir staves are split into voices; an accompaniment is found and muted by default.
Bars whose staves do not add up to the same length are marked red. Repeats and voltas are not unrolled.

## Files

| Path | What it is |
|---|---|
| `index.html`, `app.js` | page, note ribbon, playback |
| `core.js` | staves to systems, choir voices and accompaniment; MIDI and MusicXML export |
| `reader.js` | downloads, caches and runs the reader |
| `reader/1.0.0/` | the packed reader: homr-web worker, opencv.js, ONNX Runtime Web, model weights |
| `reader-src/` | source of homr-web (commit 6eb286b); changed here on 2026-12-29: `homr.ts`, `staffParsing.ts`, `worker.ts` return every staff separately |
| `reader-worker.js` | the changed reader, built from `reader-src/src/worker.ts` with esbuild; used instead of the packed `homr-worker` |
| `reader-src.tar.gz` | the same source as one download for visitors |
| `vendor/pdfjs/` | PDF.js 6.5.438 |

Static files only: serve the folder over HTTPS (GitHub Pages or Cloudflare Workers, see `wrangler.jsonc`), no build step.

## Credits and licences

- [homr](https://github.com/liebharc/homr) by Christian Liebhardt and the homr contributors, AGPL-3.0; its model weights are CC BY-SA 4.0 and are used unchanged.
- [homr-web](https://github.com/AceProgrammer/homr-web), the TypeScript port of homr, AGPL-3.0 with homr's app permission.
- opencv.js (Apache-2.0), ONNX Runtime Web (MIT), PDF.js (Apache-2.0), Alegreya Sans (OFL).

This project is AGPL-3.0, see `LICENSE`. Licence texts of the reader's parts are in `reader/1.0.0/`.
