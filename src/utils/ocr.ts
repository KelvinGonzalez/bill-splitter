import { createWorker, PSM, Worker } from 'tesseract.js';
import { NormalizedBox } from '../types';

export interface DetectedPrice {
  id: string;
  amount: number;
  rawText: string;
  confidence: number;
  box: NormalizedBox;
  label?: string;
}

export interface OcrResult {
  amount: number | null;
  rawText: string;
  label?: string;
}

let fullPageWorkerPromise: Promise<Worker> | null = null;
let cropWorkerPromise: Promise<Worker> | null = null;
let ocrQueue: Promise<unknown> = Promise.resolve();

async function getFullPageWorker(): Promise<Worker> {
  if (!fullPageWorkerPromise) {
    fullPageWorkerPromise = createWorker('eng');
  }
  return fullPageWorkerPromise;
}

async function getCropWorker(): Promise<Worker> {
  if (!cropWorkerPromise) {
    cropWorkerPromise = (async () => {
      const worker = await createWorker('eng');
      await worker.setParameters({
        // Include S/s so a faint '$' (missing its vertical bar) is read as 'S' (stripped cleanly)
        // instead of being forced into '5' by a digits-only whitelist.
        tessedit_char_whitelist: '0123456789.,$Ss-',
        tessedit_pageseg_mode: PSM.SINGLE_LINE,
      });
      return worker;
    })();
  }
  return cropWorkerPromise;
}

/**
 * Pre-warms the Tesseract worker in the background.
 */
export function warmupOcrWorker(): void {
  void getFullPageWorker().catch(() => {
    fullPageWorkerPromise = null;
  });
}

/**
 * Extracts a numeric currency amount from raw OCR text.
 */
/**
 * Extracts a numeric currency amount from raw OCR text.
 * If `expectDollarPrefix` is true (most prices on this receipt have a '$' sign),
 * a leading '5' without '$' on a 2+ digit dollar amount (e.g. "57.95" when "$7.95"
 * had its '$' misread as '5') is automatically corrected.
 */
export function parseAmountFromText(
  raw: string,
  expectDollarPrefix = false
): number | null {
  if (!raw || raw.includes('%')) return null;

  const trimmed = raw.trim();
  const hasCurrencySymbol = /[\$Ss]/.test(trimmed);

  // Handle split decimals like "$65 80" -> "65.80"
  const splitDecimal = trimmed.match(/-?[\$Ss]?(\d{1,5})\s+(\d{2})\b/);
  if (splitDecimal) {
    let dollars = splitDecimal[1];
    if (expectDollarPrefix && !hasCurrencySymbol && dollars.length >= 2 && dollars.startsWith('5')) {
      dollars = dollars.slice(1);
    }
    const num = parseFloat(`${dollars}.${splitDecimal[2]}`);
    if (!Number.isNaN(num)) return Math.round(num * 100) / 100;
  }

  const cleaned = trimmed.replace(/\s+/g, '').replace(/[()\$Ss]/g, '');
  if (!cleaned) return null;

  // Prefer explicit decimal amounts like 14.50 or 14,50
  const decimalMatch = cleaned.match(/(-?)(\d+)([.,])(\d{2})/);
  if (decimalMatch) {
    const sign = decimalMatch[1];
    let dollars = decimalMatch[2];
    const cents = decimalMatch[4];
    if (expectDollarPrefix && !hasCurrencySymbol && dollars.length >= 2 && dollars.startsWith('5')) {
      dollars = dollars.slice(1);
    }
    const num = parseFloat(`${sign}${dollars}.${cents}`);
    if (!Number.isNaN(num)) return Math.round(num * 100) / 100;
  }

  // Next, any decimal with 1 digit (e.g. 14.5)
  const shortDecimal = cleaned.match(/-?\d+[.,]\d{1}/);
  if (shortDecimal) {
    const normalized = shortDecimal[0].replace(',', '.');
    const num = parseFloat(normalized);
    if (!Number.isNaN(num)) return Math.round(num * 100) / 100;
  }

  // Fallback: plain integer
  const intMatch = cleaned.match(/-?\d+/);
  if (intMatch) {
    const num = parseFloat(intMatch[0]);
    if (!Number.isNaN(num)) return num;
  }

  return null;
}

/**
 * Checks whether a word from full-page OCR looks like a currency price
 * (e.g. $17.95, 5.50, ($2.75, or S5.50 when blurry '$' is read as 'S').
 */
