import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

/**
 * Renders a self-made Hindi/English Swaghoshna Patra & Application Data Summary
 * into a clean A4 PDF ready for CSC / e-District document upload or counter print.
 * Uses an offscreen HTML5 Canvas -> PNG -> pdf-lib embedding so Devanagari (Hindi)
 * and English Unicode text render crisply without external font files.
 */
export async function generateSelfMadeDeclarationPdf(params: {
  title: string;
  templateName: string;
  runCode: string;
  customerName: string;
  customerPhone: string;
  bodyText: string;
  preparedData: Record<string, string>;
}): Promise<{ filename: string; base64: string; dataUrl: string }> {
  const width = 1240;
  const height = 1754; // A4 @ ~150dpi
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);

    // Subtle border
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 3;
    ctx.strokeRect(48, 48, width - 96, height - 96);

    // Header band
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(68, 68, width - 136, 110);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 34px "Noto Sans Devanagari", "Segoe UI", Arial, sans-serif';
    ctx.fillText(params.title || 'स्वप्रमाणित घोषणा पत्र (Self Declaration)', 96, 122);
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '22px "Segoe UI", Arial, sans-serif';
    ctx.fillText(
      `Portal Service: ${params.templateName}  |  Ref: ${params.runCode}  |  Date: ${new Date().toLocaleDateString('en-IN')}`,
      96,
      160
    );

    let y = 245;
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 26px "Noto Sans Devanagari", "Segoe UI", Arial, sans-serif';
    ctx.fillText('घोषणा / Declaration Statement:', 84, y);
    y += 46;

    // Wrap paragraph cleanly
    ctx.font = '24px "Noto Sans Devanagari", "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = '#1e293b';
    const maxW = width - 168;
    const words = (params.bodyText || '').split(/\s+/);
    let line = '';
    for (const word of words) {
      const testLine = line ? `${line} ${word}` : word;
      if (ctx.measureText(testLine).width > maxW) {
        ctx.fillText(line, 84, y);
        y += 40;
        line = word;
      } else {
        line = testLine;
      }
    }
    if (line) {
      ctx.fillText(line, 84, y);
      y += 56;
    }

    // Divider
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(84, y);
    ctx.lineTo(width - 84, y);
    ctx.stroke();
    y += 46;

    // Applicant Summary Table
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 26px "Noto Sans Devanagari", "Segoe UI", Arial, sans-serif';
    ctx.fillText('आवेदक का विवरण / Applicant Details Summary', 84, y);
    y += 40;

    const rows: Array<[string, string]> = [
      ['Applicant Name / आवेदक नाम', params.customerName || '-'],
      ['Mobile Number / मोबाइल नंबर', params.customerPhone || '-'],
    ];
    for (const [k, v] of Object.entries(params.preparedData || {})) {
      if (k === 'customerName' || k === 'customerPhone' || !v) continue;
      rows.push([k, v]);
    }

    ctx.font = '21px "Noto Sans Devanagari", "Segoe UI", Arial, sans-serif';
    for (const [label, val] of rows.slice(0, 18)) {
      if (y > height - 220) break;
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(84, y - 28, width - 168, 44);
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1;
      ctx.strokeRect(84, y - 28, width - 168, 44);
      ctx.fillStyle = '#475569';
      ctx.fillText(label.slice(0, 38), 100, y);
      ctx.fillStyle = '#0f172a';
      ctx.fillText(String(val).slice(0, 56), 520, y);
      y += 52;
    }

    // Signature block at bottom
    const sigY = height - 150;
    ctx.fillStyle = '#334155';
    ctx.font = '22px "Noto Sans Devanagari", "Segoe UI", Arial, sans-serif';
    ctx.fillText(`दिनांक / Date: ${new Date().toLocaleDateString('en-IN')}`, 96, sigY);
    ctx.fillText('हस्ताक्षर / Applicant Signature: __________________________', width - 640, sigY);
  }

  const pngDataUrl = canvas.toDataURL('image/png');
  const pngBytes = await fetch(pngDataUrl).then((r) => r.arrayBuffer());

  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([595.28, 841.89]);
  const embedded = await pdfDoc.embedPng(pngBytes);
  page.drawImage(embedded, { x: 0, y: 0, width: 595.28, height: 841.89 });

  // Also embed tiny invisible/footer metadata fallback text
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  page.drawText(`PrintFlow Generated Document (${params.runCode})`, {
    x: 24,
    y: 12,
    size: 7,
    font,
    color: rgb(0.55, 0.6, 0.68),
  });

  const pdfBytes = await pdfDoc.save();
  const bytes = new Uint8Array(pdfBytes);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const base64 = btoa(binary);
  const safeName = `${(params.runCode || 'Declaration').replace(/[^a-zA-Z0-9_-]/g, '')}_Swaghoshna.pdf`;
  return {
    filename: safeName,
    base64,
    dataUrl: `data:application/pdf;base64,${base64}`,
  };
}
