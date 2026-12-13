import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { BlankPageFlagType, BlankPageInspection } from '../types';
import { apiUrl } from './api';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

interface CanvasPixelAnalysis {
  isBlankOrSolid: boolean;
  flagType: BlankPageFlagType;
  dominantColorHex: string;
}

function analyzeCanvasPixels(canvas: HTMLCanvasElement): CanvasPixelAnalysis {
  const ctx = canvas.getContext('2d');
  if (!ctx || canvas.width === 0 || canvas.height === 0) {
    return { isBlankOrSolid: false, flagType: 'none', dominantColorHex: '#ffffff' };
  }
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const totalPixels = Math.max(1, Math.floor(data.length / 4));
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  for (let i = 0; i < data.length; i += 4) {
    sumR += data[i];
    sumG += data[i + 1];
    sumB += data[i + 2];
  }
  const meanR = sumR / totalPixels;
  const meanG = sumG / totalPixels;
  const meanB = sumB / totalPixels;

  let varianceSum = 0;
  let nonMeanPixels = 0;
  for (let i = 0; i < data.length; i += 4) {
    const dr = data[i] - meanR;
    const dg = data[i + 1] - meanG;
    const db = data[i + 2] - meanB;
    const dist = Math.abs(dr) + Math.abs(dg) + Math.abs(db);
    varianceSum += (dr * dr + dg * dg + db * db) / 3;
    if (dist > 24) {
      nonMeanPixels++;
    }
  }
  const stdDev = Math.sqrt(varianceSum / totalPixels);
  const nonMeanRatio = nonMeanPixels / totalPixels;
  const avgLum = (meanR + meanG + meanB) / 3;
  const hex = rgbToHex(meanR, meanG, meanB);

  // Flag if less than ~0.7% pixels differ from mean AND overall stdDev is tiny
  const isUniform = stdDev < 7.5 && nonMeanRatio < 0.008;
  if (!isUniform) {
    return { isBlankOrSolid: false, flagType: 'none', dominantColorHex: hex };
  }

  let flagType: BlankPageFlagType = 'solid_color';
  if (avgLum >= 242) {
    flagType = 'all_white';
  } else if (avgLum <= 18) {
    flagType = 'all_black';
  }
  return { isBlankOrSolid: true, flagType, dominantColorHex: hex };
}