function parseStrictPriceWord(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('%') || trimmed.includes(':') || trimmed.includes('/')) {
    return null;
  }
  const cleaned = trimmed.replace(/[()]/g, '');
  const match = cleaned.match(/^-?[\$Ss]?(\d{1,5}[.,]\d{2})$/);
  if (!match) return null;
  const num = parseFloat(match[1].replace(',', '.'));
  if (Number.isNaN(num)) return null;
  const signed = cleaned.startsWith('-') ? -num : num;
  return Math.round(signed * 100) / 100;
}

/**
 * Flattens uneven lighting, glare, and shadows across a receipt photo using
 * fast local background division (downscale -> upscale background estimate -> divide).
 * Faint gray thermal ink under bright glare becomes crisp dark text on white paper.
 */
function flattenReceiptLighting(
  source: HTMLImageElement | HTMLCanvasElement,
  sx = 0,
  sy = 0,
  sw?: number,
  sh?: number,
  targetW?: number,
  targetH?: number
): HTMLCanvasElement {
  const srcW = sw ?? (source instanceof HTMLImageElement ? source.naturalWidth : source.width);
  const srcH = sh ?? (source instanceof HTMLImageElement ? source.naturalHeight : source.height);
  const outW = targetW ?? srcW;
  const outH = targetH ?? srcH;

  // 1. Draw full/cropped image to working canvas
  const workCanvas = document.createElement('canvas');
  workCanvas.width = outW;
  workCanvas.height = outH;
  const wCtx = workCanvas.getContext('2d', { willReadFrequently: true })!;
  wCtx.imageSmoothingEnabled = true;
  wCtx.imageSmoothingQuality = 'high';
  wCtx.drawImage(source, sx, sy, srcW, srcH, 0, 0, outW, outH);

  // 2. Estimate smooth local background illumination by downscaling ~28x then upscaling
  const smallW = Math.max(12, Math.round(outW / 28));
  const smallH = Math.max(12, Math.round(outH / 28));
  const smallCanvas = document.createElement('canvas');
  smallCanvas.width = smallW;
  smallCanvas.height = smallH;
  const sCtx = smallCanvas.getContext('2d')!;
  sCtx.drawImage(workCanvas, 0, 0, smallW, smallH);

  const bgCanvas = document.createElement('canvas');
  bgCanvas.width = outW;
  bgCanvas.height = outH;
  const bCtx = bgCanvas.getContext('2d', { willReadFrequently: true })!;
  bCtx.imageSmoothingEnabled = true;
  bCtx.imageSmoothingQuality = 'high';
  bCtx.drawImage(smallCanvas, 0, 0, outW, outH);

  // 3. Divide foreground luminance by local background luminance + apply crisp S-curve
  const fgData = wCtx.getImageData(0, 0, outW, outH);
  const bgData = bCtx.getImageData(0, 0, outW, outH).data;
  const px = fgData.data;

  for (let i = 0; i < px.length; i += 4) {
    const fgLum = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
    const bgLum = Math.max(30, 0.299 * bgData[i] + 0.587 * bgData[i + 1] + 0.114 * bgData[i + 2]);

    // Ratio ~1.0 for paper, <0.85 for dark ink, ~0.88-0.95 for faint glare ink
    let ratio = fgLum / bgLum;

    // Stretch [0.58 .. 0.96] -> [0 .. 255] so faint thermal ink pops cleanly while paper stays pure white
    let val = ((ratio - 0.58) / (0.96 - 0.58)) * 255;
    if (val < 0) val = 0;
    else if (val > 255) val = 255;

    const byte = val | 0;
    px[i] = byte;
    px[i + 1] = byte;
    px[i + 2] = byte;
    px[i + 3] = 255;
  }

  wCtx.putImageData(fgData, 0, 0);
  return workCanvas;
}

/**
 * Runs a single full-receipt OCR pass on a lighting-flattened copy of the receipt
 * to detect all prices and their exact bounding boxes.
 */
