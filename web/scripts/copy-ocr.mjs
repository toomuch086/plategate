// Copies the plate reader (Tesseract OCR) files into public/ocr so the app
// serves them itself. Phones then don't need internet access to read plates.
import { cpSync, mkdirSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const out = new URL('../public/ocr/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });

const tjs = path.dirname(require.resolve('tesseract.js/package.json'));
cpSync(path.join(tjs, 'dist/worker.min.js'), path.join(out, 'worker.min.js'));

const core = path.dirname(require.resolve('tesseract.js-core/package.json', { paths: [tjs] }));
for (const f of readdirSync(core)) if (/^tesseract-core.*\.(js|wasm)$/.test(f)) cpSync(path.join(core, f), path.join(out, f));

const eng = path.dirname(require.resolve('@tesseract.js-data/eng/package.json'));
cpSync(path.join(eng, '4.0.0_best_int/eng.traineddata.gz'), path.join(out, 'eng.traineddata.gz'));
console.log(`Plate reader files copied to ${out}`);
