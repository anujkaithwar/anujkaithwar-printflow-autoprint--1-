import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDFDocument } from 'pdf-lib';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface CropRectNormalized {
  x: number; // 0..1
  y: number; // 0..1
  w: number; // 0..1
  h: number; // 0..1
}

export type ImageFilterPreset = 'none' | 'bw_scan' | 'vivid' | 'grayscale' | 'warm';

export interface ImageTransformOptions {
  crop: CropRectNormalized;
  rotateDeg: number; // 0 | 90 | 180 | 270
  flipH?: boolean;
  flipV?: boolean;
  brightness?: number; // 100 default (60..160)
  contrast?: number; // 100 default (60..180)
  saturation?: number; // 100 default (0..200)
  filterPreset?: ImageFilterPreset;
  bwEnhance?: boolean;
}

export interface PdfInspectionResult {
  needsPassword: boolean;
  incorrectPassword: boolean;
  pageCount: number;
}

export async function inspectPdfProtection(
  fileOrBytes: File | Uint8Array,
  password?: string
): Promise<PdfInspectionResult> {
  const raw =
    fileOrBytes instanceof Uint8Array
      ? fileOrBytes
      : new Uint8Array(await fileOrBytes.arrayBuffer());
  // Copy buffer because pdf.js transfers/detaches the underlying ArrayBuffer to the worker
  const copy = raw.slice();

  const loadingTask = pdfjsLib.getDocument({
    data: copy,
    password: password || undefined,
  });

  try {
    const doc = await loadingTask.promise;
    const pageCount = doc.numPages;
    await doc.cleanup();
    await loadingTask.destroy();
    return { needsPassword: false, incorrectPassword: false, pageCount };
  } catch (err: unknown) {
    void loadingTask.destroy().catch(() => {});
    const e = err as { name?: string; code?: number; message?: string };
    if (e?.name === 'PasswordException') {
      // code 1 = NEED_PASSWORD, code 2 = INCORRECT_PASSWORD
      const isWrong = e?.code === 2 || Boolean(password);
      return { needsPassword: true, incorrectPassword: isWrong, pageCount: 0 };
    }
    throw err;
  }
}

export async function unlockPdfToFile(
  file: File,
  password: string,
  onProgress?: (current: number, total: number) => void
): Promise<File> {
  const raw = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjsLib.getDocument({
    data: raw.slice(),
    password,
  });

  const pdfDoc = await loadingTask.promise;
  const totalPages = pdfDoc.numPages;
  const outPdf = await PDFDocument.create();

  try {
    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      onProgress?.(pageNum, totalPages);
      const page = await pdfDoc.getPage(pageNum);
      const baseVp = page.getViewport({ scale: 1.0 });
      // Keep ~200 DPI crispness without blowing mobile browser memory on huge sheets
      const targetScale = Math.min(2.4, Math.max(1.5, 1600 / Math.max(baseVp.width, baseVp.height)));
      const viewport = page.getViewport({ scale: targetScale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Canvas 2D context unavailable');
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({
        canvasContext: ctx,
        canvas,
        viewport,
      }).promise;

      const jpegUrl = canvas.toDataURL('image/jpeg', 0.92);
      const jpegRes = await fetch(jpegUrl);
      const jpegBytes = new Uint8Array(await jpegRes.arrayBuffer());
      const embeddedImg = await outPdf.embedJpg(jpegBytes);

      const outPage = outPdf.addPage([baseVp.width, baseVp.height]);
      outPage.drawImage(embeddedImg, {
        x: 0,
        y: 0,
        width: baseVp.width,
        height: baseVp.height,
      });

      page.cleanup();
      canvas.width = 0;
      canvas.height = 0;
    }
  } finally {
    await pdfDoc.cleanup();
    await loadingTask.destroy();
  }

  const outBytes = await outPdf.save();
  const baseName = file.name.replace(/\.pdf$/i, '') || 'document';
  return new File([new Uint8Array(outBytes)], `${baseName}-unlocked.pdf`, {
    type: 'application/pdf',
  });
}

export async function renderPdfPagesAsImages(
  file: File,
  password?: string,
  maxPages = 6
): Promise<string[]> {
  const raw = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjsLib.getDocument({
    data: raw.slice(),
    password: password || undefined,
  });
  const pdfDoc = await loadingTask.promise;
  const count = Math.min(pdfDoc.numPages, maxPages);
  const urls: string[] = [];

  try {
    for (let i = 1; i <= count; i++) {
      const page = await pdfDoc.getPage(i);
      const baseVp = page.getViewport({ scale: 1.0 });
      const scale = Math.min(2.5, Math.max(1.6, 1750 / Math.max(baseVp.width, baseVp.height)));
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({
        canvasContext: ctx,
        canvas,
        viewport,
      }).promise;

      urls.push(canvas.toDataURL('image/jpeg', 0.92));
      page.cleanup();
      canvas.width = 0;
      canvas.height = 0;
    }
  } finally {
    await pdfDoc.cleanup();
    await loadingTask.destroy();
  }

  return urls;
}

export async function renderSelectedPdfPagePreviews(
  fileOrBytes: File | Uint8Array | ArrayBuffer,
  pageRange = 'all',
  maxRender = 24
): Promise<{
  totalPages: number;
  selectedPages: number[];
  renderedPages: Array<{ pageNumber: number; dataUrl: string }>;
}> {
  const raw =
    fileOrBytes instanceof Uint8Array
      ? fileOrBytes
      : fileOrBytes instanceof ArrayBuffer
      ? new Uint8Array(fileOrBytes)
      : new Uint8Array(await fileOrBytes.arrayBuffer());
  const loadingTask = pdfjsLib.getDocument({ data: raw.slice() });
  const pdfDoc = await loadingTask.promise;
  const totalPages = pdfDoc.numPages;
  const selectedPages = parsePageRangeNumbers(pageRange, totalPages);
  const toRender = selectedPages.slice(0, maxRender);
  const renderedPages: Array<{ pageNumber: number; dataUrl: string }> = [];

  try {
    for (const pNum of toRender) {
      const page = await pdfDoc.getPage(pNum);
      const baseVp = page.getViewport({ scale: 1.0 });
      const scale = Math.min(2.0, Math.max(1.1, 1100 / Math.max(baseVp.width, baseVp.height)));
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({
        canvasContext: ctx,
        canvas,
        viewport,
      }).promise;

      renderedPages.push({
        pageNumber: pNum,
        dataUrl: canvas.toDataURL('image/jpeg', 0.88),
      });
      page.cleanup();
      canvas.width = 0;
      canvas.height = 0;
    }
  } finally {
    await pdfDoc.cleanup();
    await loadingTask.destroy();
  }

  return { totalPages, selectedPages, renderedPages };
}

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not load image'));
    img.src = src;
  });
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read file'));
    reader.readAsDataURL(file);
  });
}

