// homr's whole page reading (homr/main.py process_image, without the title): from a photo to MusicXML.
// Part of homr-web, a TypeScript port of homr 1.0.0 (https://github.com/liebharc/homr).
// Licensed under AGPL-3.0 with the homr app permission, see LICENSE and LICENSE_EXCEPTION.md.
import { type CV, type Image, useCv } from './image';
import { type TimeSignature, type XmlGeneratorArguments, generateXml, lastTimeSignatures, serialize } from './musicXml';
import { NumberReader } from './numberRecognition';
import { loadAndPreprocessPredictions } from './pipeline';
import type { OnnxModel } from './segnet';
import { detectSingleStaffs } from './singleStaffs';
import { cleanUpVoice, parseStaffImage } from './staffParsing';
import { StaffRegions } from './staffRegions';
import { groupStaffsWithModels } from './staffRelations';
import { repairSystemsOfPage } from './systemRepair';
import { Staff2Score, parseStaffTromr } from './transformer';
import { EncodedSymbol } from './vocabulary';

export { NoStaffDetectedError } from './singleStaffs';

/** The six models of homr 1.0.0, loaded by the caller (onnxruntime-web). */
export interface HomrModels {
  segnet: OnnxModel;
  encoder: OnnxModel;
  decoder: OnnxModel;
  numbers: OnnxModel;
  pieces: OnnxModel;
  relations: OnnxModel;
}

export type HomrProgress =
  /** The note-finding model works through the page in tiles. */
  | { phase: 'segment'; done: number; total: number }
  /** Finding the staffs, notes and bar lines; quick. */
  | { phase: 'staffs' }
  /**
   * Reading the staffs, the longest part. staff counts from 0, in reading order; symbol is what was just read
   * (its position says the treble or bass staff of a grand staff), null when the staff is finished.
   */
  | { phase: 'read'; staff: number; staffs: number; step: number; symbol: EncodedSymbol | null }
  | { phase: 'write' };

export interface HomrStaff { system: number; grand: boolean; /** x0, y0, x1, y1 in the photo */ box: number[]; /** this staff alone, '' when nothing was read */ musicXml: string }

export interface HomrResult {
  /** The staffs of the page from top to bottom; system is homr's grouping. */
  staffs: HomrStaff[];
  /** The time signature the page ends with, to pass on to the next page. */
  lastTimes: (TimeSignature | null)[];
}

export interface HomrOptions {
  xml?: XmlGeneratorArguments;
  /** The time signatures the previous page ended with, for a page that starts without one. */
  inheritedTimes?: (TimeSignature | null)[] | null;
  onProgress?: (p: HomrProgress) => void;
}

/** Reads one page of sheet music: a BGR photo in, MusicXML out. Throws NoStaffDetectedError when there is no music. */
export async function readSheetMusic(cv: CV, models: HomrModels, photo: Image, options: HomrOptions = {}): Promise<HomrResult> {
  const report = options.onProgress ?? (() => {});
  useCv(cv);
  const { predictions, toInputImage } = await loadAndPreprocessPredictions(cv, models.segnet, photo, (done, total) => report({ phase: 'segment', done, total }));
  report({ phase: 'staffs' });
  const { staffs } = detectSingleStaffs(predictions);
  const rows = repairSystemsOfPage(await groupStaffsWithModels(models.pieces, models.relations, predictions, staffs));
  // notes2midi: every staff is read and written on its own, so that the page can group staves (and regroup them
  // by hand) after the reading. homr joins them here, and takes a page apart when its systems differ.
  const transformer = new Staff2Score(models.encoder, models.decoder);
  const total = rows.reduce((n, r) => n + r.staffs.length, 0);
  const regions = new StaffRegions(rows), numbers = new NumberReader(models.numbers);
  const out: HomrStaff[] = [];
  let staff = 0, time: TimeSignature | null = options.inheritedTimes?.find((t) => t) ?? null;
  for (const [system, row] of rows.entries()) {
    let next: TimeSignature | null = null;
    for (const [voice, s] of row.staffs.entries()) {
      const current = staff++;
      const symbols = await parseStaffImage({ staffIndex: system, voice, staff: s }, predictions.preprocessed, regions, (image, st) => parseStaffTromr(transformer, image, st.isGrandstaff, (step, symbol) => report({ phase: 'read', staff: current, staffs: total, step, symbol })), numbers, toInputImage);
      const box = [toInputImage([s.minX, s.minY]), toInputImage([s.maxX, s.maxY])].flat().map(Math.round);
      if (!symbols.length) { out.push({ system, grand: s.isGrandstaff, box, musicXml: '' }); continue; }
      const root = generateXml(options.xml ?? {}, [[...cleanUpVoice(symbols), new EncodedSymbol('newline')]], '', [time]);
      next ??= lastTimeSignatures(root).find((t) => t) ?? null;
      out.push({ system, grand: s.isGrandstaff, box, musicXml: serialize(root) });
    }
    time = next ?? time;
  }
  report({ phase: 'write' });
  return { staffs: out, lastTimes: [time] };
}
