/**
 * In-browser plate reading with Tesseract OCR. Good enough for a pilot with
 * clear, well-lit plates held inside the guide box; a real installation should
 * use a dedicated ANPR camera or service (see docs/CAMERAS.md).
 */
import { normalizePlate } from '@plategate/core';

type Worker = import('tesseract.js').Worker;
let workerPromise: Promise<Worker> | null = null;

/** Load the OCR engine once. The first load fetches about 5 MB from this server. */
export function loadOcr(): Promise<Worker> {
  if (!workerPromise) {
    workerPromise = (async () => {
      const { createWorker, PSM } = await import('tesseract.js');
      // Files are served by this app (see scripts/copy-ocr.mjs), so no internet is needed.
      const worker = await createWorker('eng', 1, {
        workerPath: '/ocr/worker.min.js',
        corePath: '/ocr',
        langPath: '/ocr',
        gzip: true,
      });
      // No character whitelist: with one, this engine reports 0% confidence for everything.
      // Non-plate characters are stripped afterwards instead.
      await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE });
      return worker;
    })().catch((e) => {
      workerPromise = null;
      throw e;
    });
  }
  return workerPromise;
}

/** The guide box, as fractions of the video frame. */
export const GUIDE = { x: 0.1, y: 0.36, w: 0.8, h: 0.28 };

/** Crop the guide box from the video, enlarge it and boost contrast for OCR. */
export function grabPlateImage(video: HTMLVideoElement, canvas: HTMLCanvasElement): boolean {
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw || !vh) return false;
  const sx = vw * GUIDE.x, sy = vh * GUIDE.y, sw = vw * GUIDE.w, sh = vh * GUIDE.h;
  const scale = Math.min(3, 1000 / sw);
  canvas.width = Math.round(sw * scale);
  canvas.height = Math.round(sh * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  // Grayscale, then stretch contrast between the 5th and 95th percentile.
  const hist = new Uint32Array(256);
  for (let i = 0; i < d.length; i += 4) {
    const g = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) | 0;
    d[i] = g;
    hist[g]++;
  }
  const total = d.length / 4;
  let lo = 0, hi = 255, acc = 0;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > total * 0.05) { lo = v; break; } }
  acc = 0;
  for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc > total * 0.05) { hi = v; break; } }
  const range = Math.max(1, hi - lo);
  for (let i = 0; i < d.length; i += 4) {
    const v = Math.max(0, Math.min(255, ((d[i] - lo) * 255) / range));
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  ctx.putImageData(img, 0, 0);
  return true;
}

export interface OcrResult { plate: string; confidence: number }

/** Read the plate in the canvas. Returns null if nothing plate-like was found. */
export async function readPlate(canvas: HTMLCanvasElement): Promise<OcrResult | null> {
  const worker = await loadOcr();
  const { data } = await worker.recognize(canvas);
  // Take the longest run of plate characters on the line (ignores stray edge marks).
  const candidates = data.text.toUpperCase().split(/\s{2,}|\n/).map(normalizePlate).filter(Boolean);
  const joined = normalizePlate(data.text);
  const plate = joined.length <= 10 ? joined : candidates.sort((a, b) => b.length - a.length)[0] ?? '';
  if (plate.length < 4 || plate.length > 10) return null;
  // Confidence of the words that held plate characters (ignores stray border marks like "|").
  const words = (data.words ?? []).filter((w) => normalizePlate(w.text).length > 0);
  const confidence = words.length ? words.reduce((sum, w) => sum + w.confidence, 0) / words.length : data.confidence;
  return { plate, confidence: Math.round(confidence) };
}