export async function renderTransformedImageDataUrl(
  srcDataUrl: string,
  opts: ImageTransformOptions
): Promise<string> {
  const img = await loadImageElement(srcDataUrl);
  const rot = ((opts.rotateDeg % 360) + 360) % 360;

  // Step 1: rotate + flip full image onto intermediate canvas so normalized crop coordinates match visual orientation
  const rotCanvas = document.createElement('canvas');
  if (rot === 90 || rot === 270) {
    rotCanvas.width = img.naturalHeight;
    rotCanvas.height = img.naturalWidth;
  } else {
    rotCanvas.width = img.naturalWidth;
    rotCanvas.height = img.naturalHeight;
  }
  const rCtx = rotCanvas.getContext('2d');
  if (!rCtx) throw new Error('Canvas unavailable');

  rCtx.save();
  rCtx.translate(rotCanvas.width / 2, rotCanvas.height / 2);
  rCtx.rotate((rot * Math.PI) / 180);
  if (opts.flipH || opts.flipV) {
    rCtx.scale(opts.flipH ? -1 : 1, opts.flipV ? -1 : 1);
  }
  const brightness = opts.brightness ?? 100;
  const contrast = opts.contrast ?? 100;
  const saturation = opts.saturation ?? 100;
  const preset = opts.filterPreset || (opts.bwEnhance ? 'bw_scan' : 'none');
  const grayscale = preset === 'bw_scan' || preset === 'grayscale' || opts.bwEnhance ? 100 : 0;
  const sepia = preset === 'warm' ? 35 : 0;
  const effSaturate = preset === 'vivid' ? Math.max(saturation, 135) : saturation;
  rCtx.filter = `brightness(${brightness}%) contrast(${contrast}%) saturate(${effSaturate}%) grayscale(${grayscale}%) sepia(${sepia}%)`;
  rCtx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
  rCtx.restore();

  // Step 2: apply normalized crop
  const sx = Math.max(0, Math.min(rotCanvas.width - 1, Math.round(opts.crop.x * rotCanvas.width)));
  const sy = Math.max(0, Math.min(rotCanvas.height - 1, Math.round(opts.crop.y * rotCanvas.height)));
  const sw = Math.max(10, Math.min(rotCanvas.width - sx, Math.round(opts.crop.w * rotCanvas.width)));
  const sh = Math.max(10, Math.min(rotCanvas.height - sy, Math.round(opts.crop.h * rotCanvas.height)));

  const outCanvas = document.createElement('canvas');
  // Cap maximum output dimension cleanly to 2400px for crisp 300dpi print without excessive size
  const maxDim = 2400;
  const scale = Math.min(1, maxDim / Math.max(sw, sh));
  outCanvas.width = Math.max(1, Math.round(sw * scale));
  outCanvas.height = Math.max(1, Math.round(sh * scale));

  const oCtx = outCanvas.getContext('2d');
  if (!oCtx) throw new Error('Canvas unavailable');
  oCtx.fillStyle = '#ffffff';
  oCtx.fillRect(0, 0, outCanvas.width, outCanvas.height);
  oCtx.drawImage(rotCanvas, sx, sy, sw, sh, 0, 0, outCanvas.width, outCanvas.height);

  return outCanvas.toDataURL('image/jpeg', 0.94);
}

