import React, { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  Grid2x2,
  Loader2,
  Maximize2,
  Printer,
  X,
} from 'lucide-react';
import type { ColorMode, Language, PaperSize } from '../types';
import { parsePageRangeNumbers, renderSelectedPdfPagePreviews } from '../utils/documentStudioUtils';

export interface PreviewFileTarget {
  id: string;
  filename: string;
  file?: File;
  url?: string;
  mimeType?: string;
  detectedPages?: number;
  pageRange?: string;
  colorMode: ColorMode;
  paperSize: PaperSize;
  copies: number;
}

interface PrintPreviewModalProps {
  lang: Language;
  items: PreviewFileTarget[];
  initialIndex?: number;
  title?: string;
  onClose: () => void;
  onConfirmPrint?: () => void;
  confirmLabel?: string;
}

export const PrintPreviewModal: React.FC<PrintPreviewModalProps> = ({
  lang,
  items,
  initialIndex = 0,
  title,
  onClose,
  onConfirmPrint,
  confirmLabel,
}) => {
  const [selectedIdx, setSelectedIdx] = useState(
    Math.max(0, Math.min(items.length - 1, initialIndex))
  );
  const [viewMode, setViewMode] = useState<'single' | 'grid'>('single');
  const [activePageIdx, setActivePageIdx] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [pageImages, setPageImages] = useState<Array<{ pageNumber: number; dataUrl: string }>>([]);
  const [actualTotalPages, setActualTotalPages] = useState<number>(0);

  const currentItem = items[selectedIdx];

  const totalBatchPages = items.reduce((sum, it) => {
    const pages = it.detectedPages || 1;
    const printable = parsePageRangeNumbers(it.pageRange || 'all', pages).length || pages;
    return sum + printable * Math.max(1, it.copies || 1);
  }, 0);

  useEffect(() => {
    setActivePageIdx(0);
  }, [selectedIdx]);

  useEffect(() => {
    if (!currentItem) return;
    let cancelled = false;
    let revokeUrl = '';

    const loadPreview = async () => {
      setLoading(true);
      setLoadError('');
      setPageImages([]);
      try {
        const isImg =
          (currentItem.mimeType || '').startsWith('image/') ||
          /\.(jpe?g|png|webp|bmp|gif)$/i.test(currentItem.filename);
        const isPdf =
          currentItem.mimeType === 'application/pdf' || /\.pdf$/i.test(currentItem.filename);

        if (isImg) {
          let src = '';
          if (currentItem.file) {
            src = URL.createObjectURL(currentItem.file);
            revokeUrl = src;
          } else if (currentItem.url) {
            src = currentItem.url;
          }
          if (!cancelled) {
            setActualTotalPages(1);
            setPageImages(src ? [{ pageNumber: 1, dataUrl: src }] : []);
          }
          return;
        }

        if (isPdf) {
          let pdfBytes: File | ArrayBuffer;
          if (currentItem.file) {
            pdfBytes = currentItem.file;
          } else if (currentItem.url) {
            const resp = await fetch(currentItem.url);
            if (!resp.ok) throw new Error('Could not load PDF for preview.');
            pdfBytes = await resp.arrayBuffer();
          } else {
            throw new Error('No PDF source available.');
          }
          const result = await renderSelectedPdfPagePreviews(
            pdfBytes,
            currentItem.pageRange || 'all',
            24
          );
          if (!cancelled) {
            setActualTotalPages(result.totalPages);
            setPageImages(result.renderedPages);
          }
          return;
        }

        if (!cancelled) {
          setActualTotalPages(currentItem.detectedPages || 1);
          setPageImages([]);
          setLoadError(
            lang === 'hi'
              ? 'इस डॉक्यूमेंट फॉर्मेट का लाइव इमेज प्रीव्यू उपलब्ध नहीं है, पर यह सीधे प्रिंट होगा।'
              : 'Visual page preview is only available for PDF and Image files; this document is ready to print.'
          );
        }
      } catch (err) {
        if (!cancelled) {
          setLoadError(
            err instanceof Error
              ? err.message
              : lang === 'hi'
              ? 'प्रीव्यू लोड करने में समस्या आई।'
              : 'Could not render print preview.'
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void loadPreview();
    return () => {
      cancelled = true;
      if (revokeUrl) URL.revokeObjectURL(revokeUrl);
    };
  }, [currentItem, lang]);

  if (!currentItem) return null;

  const isBw = currentItem.colorMode === 'bw';
  const printableCount =
    parsePageRangeNumbers(currentItem.pageRange || 'all', actualTotalPages || currentItem.detectedPages || 1)
      .length || 1;
  const currentTotalWithCopies = printableCount * Math.max(1, currentItem.copies || 1);
  const currentRendered = pageImages[activePageIdx];

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="w-full max-w-5xl max-h-[92vh] rounded-2xl border border-slate-200 bg-white shadow-2xl flex flex-col overflow-hidden">
        {/* Top Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 bg-slate-50">
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
              <Printer className="w-4 h-4 text-blue-600 shrink-0" />
              <span>
                {title || (lang === 'hi' ? 'प्रिंट प्रीव्यू (Print Preview)' : 'Print Preview')}
              </span>
            </h3>
            <p className="text-xs text-slate-600 font-mono mt-0.5 truncate">
              {items.length > 1
                ? lang === 'hi'
                  ? `${items.length} फाइलें · कुल ${totalBatchPages} पेज प्रिंट होंगे`
                  : `${items.length} files · ${totalBatchPages} total printable pages`
                : lang === 'hi'
                ? `${currentItem.filename} · ${printableCount} पेज × ${currentItem.copies} कॉपी = ${currentTotalWithCopies} पेज`
                : `${currentItem.filename} · ${printableCount}p × ${currentItem.copies} copies = ${currentTotalWithCopies} pages`}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {pageImages.length > 1 && (
              <div className="flex rounded-lg border border-slate-300 bg-white p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setViewMode('single')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-semibold cursor-pointer ${
                    viewMode === 'single' ? 'bg-slate-900 text-white' : 'text-slate-600'
                  }`}
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span>{lang === 'hi' ? '1 पेज' : 'Single'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('grid')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-semibold cursor-pointer ${
                    viewMode === 'grid' ? 'bg-slate-900 text-white' : 'text-slate-600'
                  }`}
                >
                  <Grid2x2 className="w-3.5 h-3.5" />
                  <span>{lang === 'hi' ? 'सभी पेज' : 'All Pages'}</span>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 cursor-pointer"
              aria-label="Close Print Preview"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Batch File Switcher (when previewing multiple PDFs/files) */}
        {items.length > 1 && (
          <div className="flex items-center gap-2 overflow-x-auto border-b border-slate-200 bg-white px-5 py-2.5">
            {items.map((it, idx) => {
              const pCount = it.detectedPages || 1;
              const selCount = parsePageRangeNumbers(it.pageRange || 'all', pCount).length || pCount;
              return (
                <button
                  key={it.id}
                  type="button"
                  onClick={() => setSelectedIdx(idx)}
                  className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-semibold shrink-0 cursor-pointer ${
                    idx === selectedIdx
                      ? 'border-blue-600 bg-blue-50 text-blue-900'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate max-w-[150px]">{it.filename}</span>
                  <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-700 border border-slate-200">
                    {selCount}p{it.copies > 1 ? `×${it.copies}` : ''}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Print Simulation Specs Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900 text-slate-100 px-5 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-3 font-mono">
            <span>
              {isBw ? 'Mode: B&W (Grayscale Preview)' : 'Mode: Color'}
            </span>
            <span>·</span>
            <span>Paper: {currentItem.paperSize.replace('_', ' ')}</span>
            <span>·</span>
            <span>Range: {currentItem.pageRange || 'all'}</span>
            <span>·</span>
            <span>Copies: {currentItem.copies}×</span>
          </div>
          {actualTotalPages > 0 && (
            <span className="font-mono font-bold text-emerald-300">
              {printableCount}/{actualTotalPages} {lang === 'hi' ? 'पेज चयनित' : 'pages selected'}
            </span>
          )}
        </div>

        {/* Main Canvas Viewport */}
        <div className="flex-1 overflow-y-auto bg-slate-200/80 p-4 sm:p-6">
          {loading ? (
            <div className="h-72 flex flex-col items-center justify-center gap-2 text-slate-600 text-sm">
              <Loader2 className="w-7 h-7 animate-spin text-blue-600" />
              <span>{lang === 'hi' ? 'प्रिंट प्रीव्यू तैयार हो रहा है...' : 'Rendering print preview...'}</span>
            </div>
          ) : loadError ? (
            <div className="max-w-md mx-auto my-12 rounded-xl border border-slate-300 bg-white p-6 text-center text-sm text-slate-700">
              {loadError}
            </div>
          ) : pageImages.length === 0 ? (
            <div className="py-16 text-center text-sm text-slate-600">
              {lang === 'hi' ? 'कोई पेज उपलब्ध नहीं है।' : 'No pages available to preview.'}
            </div>
          ) : viewMode === 'grid' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {pageImages.map((pg, idx) => (
                <button
                  key={pg.pageNumber}
                  type="button"
                  onClick={() => {
                    setActivePageIdx(idx);
                    setViewMode('single');
                  }}
                  className="text-left rounded-xl border border-slate-300 bg-white p-2.5 shadow-sm hover:border-blue-500 transition-colors cursor-pointer"
                >
                  <div className="bg-white border border-slate-100 overflow-hidden">
                    <img
                      src={pg.dataUrl}
                      alt={`Page ${pg.pageNumber}`}
                      draggable={false}
                      className={`w-full h-auto mx-auto select-none ${isBw ? 'grayscale contrast-110' : ''}`}
                    />
                  </div>
                  <p className="mt-2 text-center text-xs font-mono font-semibold text-slate-700">
                    Page {pg.pageNumber}
                  </p>
                </button>
              ))}
            </div>
          ) : (
            <div className="flex flex-col items-center gap-4">
              {currentRendered && (
                <div className="max-w-2xl w-full rounded-xl border border-slate-300 bg-white p-3 sm:p-5 shadow-lg">
                  <img
                    src={currentRendered.dataUrl}
                    alt={`Page ${currentRendered.pageNumber}`}
                    draggable={false}
                    className={`w-full max-h-[62vh] object-contain mx-auto select-none ${
                      isBw ? 'grayscale contrast-110' : ''
                    }`}
                  />
                </div>
              )}

              {pageImages.length > 1 && (
                <div className="inline-flex items-center gap-3 rounded-xl border border-slate-300 bg-white px-4 py-2 shadow-sm text-xs">
                  <button
                    type="button"
                    disabled={activePageIdx <= 0}
                    onClick={() => setActivePageIdx((i) => Math.max(0, i - 1))}
                    className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="font-mono font-bold text-slate-800">
                    Page {currentRendered?.pageNumber || 1} ({activePageIdx + 1} / {pageImages.length})
                  </span>
                  <button
                    type="button"
                    disabled={activePageIdx >= pageImages.length - 1}
                    onClick={() => setActivePageIdx((i) => Math.min(pageImages.length - 1, i + 1))}
                    className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white px-5 py-3">
          <p className="text-xs text-slate-500">
            {actualTotalPages > 24 && printableCount > 24
              ? lang === 'hi'
                ? `नोट: प्रीव्यू में पहले 24 चयनित पेज दिखाए गए हैं (कुल ${printableCount} प्रिंट होंगे)।`
                : `Showing first 24 selected pages in preview (${printableCount} total will print).`
              : lang === 'hi'
              ? 'यह प्रिंट प्रीव्यू दिखाता है कि कागज़ पर प्रिंट कैसा दिखेगा।'
              : 'Preview reflects your selected color mode, paper size, and page range.'}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
            >
              {lang === 'hi' ? 'बंद करें' : 'Close'}
            </button>
            {onConfirmPrint && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onConfirmPrint();
                }}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>{confirmLabel || (lang === 'hi' ? 'प्रिंट जारी रखें' : 'Proceed to Print')}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