export function scanReceiptPrices(image: HTMLImageElement): Promise<DetectedPrice[]> {
  const task = ocrQueue.then(async (): Promise<DetectedPrice[]> => {
    const natW = image.naturalWidth;
    const natH = image.naturalHeight;
    if (natW === 0 || natH === 0) return [];

    // Cap scan resolution at 2200px so it stays fast (~2-3s) while keeping tiny fonts crisp
    const maxScanDim = 2200;
    const scale = Math.min(1, maxScanDim / Math.max(natW, natH));
    const scanW = Math.round(natW * scale);
    const scanH = Math.round(natH * scale);

    const flattened = flattenReceiptLighting(image, 0, 0, natW, natH, scanW, scanH);

    const worker = await getFullPageWorker();
    const { data } = await worker.recognize(flattened);

    const detected: DetectedPrice[] = [];

    for (const line of data.lines ?? []) {
      const lineWords = line.words ?? [];
      for (let i = 0; i < lineWords.length; i++) {
        const w = lineWords[i];
        let amount = parseStrictPriceWord(w.text);
        let rawText = w.text.trim();
        let conf = w.confidence;
        let x0 = w.bbox.x0;
        let y0 = w.bbox.y0;
        let x1 = w.bbox.x1;
        let y1 = w.bbox.y1;

        // Catch split decimals on the same line (e.g. "$65" followed closely by "80" -> $65.80)
        if (amount === null && i + 1 < lineWords.length) {
          const next = lineWords[i + 1];
          const w1Clean = w.text.trim().replace(/[()]/g, '');
          const w2Clean = next.text.trim().replace(/[()]/g, '');
          const gap = next.bbox.x0 - w.bbox.x1;
          const h = Math.max(8, w.bbox.y1 - w.bbox.y0);
          if (
            /^-?[\$Ss]?\d{1,4}[.,]?$/.test(w1Clean) &&
            /^\d{2}$/.test(w2Clean) &&
            gap >= -h * 0.2 &&
            gap <= h * 1.4
          ) {
            const digits = w1Clean.replace(/[\$Ss.,]/g, '');
            const merged = parseFloat(`${digits}.${w2Clean}`);
            if (!Number.isNaN(merged)) {
              amount = Math.round(merged * 100) / 100;
              rawText = `${w.text.trim()}.${w2Clean}`;
              conf = Math.min(w.confidence, next.confidence);
              x1 = next.bbox.x1;
              y0 = Math.min(y0, next.bbox.y0);
              y1 = Math.max(y1, next.bbox.y1);
              i++; // Consume next word
            }
          }
        }

        if (amount === null || conf < 25) continue;

        const labelParts = lineWords
          .slice(0, i)
          .map((lw) => lw.text.trim())
          .filter((t) => t && !/^[\$Ss]?\d+[.,]\d{2}$/.test(t));
        const label = labelParts.join(' ').replace(/^[^a-zA-Z0-9]+/, '').trim();

        const box: NormalizedBox = {
          x: Math.max(0, x0 / scanW),
          y: Math.max(0, y0 / scanH),
          width: Math.max(0.01, (x1 - x0) / scanW),
          height: Math.max(0.008, (y1 - y0) / scanH),
        };

        detected.push({
          id: `det_${detected.length}_${x0}_${y0}`,
          amount,
          rawText,
          confidence: conf,
          box,
          label: label || undefined,
        });
      }
    }

    // Receipt-wide '$' -> '5' correction:
    // If most prices on this receipt have a '$' prefix (e.g. "$8.50", "$2.50"),
    // then a price missing '$' that starts with '5' (e.g. "57.95" for "$7.95")
    // almost certainly had its '$' misread as '5'.
    const dollarCount = detected.filter((d) => /[\$Ss]/.test(d.rawText)).length;
    const isDollarPrefixedReceipt =
      detected.length >= 3 && dollarCount / detected.length >= 0.4;

    if (isDollarPrefixedReceipt) {
      for (const d of detected) {
        if (!/[\$Ss]/.test(d.rawText)) {
          const m = d.rawText.replace(/[()]/g, '').match(/^5(\d+[.,]\d{2})$/);
          if (m) {
            const fixed = parseFloat(m[1].replace(',', '.'));
            if (!Number.isNaN(fixed)) {
              d.amount = Math.round(fixed * 100) / 100;
              d.rawText = `$${m[1]} (fixed from ${d.rawText})`;
            }
          }
        }
      }
    }

    return detected;
  });

  ocrQueue = task.catch(() => undefined);
  return task;
}

/**
 * Finds the best pre-detected price genuinely overlapping the user's highlighter stroke box.
 * Requires the stroke's vertical center to be on the same line so highlighting an undetected
 * row never hijacks an adjacent detected row above or below it.
 */