export async function buildMultiPagePdfFromCanvases(
  canvases: HTMLCanvasElement[],
  pageWidthPt: number,
  pageHeightPt: number,
  filename: string
): Promise<File> {
  const pdf = await PDFDocument.create();
  for (const canvas of canvases) {
    const jpegUrl = canvas.toDataURL('image/jpeg', 0.93);
    const res = await fetch(jpegUrl);
    const bytes = new Uint8Array(await res.arrayBuffer());
    const img = await pdf.embedJpg(bytes);
    const page = pdf.addPage([pageWidthPt, pageHeightPt]);
    page.drawImage(img, {
      x: 0,
      y: 0,
      width: pageWidthPt,
      height: pageHeightPt,
    });
  }
  const saved = await pdf.save();
  return new File([new Uint8Array(saved)], filename, { type: 'application/pdf' });
}

function drawImageContainOrCover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  mode: 'contain' | 'cover'
) {
  const imgRatio = img.naturalWidth / Math.max(1, img.naturalHeight);
  const boxRatio = dw / Math.max(1, dh);
  if (mode === 'contain') {
    let drawW = dw;
    let drawH = dh;
    if (imgRatio > boxRatio) {
      drawH = dw / imgRatio;
    } else {
      drawW = dh * imgRatio;
    }
    const ox = dx + (dw - drawW) / 2;
    const oy = dy + (dh - drawH) / 2;
    ctx.drawImage(img, ox, oy, drawW, drawH);
  } else {
    let sx = 0;
    let sy = 0;
    let sw = img.naturalWidth;
    let sh = img.naturalHeight;
    if (imgRatio > boxRatio) {
      sw = img.naturalHeight * boxRatio;
      sx = (img.naturalWidth - sw) / 2;
    } else {
      sh = img.naturalWidth / boxRatio;
      sy = (img.naturalHeight - sh) / 2;
    }
    ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
  }
}

export interface PassportSheetConfig {
  photoDataUrl: string;
  paper: 'A4' | 'Photo_4x6';
  sizePreset: '35x45' | '25x30' | '51x51';
  copies: number;
  showBorder: boolean;
  gapMm: number;
}

export async function renderPassportSheetCanvases(
  cfg: PassportSheetConfig,
  dpi = 200
): Promise<{ canvases: HTMLCanvasElement[]; pagePt: [number, number] }> {
  const mmToPx = (mm: number) => Math.round((mm / 25.4) * dpi);
  const paperMm = cfg.paper === 'Photo_4x6' ? { w: 152.4, h: 101.6 } : { w: 210, h: 297 };
  const pagePt: [number, number] =
    cfg.paper === 'Photo_4x6' ? [432, 288] : [595.28, 841.89];

  const photoMm =
    cfg.sizePreset === '25x30'
      ? { w: 25, h: 30 }
      : cfg.sizePreset === '51x51'
      ? { w: 50.8, h: 50.8 }
      : { w: 35, h: 45 };

  const marginMm = cfg.paper === 'Photo_4x6' ? 4 : 8;
  const usableW = paperMm.w - marginMm * 2;
  const usableH = paperMm.h - marginMm * 2;
  const cols = Math.max(1, Math.floor((usableW + cfg.gapMm) / (photoMm.w + cfg.gapMm)));
  const rows = Math.max(1, Math.floor((usableH + cfg.gapMm) / (photoMm.h + cfg.gapMm)));
  const perPage = cols * rows;
  const totalCopies = Math.max(1, Math.min(60, cfg.copies));
  const totalPages = Math.max(1, Math.ceil(totalCopies / perPage));

  const img = await loadImageElement(cfg.photoDataUrl);
  const pageWpx = mmToPx(paperMm.w);
  const pageHpx = mmToPx(paperMm.h);
  const cellWpx = mmToPx(photoMm.w);
  const cellHpx = mmToPx(photoMm.h);
  const gapPx = mmToPx(cfg.gapMm);
  const gridTotalW = cols * cellWpx + (cols - 1) * gapPx;
  const startX = Math.round((pageWpx - gridTotalW) / 2);
  const startY = mmToPx(marginMm);

  const canvases: HTMLCanvasElement[] = [];
  let drawn = 0;

  for (let p = 0; p < totalPages; p++) {
    const canvas = document.createElement('canvas');
    canvas.width = pageWpx;
    canvas.height = pageHpx;
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, pageWpx, pageHpx);

    for (let r = 0; r < rows && drawn < totalCopies; r++) {
      for (let c = 0; c < cols && drawn < totalCopies; c++) {
        const x = startX + c * (cellWpx + gapPx);
        const y = startY + r * (cellHpx + gapPx);
        drawImageContainOrCover(ctx, img, x, y, cellWpx, cellHpx, 'cover');
        if (cfg.showBorder) {
          ctx.strokeStyle = '#64748b';
          ctx.lineWidth = Math.max(1, Math.round(dpi / 150));
          ctx.strokeRect(x, y, cellWpx, cellHpx);
        }
        drawn++;
      }
    }
    canvases.push(canvas);
  }

  return { canvases, pagePt };
}

export type MultiPhotoPaper = 'A4' | 'A3' | 'Photo_4x6';

export interface PhotoSheetItem {
  id: string;
  name: string;
  dataUrl: string;
  quantity: number;
  widthMm: number;
  heightMm: number;
  fitMode: 'cover' | 'contain';
  label?: string;
}

export interface MultiPhotoSheetConfig {
  items: PhotoSheetItem[];
  paper: MultiPhotoPaper;
  showBorder: boolean;
  gapMm: number;
  fitSinglePage?: boolean;
}

