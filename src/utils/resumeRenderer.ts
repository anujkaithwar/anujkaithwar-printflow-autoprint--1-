import type { ResumeData } from '../types';
import { buildMultiPagePdfFromCanvases, loadImageElement } from './documentStudioUtils';

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const clean = String(text || '').replace(/\r/g, '');
  if (!clean.trim()) return [];
  const paragraphs = clean.split('\n');
  const lines: string[] = [];
  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let current = '';
    for (const word of words) {
      const test = current ? `${current} ${word}` : word;
      if (ctx.measureText(test).width <= maxWidth) {
        current = test;
      } else {
        if (current) lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

export async function renderResumeToCanvases(
  data: ResumeData,
  dpi = 190
): Promise<{ canvases: HTMLCanvasElement[]; pagePt: [number, number] }> {
  // Standard A4 portrait 210 x 297 mm -> [595.28, 841.89] pt
  const pagePt: [number, number] = [595.28, 841.89];
  const pxPerMm = dpi / 25.4;
  const pageW = Math.round(210 * pxPerMm);
  const pageH = Math.round(297 * pxPerMm);
  const s = (pt: number) => (pt * dpi) / 72; // points -> canvas pixels
  const margin = Math.round(14 * pxPerMm);
  const contentW = pageW - margin * 2;
  const bottomLimit = pageH - margin;

  let photoImg: HTMLImageElement | null = null;
  if (data.photoDataUrl) {
    try {
      photoImg = await loadImageElement(data.photoDataUrl);
    } catch {
      photoImg = null;
    }
  }

  const canvases: HTMLCanvasElement[] = [];
  let currentCanvas: HTMLCanvasElement;
  let ctx: CanvasRenderingContext2D;
  let curY = margin;

  const customAccent =
    data.accentColor && /^#[0-9a-f]{3,8}$/i.test(data.accentColor.trim())
      ? data.accentColor.trim()
      : '';

  const palette = (() => {
    switch (data.template) {
      case 'modern':
        return {
          accent: customAccent || '#1d4ed8',
          headerBg: '#0f172a',
          headerFg: '#ffffff',
          subFg: '#cbd5e1',
          rule: '#cbd5e1',
          hasHeaderBand: true,
        };
      case 'compact':
        return {
          accent: customAccent || '#0f766e',
          headerBg: '#f0fdfa',
          headerFg: '#0f172a',
          subFg: '#334155',
          rule: '#99f6e4',
          hasHeaderBand: true,
        };
      case 'executive':
        return {
          accent: customAccent || '#7c2d12',
          headerBg: '#1c1917',
          headerFg: '#fafaf9',
          subFg: '#d6d3d1',
          rule: '#d6d3d1',
          hasHeaderBand: true,
        };
      case 'minimal':
        return {
          accent: customAccent || '#334155',
          headerBg: '#ffffff',
          headerFg: '#0f172a',
          subFg: '#64748b',
          rule: '#e2e8f0',
          hasHeaderBand: false,
        };
      case 'creative':
        return {
          accent: customAccent || '#7e22ce',
          headerBg: '#faf5ff',
          headerFg: '#3b0764',
          subFg: '#6b21a8',
          rule: '#e9d5ff',
          hasHeaderBand: true,
        };
      case 'govt_biodata':
        return {
          accent: customAccent || '#b45309',
          headerBg: '#fffbeb',
          headerFg: '#78350f',
          subFg: '#92400e',
          rule: '#fde68a',
          hasHeaderBand: true,
        };
      case 'tech_grid':
        return {
          accent: customAccent || '#0284c7',
          headerBg: '#0c4a6e',
          headerFg: '#f0f9ff',
          subFg: '#bae6fd',
          rule: '#bae6fd',
          hasHeaderBand: true,
        };
      case 'classic':
      default:
        return {
          accent: customAccent || '#0f172a',
          headerBg: '#ffffff',
          headerFg: '#0f172a',
          subFg: '#475569',
          rule: '#cbd5e1',
          hasHeaderBand: false,
        };
    }
  })();

  const startNewPage = () => {
    const c = document.createElement('canvas');
    c.width = pageW;
    c.height = pageH;
    const context = c.getContext('2d');
    if (!context) throw new Error('Canvas unavailable');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, pageW, pageH);
    if (data.template === 'govt_biodata') {
      context.strokeStyle = palette.accent;
      context.lineWidth = Math.max(2, s(1.5));
      context.strokeRect(s(14), s(14), pageW - s(28), pageH - s(28));
    } else if (data.template === 'tech_grid') {
      context.fillStyle = palette.accent;
      context.fillRect(0, 0, s(6), pageH);
    }
    canvases.push(c);
    currentCanvas = c;
    ctx = context;
    curY = margin;
  };

  const ensureSpace = (neededPx: number) => {
    if (curY + neededPx > bottomLimit && canvases.length < 4) {
      startNewPage();
    }
  };

  startNewPage();

  // Header Section
  const hasPhoto = Boolean(photoImg);
  const photoBox = hasPhoto ? Math.round(28 * pxPerMm) : 0;
  const headerTextW = hasPhoto ? contentW - photoBox - s(14) : contentW;

  if (palette.hasHeaderBand) {
    const bandH = Math.max(Math.round(34 * pxPerMm), photoBox + s(18));
    ctx!.fillStyle = palette.headerBg;
    ctx!.fillRect(0, 0, pageW, margin + bandH);
    curY = margin + s(6);
  }

  if (photoImg) {
    const pxX = pageW - margin - photoBox;
    const pxY = curY;
    ctx!.save();
    ctx!.fillStyle = '#ffffff';
    ctx!.fillRect(pxX - 2, pxY - 2, photoBox + 4, photoBox + 4);
    ctx!.beginPath();
    ctx!.rect(pxX, pxY, photoBox, photoBox);
    ctx!.clip();
    const scale = Math.max(photoBox / photoImg.naturalWidth, photoBox / photoImg.naturalHeight);
    const dw = photoImg.naturalWidth * scale;
    const dh = photoImg.naturalHeight * scale;
    ctx!.drawImage(photoImg, pxX + (photoBox - dw) / 2, pxY + (photoBox - dh) / 2, dw, dh);
    ctx!.restore();
  }

  ctx!.fillStyle = palette.headerFg;
  ctx!.font = `700 ${Math.round(s(20))}px "Inter", "Segoe UI", Arial, sans-serif`;
  const nameLines = wrapLines(ctx!, data.fullName || 'Your Name', headerTextW);
  for (const line of nameLines) {
    ctx!.fillText(line, margin, curY + s(16));
    curY += s(22);
  }

  if (data.headline.trim()) {
    const darkHeader =
      data.template === 'modern' || data.template === 'executive' || data.template === 'tech_grid';
    ctx!.fillStyle = darkHeader ? '#93c5fd' : palette.accent;
    ctx!.font = `600 ${Math.round(s(11))}px "Inter", "Segoe UI", Arial, sans-serif`;
    const headLines = wrapLines(ctx!, data.headline.trim(), headerTextW);
    for (const line of headLines) {
      ctx!.fillText(line, margin, curY + s(10));
      curY += s(14);
    }
  }

  const contactParts = [
    data.phone.trim() ? `Ph: ${data.phone.trim()}` : '',
    data.email.trim() ? data.email.trim() : '',
    data.address.trim() ? data.address.trim() : '',
    data.linkedinOrWebsite?.trim() ? data.linkedinOrWebsite.trim() : '',
  ].filter(Boolean);

  if (contactParts.length > 0) {
    ctx!.fillStyle = palette.subFg;
    ctx!.font = `400 ${Math.round(s(9.2))}px "Inter", "Segoe UI", Arial, sans-serif`;
    const cLines = wrapLines(ctx!, contactParts.join('  |  '), headerTextW);
    for (const line of cLines) {
      ctx!.fillText(line, margin, curY + s(10));
      curY += s(12.5);
    }
  }

  if (palette.hasHeaderBand) {
    curY = Math.max(curY, margin + Math.round(34 * pxPerMm), margin + photoBox + s(18)) + s(14);
  } else {
    curY = Math.max(curY, hasPhoto ? margin + photoBox + s(8) : curY) + s(6);
    ctx!.strokeStyle = palette.accent;
    ctx!.lineWidth = Math.max(2, s(1.5));
    ctx!.beginPath();
    ctx!.moveTo(margin, curY);
    ctx!.lineTo(pageW - margin, curY);
    ctx!.stroke();
    curY += s(14);
  }

  const drawSectionHeading = (title: string) => {
    ensureSpace(s(36));
    ctx!.fillStyle = palette.accent;
    ctx!.font = `700 ${Math.round(s(11))}px "Inter", "Segoe UI", Arial, sans-serif`;
    ctx!.fillText(title.toUpperCase(), margin, curY + s(10));
    curY += s(14);
    ctx!.strokeStyle = palette.rule;
    ctx!.lineWidth = Math.max(1, s(0.75));
    ctx!.beginPath();
    ctx!.moveTo(margin, curY);
    ctx!.lineTo(pageW - margin, curY);
    ctx!.stroke();
    curY += s(10);
  };

  const drawParagraph = (text: string, fontSizePt = 9.8, bold = false, color = '#1e293b') => {
    ctx!.fillStyle = color;
    ctx!.font = `${bold ? '600' : '400'} ${Math.round(s(fontSizePt))}px "Inter", "Segoe UI", Arial, sans-serif`;
    const lines = wrapLines(ctx!, text, contentW);
    for (const line of lines) {
      ensureSpace(s(fontSizePt + 5));
      if (line === '') {
        curY += s(6);
      } else {
        ctx!.fillText(line, margin, curY + s(fontSizePt));
        curY += s(fontSizePt + 4.2);
      }
    }
  };

  // Summary / Objective
  if (data.summary.trim()) {
    drawSectionHeading('Career Objective / Profile Summary');
    drawParagraph(data.summary.trim(), 9.8);
    curY += s(8);
  }

  // Experience / Projects
  const validExp = (data.experience || []).filter((e) => e.role.trim() || e.organization.trim() || e.details.trim());
  if (validExp.length > 0) {
    drawSectionHeading('Work Experience / Projects');
    for (const exp of validExp) {
      ensureSpace(s(34));
      ctx!.fillStyle = '#0f172a';
      ctx!.font = `700 ${Math.round(s(10.5))}px "Inter", "Segoe UI", Arial, sans-serif`;
      const header = [exp.role.trim(), exp.organization.trim()].filter(Boolean).join(' — ');
      if (header) {
        ctx!.fillText(header, margin, curY + s(10));
      }
      if (exp.duration.trim()) {
        ctx!.fillStyle = '#475569';
        ctx!.font = `600 ${Math.round(s(9))}px "Inter", "Segoe UI", Arial, sans-serif`;
        const durW = ctx!.measureText(exp.duration.trim()).width;
        ctx!.fillText(exp.duration.trim(), pageW - margin - durW, curY + s(10));
      }
      curY += s(15);
      if (exp.details.trim()) {
        drawParagraph(exp.details.trim(), 9.5, false, '#334155');
      }
      curY += s(6);
    }
    curY += s(4);
  }

  // Education
  const validEdu = (data.education || []).filter((e) => e.degree.trim() || e.institution.trim());
  if (validEdu.length > 0) {
    drawSectionHeading('Education');
    for (const edu of validEdu) {
      ensureSpace(s(28));
      ctx!.fillStyle = '#0f172a';
      ctx!.font = `700 ${Math.round(s(10.2))}px "Inter", "Segoe UI", Arial, sans-serif`;
      ctx!.fillText(edu.degree.trim() || 'Qualification', margin, curY + s(10));
      const rightLabel = [edu.year.trim(), edu.score?.trim()].filter(Boolean).join(' · ');
      if (rightLabel) {
        ctx!.fillStyle = '#475569';
        ctx!.font = `600 ${Math.round(s(9))}px "Inter", "Segoe UI", Arial, sans-serif`;
        const rw = ctx!.measureText(rightLabel).width;
        ctx!.fillText(rightLabel, pageW - margin - rw, curY + s(10));
      }
      curY += s(14);
      if (edu.institution.trim()) {
        drawParagraph(edu.institution.trim(), 9.4, false, '#475569');
      }
      curY += s(4);
    }
    curY += s(4);
  }

  // Skills
  if (data.skills.trim()) {
    drawSectionHeading('Key Skills');
    drawParagraph(data.skills.trim(), 9.8, false, '#0f172a');
    curY += s(8);
  }

  // Certifications / Achievements
  if (data.certifications.trim()) {
    drawSectionHeading('Certifications & Achievements');
    drawParagraph(data.certifications.trim(), 9.6, false, '#334155');
    curY += s(8);
  }

  // Languages
  if (data.languages.trim()) {
    drawSectionHeading('Languages Known');
    drawParagraph(data.languages.trim(), 9.6, false, '#334155');
    curY += s(8);
  }

  // Declaration
  if (data.declaration?.trim()) {
    drawSectionHeading('Declaration');
    drawParagraph(data.declaration.trim(), 9.3, false, '#475569');
    ensureSpace(s(22));
    curY += s(10);
    ctx!.fillStyle = '#0f172a';
    ctx!.font = `600 ${Math.round(s(9.5))}px "Inter", "Segoe UI", Arial, sans-serif`;
    const sigText = `(${data.fullName.trim() || 'Signature'})`;
    const sw = ctx!.measureText(sigText).width;
    ctx!.fillText(sigText, pageW - margin - sw, curY + s(10));
  }

  void currentCanvas!;
  return { canvases, pagePt };
}

export async function renderResumePreviewUrls(data: ResumeData): Promise<string[]> {
  const { canvases } = await renderResumeToCanvases(data, 115);
  return canvases.map((c) => c.toDataURL('image/jpeg', 0.86));
}

export async function buildResumePrintPdfFile(data: ResumeData): Promise<File> {
  const { canvases, pagePt } = await renderResumeToCanvases(data, 220);
  const safeBase = (data.fullName || 'resume')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'resume';
  return buildMultiPagePdfFromCanvases(canvases, pagePt[0], pagePt[1], `resume-${safeBase}.pdf`);
}