export function matchBoxToDetectedPrice(
  strokeBox: NormalizedBox,
  detectedPrices: DetectedPrice[]
): DetectedPrice | null {
  if (detectedPrices.length === 0) return null;

  const padX = 0.006;
  const sx1 = strokeBox.x - padX;
  const sy1 = strokeBox.y;
  const sx2 = strokeBox.x + strokeBox.width + padX;
  const sy2 = strokeBox.y + strokeBox.height;

  let best: DetectedPrice | null = null;
  let bestScore = -Infinity;

  const strokeCenterX = strokeBox.x + strokeBox.width / 2;
  const strokeCenterY = strokeBox.y + strokeBox.height / 2;
  const strokeArea = Math.max(1e-6, strokeBox.width * strokeBox.height);

  for (const p of detectedPrices) {
    const px1 = p.box.x;
    const py1 = p.box.y;
    const px2 = p.box.x + p.box.width;
    const py2 = p.box.y + p.box.height;

    const ix1 = Math.max(sx1, px1);
    const iy1 = Math.max(sy1, py1);
    const ix2 = Math.min(sx2, px2);
    const iy2 = Math.min(sy2, py2);

    if (ix2 <= ix1 || iy2 <= iy1) continue;

    const priceCenterX = p.box.x + p.box.width / 2;
    const priceCenterY = p.box.y + p.box.height / 2;

    // Must be on the same vertical row (prevents grazing the row above/below)
    const verticalOffset = Math.abs(strokeCenterY - priceCenterY);
    const maxAllowedVerticalOffset = Math.max(p.box.height * 0.7, 0.008);
    if (verticalOffset > maxAllowedVerticalOffset) continue;

    // Must overlap meaningfully (at least 25% of either the price box or the stroke box)
    const interArea = (ix2 - ix1) * (iy2 - iy1);
    const priceArea = Math.max(1e-6, p.box.width * p.box.height);
    const overlapPrice = interArea / priceArea;
    const overlapStroke = interArea / strokeArea;
    if (Math.max(overlapPrice, overlapStroke) < 0.25) continue;

    const dist = Math.hypot(
      (strokeCenterX - priceCenterX) * 0.5,
      verticalOffset * 2.5
    );

    const score = overlapPrice - dist;
    if (score > bestScore) {
      bestScore = score;
      best = p;
    }
  }

  return best;
}

/**
 * Crops the highlighted region, upscales, and applies percentile contrast normalization
 * (safe for tiny crops with blur or sharp shadows — never averages digits into the background).
 */
function preprocessCrop(
  image: HTMLImageElement,
  box: NormalizedBox
): HTMLCanvasElement {
  const natW = image.naturalWidth;
  const natH = image.naturalHeight;

  const padX = Math.max(0.015, box.width * 0.16);
  const padY = Math.max(0.006, box.height * 0.25);

  const sx = Math.max(0, Math.floor((box.x - padX) * natW));
  const sy = Math.max(0, Math.floor((box.y - padY) * natH));
  const ex = Math.min(natW, Math.ceil((box.x + box.width + padX) * natW));
  const ey = Math.min(natH, Math.ceil((box.y + box.height + padY) * natH));

  const sw = Math.max(8, ex - sx);
  const sh = Math.max(8, ey - sy);

  const targetHeight = Math.min(180, Math.max(84, sh * 2.5));
  const scale = targetHeight / sh;
  const dw = Math.max(16, Math.round(sw * scale));
  const dh = Math.max(16, Math.round(sh * scale));

  const border = 24;
  const canvas = document.createElement('canvas');
  canvas.width = dw + border * 2;
  canvas.height = dh + border * 2;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, sx, sy, sw, sh, border, border, dw, dh);

  const imgData = ctx.getImageData(border, border, dw, dh);
  const data = imgData.data;
  const hist = new Int32Array(256);
  const grays = new Uint8Array(dw * dh);

  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const lum = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    grays[p] = lum;
    hist[lum]++;
  }

  const total = grays.length;
  let acc = 0;
  let low = 0;
  let high = 255;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= total * 0.03 && low === 0) low = v;
    if (acc >= total * 0.85) {
      high = v;
      break;
    }
  }

  const range = Math.max(20, high - low);
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const val = Math.max(0, Math.min(255, Math.round(((grays[p] - low) / range) * 255)));
    data[i] = val;
    data[i + 1] = val;
    data[i + 2] = val;
    data[i + 3] = 255;
  }

  ctx.putImageData(imgData, border, border);
  return canvas;
}

/**
 * Fallback OCR on a single cropped highlight box when no pre-detected price matched.
 */
export function recognizeHighlightedAmount(
  image: HTMLImageElement,
  box: NormalizedBox,
  expectDollarPrefix = false
): Promise<OcrResult> {
  const task = ocrQueue.then(async (): Promise<OcrResult> => {
    const croppedCanvas = preprocessCrop(image, box);
    const worker = await getCropWorker();
    const { data } = await worker.recognize(croppedCanvas);
    const rawText = (data.text || '').trim();
    const amount = parseAmountFromText(rawText, expectDollarPrefix);
    return { amount, rawText };
  });

  ocrQueue = task.catch(() => undefined);
  return task;
}