export interface MultiPhotoPlacement {
  itemId: string;
  pageIndex: number;
  xMm: number;
  yMm: number;
  wMm: number;
  hMm: number;
  fitMode: 'cover' | 'contain';
  dataUrl: string;
  name: string;
}

export interface MultiPhotoLayoutResult {
  paperMm: { w: number; h: number };
  pagePt: [number, number];
  placements: MultiPhotoPlacement[];
  totalPages: number;
  totalPhotos: number;
  scaleApplied: number;
}

export function packMultiPhotoLayout(cfg: MultiPhotoSheetConfig): MultiPhotoLayoutResult {
  const paperMm =
    cfg.paper === 'Photo_4x6'
      ? { w: 152.4, h: 101.6 }
      : cfg.paper === 'A3'
      ? { w: 297, h: 420 }
      : { w: 210, h: 297 };
  const pagePt: [number, number] =
    cfg.paper === 'Photo_4x6'
      ? [432, 288]
      : cfg.paper === 'A3'
      ? [841.89, 1190.55]
      : [595.28, 841.89];

  const marginMm = cfg.paper === 'Photo_4x6' ? 4 : cfg.paper === 'A3' ? 10 : 8;
  const baseGapMm = Math.max(0, Math.min(20, Number(cfg.gapMm ?? 3)));
  const usableW = Math.max(10, paperMm.w - marginMm * 2);
  const usableH = Math.max(10, paperMm.h - marginMm * 2);

  interface ExpandedSlot {
    itemId: string;
    name: string;
    dataUrl: string;
    wMm: number;
    hMm: number;
    fitMode: 'cover' | 'contain';
  }

  const runShelfPack = (scaleFactor: number) => {
    const gapMm = scaleFactor < 1 && baseGapMm > 0 ? Math.max(0.8, baseGapMm * scaleFactor) : baseGapMm;
    const minDim = scaleFactor < 1 ? 6 : 10;
    const expanded: ExpandedSlot[] = [];

    for (const item of cfg.items) {
      if (!item.dataUrl) continue;
      const qty = Math.max(0, Math.min(200, Math.floor(Number(item.quantity) || 0)));
      if (qty <= 0) continue;
      const rawW = Number(item.widthMm) || 35;
      const rawH = Number(item.heightMm) || 45;
      const wMm = Math.max(minDim, Math.min(usableW, rawW * scaleFactor));
      const hMm = Math.max(minDim, Math.min(usableH, rawH * scaleFactor));
      for (let k = 0; k < qty; k++) {
        expanded.push({
          itemId: item.id,
          name: item.name,
          dataUrl: item.dataUrl,
          wMm,
          hMm,
          fitMode: item.fitMode === 'contain' ? 'contain' : 'cover',
        });
      }
    }

    // Group identical heights cleanly via stable sort descending by rounded height
    const sorted = [...expanded].sort((a, b) => Math.round(b.hMm * 10) - Math.round(a.hMm * 10));

    const placements: MultiPhotoPlacement[] = [];
    let pageIndex = 0;
    let curX = marginMm;
    let curY = marginMm;
    let rowMaxH = 0;

    for (const slot of sorted) {
      if (curX > marginMm + 0.01 && curX + slot.wMm > paperMm.w - marginMm + 0.01) {
        curX = marginMm;
        curY += rowMaxH + gapMm;
        rowMaxH = 0;
      }
      if (curY > marginMm + 0.01 && curY + slot.hMm > paperMm.h - marginMm + 0.01) {
        pageIndex += 1;
        curX = marginMm;
        curY = marginMm;
        rowMaxH = 0;
      }
      placements.push({
        itemId: slot.itemId,
        pageIndex,
        xMm: Math.round(curX * 100) / 100,
        yMm: Math.round(curY * 100) / 100,
        wMm: slot.wMm,
        hMm: slot.hMm,
        fitMode: slot.fitMode,
        dataUrl: slot.dataUrl,
        name: slot.name,
      });
      curX += slot.wMm + gapMm;
      rowMaxH = Math.max(rowMaxH, slot.hMm);
    }

    return {
      placements,
      totalPages: placements.length > 0 ? pageIndex + 1 : 1,
      totalPhotos: placements.length,
    };
  };

  const fullPack = runShelfPack(1);
  if (!cfg.fitSinglePage || fullPack.totalPages <= 1 || fullPack.totalPhotos === 0) {
    return {
      paperMm,
      pagePt,
      placements: fullPack.placements,
      totalPages: fullPack.totalPages,
      totalPhotos: fullPack.totalPhotos,
      scaleApplied: 1,
    };
  }

  let low = 0.12;
  let high = 1.0;
  let bestPack = runShelfPack(low);
  let bestScale = low;

  for (let i = 0; i < 16; i++) {
    const mid = (low + high) / 2;
    const candidate = runShelfPack(mid);
    if (candidate.totalPages <= 1) {
      bestPack = candidate;
      bestScale = mid;
      low = mid;
    } else {
      high = mid;
    }
  }

  return {
    paperMm,
    pagePt,
    placements: bestPack.placements,
    totalPages: bestPack.totalPages,
    totalPhotos: bestPack.totalPhotos,
    scaleApplied: Math.round(bestScale * 100) / 100,
  };
}