async function verifyFlagWithServerAi(params: {
  imageBase64: string;
  mimeType: string;
  filename: string;
  detectedFlagType: BlankPageFlagType;
  detectedColorHex: string;
  textCharCount: number;
  flaggedPages: number[];
}): Promise<{ aiVerified: boolean; isBlankOrSolidColor: boolean; summary?: string }> {
  try {
    const res = await fetch(apiUrl('/api/ai/inspect-page'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    if (!res.ok) {
      return { aiVerified: false, isBlankOrSolidColor: true };
    }
    const data = (await res.json()) as {
      aiVerified?: boolean;
      isBlankOrSolidColor?: boolean;
      summary?: string;
    };
    return {
      aiVerified: Boolean(data.aiVerified),
      isBlankOrSolidColor: data.isBlankOrSolidColor !== false,
      summary: data.summary,
    };
  } catch {
    return { aiVerified: false, isBlankOrSolidColor: true };
  }
}

export async function inspectFileForBlankOrSolidPages(file: File): Promise<BlankPageInspection> {
  const inspectedAt = new Date().toISOString();
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const mime = (file.type || '').toLowerCase();

  try {
    // Image file analysis
    if (mime.startsWith('image/') || ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif'].includes(ext)) {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Image read error'));
        reader.readAsDataURL(file);
      });
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image decode error'));
        el.src = dataUrl;
      });

      const canvas = document.createElement('canvas');
      canvas.width = 160;
      canvas.height = Math.max(90, Math.round((img.naturalHeight / Math.max(1, img.naturalWidth)) * 160));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return {
          inspectedAt,
          isBlankOrSolidColor: false,
          flagType: 'none',
          flaggedPages: [],
          totalPagesScanned: 1,
          summary: 'OK',
        };
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const px = analyzeCanvasPixels(canvas);
      const sampleJpeg = canvas.toDataURL('image/jpeg', 0.72).split(',')[1] || '';
      canvas.width = 0;
      canvas.height = 0;

      if (!px.isBlankOrSolid) {
        return {
          inspectedAt,
          isBlankOrSolidColor: false,
          flagType: 'none',
          flaggedPages: [],
          totalPagesScanned: 1,
          dominantColorHex: px.dominantColorHex,
          textCharCount: 0,
          aiVerified: false,
          summary: 'Image content detected.',
        };
      }

      const aiRes = await verifyFlagWithServerAi({
        imageBase64: sampleJpeg,
        mimeType: 'image/jpeg',
        filename: file.name,
        detectedFlagType: px.flagType,
        detectedColorHex: px.dominantColorHex,
        textCharCount: 0,
        flaggedPages: [1],
      });

      const defaultSummary =
        px.flagType === 'all_black'
          ? 'All-black page detected with no readable text or image.'
          : px.flagType === 'all_white'
          ? 'Blank white page detected with no readable text or image.'
          : `Solid monochrome page (${px.dominantColorHex}) detected with no readable content.`;

      return {
        inspectedAt,
        isBlankOrSolidColor: aiRes.isBlankOrSolidColor,
        flagType: aiRes.isBlankOrSolidColor ? px.flagType : 'none',
        flaggedPages: aiRes.isBlankOrSolidColor ? [1] : [],
        totalPagesScanned: 1,
        dominantColorHex: px.dominantColorHex,
        textCharCount: 0,
        aiVerified: aiRes.aiVerified,
        summary: aiRes.summary || defaultSummary,
      };
    }

    // PDF file analysis (scan up to first 6 pages)
    if (ext === 'pdf' || mime === 'application/pdf') {
      const raw = new Uint8Array(await file.arrayBuffer());
      const loadingTask = pdfjsLib.getDocument({ data: raw.slice() });
      const doc = await loadingTask.promise;
      const scanLimit = Math.min(doc.numPages || 1, 6);
      const flaggedPages: number[] = [];
      let totalTextChars = 0;
      let primaryFlagType: BlankPageFlagType = 'none';
      let primaryColorHex = '#ffffff';
      let flaggedSampleBase64 = '';

      try {
        for (let pageNum = 1; pageNum <= scanLimit; pageNum++) {
          const page = await doc.getPage(pageNum);
          let pageTextLen = 0;
          try {
            const textContent = await page.getTextContent();
            const joined = (textContent.items || [])
              .map((item) => ('str' in item ? String(item.str || '') : ''))
              .join('')
              .replace(/\s+/g, '');
            pageTextLen = joined.length;
            totalTextChars += pageTextLen;
          } catch {
            pageTextLen = 0;
          }

          const baseVp = page.getViewport({ scale: 1 });
          const scale = Math.min(0.6, 200 / Math.max(1, baseVp.width));
          const vp = page.getViewport({ scale });
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(40, Math.round(vp.width));
          canvas.height = Math.max(40, Math.round(vp.height));
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            await page.render({ canvasContext: ctx, canvas, viewport: vp }).promise;
            const px = analyzeCanvasPixels(canvas);
            if (px.isBlankOrSolid && pageTextLen < 5) {
              flaggedPages.push(pageNum);
              if (primaryFlagType === 'none') {
                primaryFlagType = px.flagType;
                primaryColorHex = px.dominantColorHex;
                flaggedSampleBase64 = canvas.toDataURL('image/jpeg', 0.72).split(',')[1] || '';
              }
            }
          }
          page.cleanup();
          canvas.width = 0;
          canvas.height = 0;
        }
      } finally {
        await doc.cleanup();
        await loadingTask.destroy();
      }

      if (flaggedPages.length === 0) {
        return {
          inspectedAt,
          isBlankOrSolidColor: false,
          flagType: 'none',
          flaggedPages: [],
          totalPagesScanned: scanLimit,
          dominantColorHex: primaryColorHex,
          textCharCount: totalTextChars,
          aiVerified: false,
          summary: 'Document pages contain valid content.',
        };
      }

      const aiRes = flaggedSampleBase64
        ? await verifyFlagWithServerAi({
            imageBase64: flaggedSampleBase64,
            mimeType: 'image/jpeg',
            filename: file.name,
            detectedFlagType: primaryFlagType,
            detectedColorHex: primaryColorHex,
            textCharCount: totalTextChars,
            flaggedPages,
          })
        : { aiVerified: false, isBlankOrSolidColor: true };

      const defaultSummary =
        primaryFlagType === 'all_black'
          ? `All-black page(s) ${flaggedPages.join(', ')} detected with no readable content.`
          : primaryFlagType === 'all_white'
          ? `Blank page(s) ${flaggedPages.join(', ')} detected with no readable content.`
          : `Solid monochrome page(s) ${flaggedPages.join(', ')} (${primaryColorHex}) detected.`;

      return {
        inspectedAt,
        isBlankOrSolidColor: aiRes.isBlankOrSolidColor,
        flagType: aiRes.isBlankOrSolidColor ? primaryFlagType : 'none',
        flaggedPages: aiRes.isBlankOrSolidColor ? flaggedPages : [],
        totalPagesScanned: scanLimit,
        dominantColorHex: primaryColorHex,
        textCharCount: totalTextChars,
        aiVerified: aiRes.aiVerified,
        summary: aiRes.summary || defaultSummary,
      };
    }
  } catch {
    // Non-PDF/image or encrypted PDF — allow normal flow cleanly
  }

  return {
    inspectedAt,
    isBlankOrSolidColor: false,
    flagType: 'none',
    flaggedPages: [],
    totalPagesScanned: 0,
    summary: 'Passed client check.',
  };
}

export async function extractPlainTextFromPdf(
  file: File
): Promise<{ text: string; pageOneImageBase64?: string }> {
  const raw = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjsLib.getDocument({ data: raw.slice() });
  const doc = await loadingTask.promise;
  const maxPages = Math.min(doc.numPages || 1, 5);
  const chunks: string[] = [];
  let pageOneImageBase64: string | undefined;

  try {
    for (let i = 1; i <= maxPages; i++) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      const pageLines = (tc.items || [])
        .map((it) => ('str' in it ? String(it.str || '') : ''))
        .join(' ')
        .replace(/[ \t]+/g, ' ')
        .trim();
      if (pageLines) {
        chunks.push(pageLines);
      }
      if (i === 1) {
        try {
          const baseVp = page.getViewport({ scale: 1 });
          const scale = Math.min(1.5, 900 / Math.max(1, baseVp.width));
          const vp = page.getViewport({ scale });
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(100, Math.round(vp.width));
          canvas.height = Math.max(100, Math.round(vp.height));
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            await page.render({ canvasContext: ctx, canvas, viewport: vp }).promise;
            pageOneImageBase64 = canvas.toDataURL('image/jpeg', 0.82).split(',')[1];
          }
          canvas.width = 0;
          canvas.height = 0;
        } catch {
          // optional thumbnail
        }
      }
      page.cleanup();
    }
  } finally {
    await doc.cleanup();
    await loadingTask.destroy();
  }

  return {
    text: chunks.join('\n\n').trim(),
    pageOneImageBase64,
  };
}