export async function renderMultiPhotoSheetCanvases(
  cfg: MultiPhotoSheetConfig,
  dpi = 200
): Promise<{
  canvases: HTMLCanvasElement[];
  pagePt: [number, number];
  totalPages: number;
  totalPhotos: number;
  scaleApplied: number;
}> {
  const layout = packMultiPhotoLayout(cfg);
  const mmToPx = (mm: number) => Math.round((mm / 25.4) * dpi);
  const pageWpx = mmToPx(layout.paperMm.w);
  const pageHpx = mmToPx(layout.paperMm.h);

  const uniqueUrls = Array.from(new Set(layout.placements.map((p) => p.dataUrl)));
  const imgEntries = await Promise.all(
    uniqueUrls.map(async (u) => [u, await loadImageElement(u)] as const)
  );
  const imgMap = new Map<string, HTMLImageElement>(imgEntries);

  const canvases: HTMLCanvasElement[] = [];
  for (let p = 0; p < layout.totalPages; p++) {
    const canvas = document.createElement('canvas');
    canvas.width = pageWpx;
    canvas.height = pageHpx;
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, pageWpx, pageHpx);

    const pagePlacements = layout.placements.filter((pl) => pl.pageIndex === p);
    for (const pl of pagePlacements) {
      const img = imgMap.get(pl.dataUrl);
      if (!img) continue;
      const x = mmToPx(pl.xMm);
      const y = mmToPx(pl.yMm);
      const w = Math.max(4, mmToPx(pl.wMm));
      const h = Math.max(4, mmToPx(pl.hMm));
      drawImageContainOrCover(ctx, img, x, y, w, h, pl.fitMode);
      if (cfg.showBorder) {
        ctx.strokeStyle = '#64748b';
        ctx.lineWidth = Math.max(1, Math.round(dpi / 150));
        ctx.strokeRect(x, y, w, h);
      }
    }
    canvases.push(canvas);
  }

  return {
    canvases,
    pagePt: layout.pagePt,
    totalPages: layout.totalPages,
    totalPhotos: layout.totalPhotos,
    scaleApplied: layout.scaleApplied,
  };
}

export interface A4GridConfig {
  imageDataUrls: string[];
  perPage: 1 | 2 | 4 | 6 | 8 | 9 | 12 | 16;
  orientation: 'portrait' | 'landscape';
  fitMode: 'contain' | 'cover';
  showBorder: boolean;
  gapMm: number;
}

export async function renderA4GridCanvases(
  cfg: A4GridConfig,
  dpi = 180
): Promise<{ canvases: HTMLCanvasElement[]; pagePt: [number, number] }> {
  const mmToPx = (mm: number) => Math.round((mm / 25.4) * dpi);
  const isLand = cfg.orientation === 'landscape';
  const paperMm = isLand ? { w: 297, h: 210 } : { w: 210, h: 297 };
  const pagePt: [number, number] = isLand ? [841.89, 595.28] : [595.28, 841.89];

  const gridMap: Record<number, { cols: number; rows: number }> = {
    1: { cols: 1, rows: 1 },
    2: isLand ? { cols: 2, rows: 1 } : { cols: 1, rows: 2 },
    4: { cols: 2, rows: 2 },
    6: isLand ? { cols: 3, rows: 2 } : { cols: 2, rows: 3 },
    8: isLand ? { cols: 4, rows: 2 } : { cols: 2, rows: 4 },
    9: { cols: 3, rows: 3 },
    12: isLand ? { cols: 4, rows: 3 } : { cols: 3, rows: 4 },
    16: { cols: 4, rows: 4 },
  };
  const { cols, rows } = gridMap[cfg.perPage] || { cols: 2, rows: 2 };
  const marginPx = mmToPx(8);
  const gapPx = mmToPx(cfg.gapMm);
  const pageWpx = mmToPx(paperMm.w);
  const pageHpx = mmToPx(paperMm.h);
  const cellW = Math.floor((pageWpx - marginPx * 2 - (cols - 1) * gapPx) / cols);
  const cellH = Math.floor((pageHpx - marginPx * 2 - (rows - 1) * gapPx) / rows);

  const loadedImgs = await Promise.all(cfg.imageDataUrls.map((u) => loadImageElement(u)));
  const totalPages = Math.max(1, Math.ceil(loadedImgs.length / cfg.perPage));
  const canvases: HTMLCanvasElement[] = [];

  for (let p = 0; p < totalPages; p++) {
    const canvas = document.createElement('canvas');
    canvas.width = pageWpx;
    canvas.height = pageHpx;
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, pageWpx, pageHpx);

    const startIdx = p * cfg.perPage;
    for (let slot = 0; slot < cfg.perPage; slot++) {
      const img = loadedImgs[startIdx + slot];
      if (!img) break;
      const r = Math.floor(slot / cols);
      const c = slot % cols;
      const x = marginPx + c * (cellW + gapPx);
      const y = marginPx + r * (cellH + gapPx);
      drawImageContainOrCover(ctx, img, x, y, cellW, cellH, cfg.fitMode);
      if (cfg.showBorder) {
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = Math.max(1, Math.round(dpi / 160));
        ctx.strokeRect(x, y, cellW, cellH);
      }
    }
    canvases.push(canvas);
  }

  return { canvases, pagePt };
}

export interface IdCardSheetConfig {
  frontDataUrl: string | null;
  backDataUrl: string | null;
  layout: 'stacked' | 'side_by_side';
  cardScale: 'standard' | 'large';
  showCutBorder: boolean;
}

export async function renderIdCardA4Canvas(
  cfg: IdCardSheetConfig,
  dpi = 200
): Promise<{ canvas: HTMLCanvasElement; pagePt: [number, number] }> {
  const mmToPx = (mm: number) => Math.round((mm / 25.4) * dpi);
  const pageWpx = mmToPx(210);
  const pageHpx = mmToPx(297);
  const pagePt: [number, number] = [595.28, 841.89];

  // ISO ID-1 (Aadhaar / PAN / Voter Card): 85.6mm x 54mm (or larger clear print 96mm x 60.5mm)
  const cardMm =
    cfg.cardScale === 'large'
      ? cfg.layout === 'side_by_side'
        ? { w: 92, h: 58 }
        : { w: 112, h: 70.6 }
      : { w: 85.6, h: 54 };

  const cardWpx = mmToPx(cardMm.w);
  const cardHpx = mmToPx(cardMm.h);
  const gapPx = mmToPx(12);

  const canvas = document.createElement('canvas');
  canvas.width = pageWpx;
  canvas.height = pageHpx;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, pageWpx, pageHpx);

  const drawSlot = async (
    dataUrl: string | null,
    x: number,
    y: number,
    label: string
  ) => {
    if (dataUrl) {
      const img = await loadImageElement(dataUrl);
      drawImageContainOrCover(ctx, img, x, y, cardWpx, cardHpx, 'contain');
    } else {
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(x, y, cardWpx, cardHpx);
      ctx.fillStyle = '#94a3b8';
      ctx.font = `${Math.round(dpi * 0.14)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText(label, x + cardWpx / 2, y + cardHpx / 2);
    }
    if (cfg.showCutBorder) {
      ctx.save();
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = Math.max(1, Math.round(dpi / 150));
      ctx.setLineDash([Math.round(dpi * 0.04), Math.round(dpi * 0.03)]);
      ctx.strokeRect(x, y, cardWpx, cardHpx);
      ctx.restore();
    }
  };

  if (cfg.layout === 'side_by_side') {
    const totalW = cardWpx * 2 + gapPx;
    const startX = Math.round((pageWpx - totalW) / 2);
    const startY = mmToPx(24);
    await drawSlot(cfg.frontDataUrl, startX, startY, 'FRONT SIDE');
    await drawSlot(cfg.backDataUrl, startX + cardWpx + gapPx, startY, 'BACK SIDE');
  } else {
    const startX = Math.round((pageWpx - cardWpx) / 2);
    const frontY = mmToPx(24);
    const backY = frontY + cardHpx + gapPx;
    await drawSlot(cfg.frontDataUrl, startX, frontY, 'FRONT SIDE');
    await drawSlot(cfg.backDataUrl, startX, backY, 'BACK SIDE');
  }

  return { canvas, pagePt };
}

export function parsePageRangeNumbers(pageRange: string, detectedPages: number): number[] {
  const total = Math.max(0, Math.floor(detectedPages || 0));
  const trimmed = String(pageRange || '').trim().toLowerCase();
  if (!trimmed || trimmed === 'all' || total <= 0) {
    return Array.from({ length: total }, (_, idx) => idx + 1);
  }
  const selected = new Set<number>();
  for (const part of trimmed.split(',')) {
    const seg = part.trim();
    if (!seg) continue;
    if (seg.includes('-')) {
      const [startStr, endStr] = seg.split('-', 2);
      const startRaw = Number.parseInt(startStr.trim(), 10);
      const endRaw = Number.parseInt(endStr.trim(), 10);
      const start = Math.max(1, Number.isFinite(startRaw) ? startRaw : 1);
      const end = Math.min(total, Number.isFinite(endRaw) ? endRaw : total);
      for (let i = start; i <= end; i++) {
        selected.add(i);
      }
    } else {
      const p = Number.parseInt(seg, 10);
      if (Number.isFinite(p) && p >= 1 && p <= total) {
        selected.add(p);
      }
    }
  }
  if (selected.size === 0) {
    return Array.from({ length: total }, (_, idx) => idx + 1);
  }
  return Array.from(selected).sort((a, b) => a - b);
}

export async function slicePdfByPageRange(
  pdfBytes: Uint8Array | ArrayBuffer,
  pageRange: string,
  detectedPages: number,
  outputFilename = 'print-range.pdf'
): Promise<{ file: File; selectedPages: number[]; isSubset: boolean }> {
  const raw = pdfBytes instanceof Uint8Array ? pdfBytes : new Uint8Array(pdfBytes);
  const srcDoc = await PDFDocument.load(raw, { ignoreEncryption: true });
  const actualPages = srcDoc.getPageCount() || detectedPages;
  const selectedPages = parsePageRangeNumbers(pageRange, actualPages);

  if (selectedPages.length === 0 || selectedPages.length >= actualPages) {
    const fullCopy = raw.slice();
    return {
      file: new File([fullCopy], outputFilename, { type: 'application/pdf' }),
      selectedPages,
      isSubset: false,
    };
  }

  const outDoc = await PDFDocument.create();
  const copied = await outDoc.copyPages(
    srcDoc,
    selectedPages.map((p) => p - 1)
  );
  copied.forEach((page) => outDoc.addPage(page));
  const outBytes = await outDoc.save();
  const slicedArray = new Uint8Array(outBytes.byteLength);
  slicedArray.set(outBytes);
  return {
    file: new File([slicedArray], outputFilename, { type: 'application/pdf' }),
    selectedPages,
    isSubset: true,
  };
}

export type CollageLayoutId =
  | '2_v'
  | '2_h'
  | '3_left'
  | '3_top'
  | '4_grid'
  | '6_grid'
  | '9_grid';

export interface CollageSlotItem {
  id: string;
  url: string;
  fit?: 'cover' | 'contain';
}

export interface CollageConfig {
  slots: Array<CollageSlotItem | null>;
  layout: CollageLayoutId;
  paper: 'A4' | 'Photo_4x6';
  gapMm: number;
  radiusPx: number;
  bgColor: string;
  showBorder: boolean;
}

export function getCollageLayoutRects(layout: CollageLayoutId): Array<[number, number, number, number]> {
  switch (layout) {
    case '2_v':
      return [
        [0, 0, 1, 0.5],
        [0, 0.5, 1, 0.5],
      ];
    case '2_h':
      return [
        [0, 0, 0.5, 1],
        [0.5, 0, 0.5, 1],
      ];
    case '3_left':
      return [
        [0, 0, 0.55, 1],
        [0.55, 0, 0.45, 0.5],
        [0.55, 0.5, 0.45, 0.5],
      ];
    case '3_top':
      return [
        [0, 0, 1, 0.55],
        [0, 0.55, 0.5, 0.45],
        [0.5, 0.55, 0.5, 0.45],
      ];
    case '4_grid':
      return [
        [0, 0, 0.5, 0.5],
        [0.5, 0, 0.5, 0.5],
        [0, 0.5, 0.5, 0.5],
        [0.5, 0.5, 0.5, 0.5],
      ];
    case '6_grid':
      return [
        [0, 0, 0.5, 1 / 3],
        [0.5, 0, 0.5, 1 / 3],
        [0, 1 / 3, 0.5, 1 / 3],
        [0.5, 1 / 3, 0.5, 1 / 3],
        [0, 2 / 3, 0.5, 1 / 3],
        [0.5, 2 / 3, 0.5, 1 / 3],
      ];
    case '9_grid':
      return [
        [0, 0, 1 / 3, 1 / 3],
        [1 / 3, 0, 1 / 3, 1 / 3],
        [2 / 3, 0, 1 / 3, 1 / 3],
        [0, 1 / 3, 1 / 3, 1 / 3],
        [1 / 3, 1 / 3, 1 / 3, 1 / 3],
        [2 / 3, 1 / 3, 1 / 3, 1 / 3],
        [0, 2 / 3, 1 / 3, 1 / 3],
        [1 / 3, 2 / 3, 1 / 3, 1 / 3],
        [2 / 3, 2 / 3, 1 / 3, 1 / 3],
      ];
  }
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.max(0, Math.min(r, Math.min(w, h) / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

export async function renderCollageCanvas(
  cfg: CollageConfig,
  dpi = 200
): Promise<{ canvas: HTMLCanvasElement; pagePt: [number, number] }> {
  const mmToPx = (mm: number) => Math.round((mm / 25.4) * dpi);
  const paperMm = cfg.paper === 'Photo_4x6' ? { w: 101.6, h: 152.4 } : { w: 210, h: 297 };
  const pagePt: [number, number] =
    cfg.paper === 'Photo_4x6' ? [288, 432] : [595.28, 841.89];

  const pageWpx = mmToPx(paperMm.w);
  const pageHpx = mmToPx(paperMm.h);
  const marginPx = mmToPx(cfg.paper === 'Photo_4x6' ? 4 : 7);
  const gapPx = mmToPx(Math.max(0, cfg.gapMm));
  const radPx = Math.round((cfg.radiusPx / 100) * Math.min(pageWpx, pageHpx) * 0.08);

  const rects = getCollageLayoutRects(cfg.layout);
  const loadedImgs = await Promise.all(
    rects.map((_, idx) => {
      const slot = cfg.slots[idx];
      return slot?.url ? loadImageElement(slot.url).catch(() => null) : Promise.resolve(null);
    })
  );

  const canvas = document.createElement('canvas');
  canvas.width = pageWpx;
  canvas.height = pageHpx;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');

  ctx.fillStyle = cfg.bgColor || '#ffffff';
  ctx.fillRect(0, 0, pageWpx, pageHpx);

  const innerW = pageWpx - marginPx * 2;
  const innerH = pageHpx - marginPx * 2;

  for (let i = 0; i < rects.length; i++) {
    const [nx, ny, nw, nh] = rects[i];
    const x = marginPx + nx * innerW + gapPx / 2;
    const y = marginPx + ny * innerH + gapPx / 2;
    const w = Math.max(8, nw * innerW - gapPx);
    const h = Math.max(8, nh * innerH - gapPx);

    ctx.save();
    traceRoundedRect(ctx, x, y, w, h, radPx);
    ctx.clip();

    const img = loadedImgs[i];
    const slot = cfg.slots[i];
    if (img) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x, y, w, h);
      drawImageContainOrCover(ctx, img, x, y, w, h, slot?.fit === 'contain' ? 'contain' : 'cover');
    } else {
      ctx.fillStyle = '#f1f5f9';
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = '#94a3b8';
      ctx.font = `bold ${Math.max(12, Math.round(dpi * 0.14))}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`+ Photo ${i + 1}`, x + w / 2, y + h / 2);
    }
    ctx.restore();

    if (cfg.showBorder || !img) {
      ctx.save();
      traceRoundedRect(ctx, x, y, w, h, radPx);
      ctx.strokeStyle = img ? '#cbd5e1' : '#94a3b8';
      ctx.lineWidth = Math.max(1, Math.round(dpi / 140));
      if (!img) {
        ctx.setLineDash([Math.round(dpi * 0.04), Math.round(dpi * 0.03)]);
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  return { canvas, pagePt };
}

export interface ExtractedFormSourcePayload {
  filename: string;
  kind: 'pdf' | 'image' | 'document';
  extractedText: string;
  images: Array<{ mimeType: string; data: string }>;
  documentBase64?: string;
  pageCount?: number;
}

export async function extractFormSourceFromFile(
  file: File
): Promise<ExtractedFormSourcePayload> {
  const filename = file.name || 'reference-file';
  const lower = filename.toLowerCase();

  // 1. Image files (photo of form, screenshot, scanned JPEG/PNG/WebP)
  if (file.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp|gif)$/i.test(lower)) {
    const dataUrl = await readFileAsDataUrl(file);
    const img = await loadImageElement(dataUrl);
    const maxDim = 1500;
    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round((img.width || 800) * scale));
    canvas.height = Math.max(1, Math.round((img.height || 600) * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas unavailable to process reference image.');
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.84);
    canvas.width = 0;
    canvas.height = 0;
    return {
      filename,
      kind: 'image',
      extractedText: '',
      images: [
        {
          mimeType: 'image/jpeg',
          data: jpegDataUrl.replace(/^data:image\/[^;]+;base64,/i, ''),
        },
      ],
    };
  }

  // 2. PDF files (extract up to 8 pages of text + render up to 3 pages as images for tables/scanned forms)
  if (file.type === 'application/pdf' || lower.endsWith('.pdf')) {
    const raw = new Uint8Array(await file.arrayBuffer());
    const loadingTask = pdfjsLib.getDocument({ data: raw.slice() });
    const pdfDoc = await loadingTask.promise;
    const totalPages = pdfDoc.numPages;
    const textChunks: string[] = [];
    const images: Array<{ mimeType: string; data: string }> = [];

    try {
      const maxTextPages = Math.min(totalPages, 8);
      for (let i = 1; i <= maxTextPages; i++) {
        const page = await pdfDoc.getPage(i);
        try {
          const textContent = await page.getTextContent();
          const pageLines = textContent.items
            .map((it) => ('str' in it ? String(it.str || '') : ''))
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim();
          if (pageLines) {
            textChunks.push(`[Page ${i}]\n${pageLines}`);
          }
          if (i <= 3) {
            const baseVp = page.getViewport({ scale: 1.0 });
            const scale = Math.min(2.0, Math.max(1.1, 1250 / Math.max(baseVp.width, baseVp.height)));
            const vp = page.getViewport({ scale });
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(vp.width));
            canvas.height = Math.max(1, Math.round(vp.height));
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.fillStyle = '#ffffff';
              ctx.fillRect(0, 0, canvas.width, canvas.height);
              await page.render({ canvasContext: ctx, canvas, viewport: vp }).promise;
              const jpg = canvas.toDataURL('image/jpeg', 0.8);
              images.push({
                mimeType: 'image/jpeg',
                data: jpg.replace(/^data:image\/[^;]+;base64,/i, ''),
              });
            }
            canvas.width = 0;
            canvas.height = 0;
          }
        } finally {
          page.cleanup();
        }
      }
    } finally {
      await pdfDoc.cleanup();
      await loadingTask.destroy();
    }

    return {
      filename,
      kind: 'pdf',
      extractedText: textChunks.join('\n\n').slice(0, 18000),
      images,
      pageCount: totalPages,
    };
  }

  // 3. Word / binary office document (.docx sent to server for XML extraction)
  if (lower.endsWith('.docx') || lower.endsWith('.doc')) {
    const dataUrl = await readFileAsDataUrl(file);
    const b64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
    return {
      filename,
      kind: 'document',
      extractedText: '',
      images: [],
      documentBase64: b64,
    };
  }

  // 4. Plain text / CSV / JSON / HTML / Markdown documents
  const rawText = await file.text();
  const cleaned =
    lower.endsWith('.html') || lower.endsWith('.htm')
      ? rawText
          .replace(/<script[\s\S]*?<\/script>/gi, ' ')
          .replace(/<style[\s\S]*?<\/style>/gi, ' ')
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
      : rawText.trim();

  return {
    filename,
    kind: 'document',
    extractedText: cleaned.slice(0, 18000),
    images: [],
  };
}



