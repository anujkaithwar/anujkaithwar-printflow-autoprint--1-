import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Columns2,
  Crop,
  FileKey2,
  FlipHorizontal,
  Grid2x2,
  IdCard,
  ImagePlus,
  Loader2,
  LockOpen,
  Plus,
  RotateCw,
  Scissors,
  SlidersHorizontal,
  Trash2,
  Upload,
  UserSquare2,
  X,
} from 'lucide-react';
import type { ColorMode, Language, PaperSize } from '../types';
import {
  buildMultiPagePdfFromCanvases,
  inspectPdfProtection,
  readFileAsDataUrl,
  renderA4GridCanvases,
  renderIdCardA4Canvas,
  renderPassportSheetCanvases,
  renderPdfPagesAsImages,
  renderTransformedImageDataUrl,
  unlockPdfToFile,
  type CropRectNormalized,
} from '../utils/documentStudioUtils';

export type StudioToolMode = 'crop' | 'passport' | 'a4grid' | 'idcard' | 'unlock';

interface DocumentStudioProps {
  lang: Language;
  initialMode?: StudioToolMode;
  initialImageUrl?: string;
  initialFilename?: string;
  onClose: () => void;
  onExportReady: (
    file: File,
    recommendedOptions?: {
      colorMode?: ColorMode;
      paperSize?: PaperSize;
    }
  ) => Promise<void>;
}

type DragHandle = 'move' | 'nw' | 'ne' | 'sw' | 'se' | null;

const ASPECT_PRESETS: Array<{ id: string; label: string; ratio: number | null }> = [
  { id: 'free', label: 'Free', ratio: null },
  { id: '1:1', label: '1:1', ratio: 1 },
  { id: 'passport', label: '35×45 mm', ratio: 35 / 45 },
  { id: 'idcard', label: 'ID Card', ratio: 85.6 / 54 },
  { id: 'a4', label: 'A4', ratio: 210 / 297 },
];

export const DocumentStudio: React.FC<DocumentStudioProps> = ({
  lang,
  initialMode = 'crop',
  initialImageUrl,
  initialFilename,
  onClose,
  onExportReady,
}) => {
  const [mode, setMode] = useState<StudioToolMode>(initialMode);
  const [busyMsg, setBusyMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Shared Cropper State (used by Crop tab AND inline when cropping Passport / ID card slots)
  const [cropTarget, setCropTarget] = useState<'main' | 'passport' | 'idFront' | 'idBack'>('main');
  const [cropModalOpen, setCropModalOpen] = useState(false);
  const [rawCropSrc, setRawCropSrc] = useState<string>(initialImageUrl || '');
  const [cropRect, setCropRect] = useState<CropRectNormalized>({ x: 0.05, y: 0.05, w: 0.9, h: 0.9 });
  const [aspectId, setAspectId] = useState<string>(
    initialMode === 'passport' ? 'passport' : initialMode === 'idcard' ? 'idcard' : 'free'
  );
  const [rotateDeg, setRotateDeg] = useState(0);
  const [flipH, setFlipH] = useState(false);
  const [brightness, setBrightness] = useState(100);
  const [contrast, setContrast] = useState(100);
  const [bwEnhance, setBwEnhance] = useState(false);
  const [croppedMainUrl, setCroppedMainUrl] = useState<string>(initialImageUrl || '');

  // Dragging refs for visual crop box
  const cropStageRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    handle: DragHandle;
    startX: number;
    startY: number;
    startRect: CropRectNormalized;
  }>({
    handle: null,
    startX: 0,
    startY: 0,
    startRect: { x: 0, y: 0, w: 1, h: 1 },
  });

  // Passport Studio State
  const [passportPhotoUrl, setPassportPhotoUrl] = useState<string>(initialImageUrl || '');
  const [passportPaper, setPassportPaper] = useState<'A4' | 'Photo_4x6'>('A4');
  const [passportSize, setPassportSize] = useState<'35x45' | '25x30' | '51x51'>('35x45');
  const [passportCopies, setPassportCopies] = useState<number>(8);
  const [passportBorder, setPassportBorder] = useState(true);
  const [passportPreviewUrls, setPassportPreviewUrls] = useState<string[]>([]);

  // A4 Multi-Image Grid State
  const [gridImages, setGridImages] = useState<Array<{ id: string; url: string; name: string }>>(() =>
    initialImageUrl
      ? [{ id: 'init-1', url: initialImageUrl, name: initialFilename || 'photo.jpg' }]
      : []
  );
  const [gridPerPage, setGridPerPage] = useState<1 | 2 | 4 | 6 | 8 | 9 | 12 | 16>(4);
  const [gridOrient, setGridOrient] = useState<'portrait' | 'landscape'>('portrait');
  const [gridFit, setGridFit] = useState<'contain' | 'cover'>('contain');
  const [gridBorder, setGridBorder] = useState(true);
  const [gridGapMm, setGridGapMm] = useState(4);
  const [gridPreviewUrls, setGridPreviewUrls] = useState<string[]>([]);

  // ID Card (Front + Back 1 Page) State
  const [idFrontUrl, setIdFrontUrl] = useState<string | null>(initialImageUrl || null);
  const [idBackUrl, setIdBackUrl] = useState<string | null>(null);
  const [idLayout, setIdLayout] = useState<'stacked' | 'side_by_side'>('stacked');
  const [idScale, setIdScale] = useState<'standard' | 'large'>('standard');
  const [idBorder, setIdBorder] = useState(true);
  const [idPreviewUrl, setIdPreviewUrl] = useState<string>('');

  // PDF Page Picker (for extracting images/ID card from normal OR locked PDFs!)
  const [pdfPageChoices, setPdfPageChoices] = useState<string[]>([]);
  const [pdfPickerTarget, setPdfPickerTarget] = useState<'main' | 'passport' | 'idFront' | 'idBack' | 'grid'>('idFront');

  // Password-Protected PDF Unlock State
  const [lockedPdfFile, setLockedPdfFile] = useState<File | null>(null);
  const [pdfNeedsPwd, setPdfNeedsPwd] = useState(false);
  const [pdfPassword, setPdfPassword] = useState('');
  const [showPdfPwd, setShowPdfPwd] = useState(false);
  const [pdfUnlockProgress, setPdfUnlockProgress] = useState('');
  const [unlockedReadyFile, setUnlockedReadyFile] = useState<File | null>(null);
  const [unlockedPageCount, setUnlockedPageCount] = useState(0);

  const openCropperWithImage = useCallback(
    (url: string, target: 'main' | 'passport' | 'idFront' | 'idBack', preferredAspect: string) => {
      setCropTarget(target);
      setRawCropSrc(url);
      setAspectId(preferredAspect);
      setRotateDeg(0);
      setFlipH(false);
      setBrightness(100);
      setContrast(100);
      setBwEnhance(false);
      setCropRect({ x: 0.06, y: 0.06, w: 0.88, h: 0.88 });
      if (target !== 'main') {
        setCropModalOpen(true);
      }
    },
    []
  );

  async function handlePickedSourceFile(
    file: File,
    destination: 'main' | 'passport' | 'idFront' | 'idBack' | 'grid' | 'unlock'
  ) {
    setErrorMsg('');
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    if (isPdf) {
      setBusyMsg(lang === 'hi' ? 'PDF जांचा जा रहा है...' : 'Inspecting PDF...');
      try {
        const info = await inspectPdfProtection(file);
        if (info.needsPassword) {
          setLockedPdfFile(file);
          setPdfNeedsPwd(true);
          setPdfPassword('');
          setUnlockedReadyFile(null);
          setPdfPickerTarget(destination === 'unlock' ? 'idFront' : destination);
          if (destination !== 'unlock') {
            setMode('unlock');
          }
          setBusyMsg('');
          return;
        }
        if (destination === 'unlock') {
          setUnlockedReadyFile(file);
          setUnlockedPageCount(info.pageCount);
          setLockedPdfFile(file);
          setPdfNeedsPwd(false);
          setBusyMsg('');
          return;
        }
        setBusyMsg(lang === 'hi' ? 'PDF पेज लोड हो रहे हैं...' : 'Rendering PDF pages...');
        const pageImgs = await renderPdfPagesAsImages(file, undefined, 6);
        setBusyMsg('');
        if (pageImgs.length === 1) {
          if (destination === 'grid') {
            setGridImages((prev) => [
              ...prev,
              { id: `${Date.now()}-${Math.random()}`, url: pageImgs[0], name: file.name },
            ]);
          } else {
            const asp =
              destination === 'passport' ? 'passport' : destination === 'main' ? 'free' : 'idcard';
            openCropperWithImage(pageImgs[0], destination, asp);
          }
        } else if (pageImgs.length > 1) {
          setPdfPickerTarget(destination);
          setPdfPageChoices(pageImgs);
        }
      } catch (err) {
        setBusyMsg('');
        setErrorMsg(
          err instanceof Error
            ? err.message
            : lang === 'hi'
            ? 'PDF पढ़ा नहीं जा सका।'
            : 'Unable to read PDF file.'
        );
      }
      return;
    }

    if (!file.type.startsWith('image/')) {
      setErrorMsg(
        lang === 'hi'
          ? 'कृपया इमेज (JPG, PNG, WEBP) या PDF चुनें।'
          : 'Please choose an image (JPG, PNG, WEBP) or PDF file.'
      );
      return;
    }

    const dataUrl = await readFileAsDataUrl(file);
    if (destination === 'grid') {
      setGridImages((prev) => [
        ...prev,
        { id: `${Date.now()}-${Math.random()}`, url: dataUrl, name: file.name },
      ]);
      return;
    }
    if (destination === 'passport') {
      setPassportPhotoUrl(dataUrl);
      openCropperWithImage(dataUrl, 'passport', 'passport');
      return;
    }
    if (destination === 'idFront') {
      setIdFrontUrl(dataUrl);
      openCropperWithImage(dataUrl, 'idFront', 'idcard');
      return;
    }
    if (destination === 'idBack') {
      setIdBackUrl(dataUrl);
      openCropperWithImage(dataUrl, 'idBack', 'idcard');
      return;
    }
    setCroppedMainUrl(dataUrl);
    openCropperWithImage(dataUrl, 'main', 'free');
  }

  // Handle mouse / touch dragging for visual crop box
  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const ds = dragStateRef.current;
      if (!ds.handle || !cropStageRef.current) return;
      const bounds = cropStageRef.current.getBoundingClientRect();
      if (bounds.width <= 0 || bounds.height <= 0) return;

      const dx = (e.clientX - ds.startX) / bounds.width;
      const dy = (e.clientY - ds.startY) / bounds.height;
      const s = ds.startRect;
      const minSize = 0.08;
      let next: CropRectNormalized = { ...s };

      if (ds.handle === 'move') {
        next.x = Math.max(0, Math.min(1 - s.w, s.x + dx));
        next.y = Math.max(0, Math.min(1 - s.h, s.y + dy));
      } else if (ds.handle === 'nw') {
        const nx = Math.max(0, Math.min(s.x + s.w - minSize, s.x + dx));
        const ny = Math.max(0, Math.min(s.y + s.h - minSize, s.y + dy));
        next = { x: nx, y: ny, w: s.x + s.w - nx, h: s.y + s.h - ny };
      } else if (ds.handle === 'ne') {
        const ny = Math.max(0, Math.min(s.y + s.h - minSize, s.y + dy));
        const nw = Math.max(minSize, Math.min(1 - s.x, s.w + dx));
        next = { x: s.x, y: ny, w: nw, h: s.y + s.h - ny };
      } else if (ds.handle === 'sw') {
        const nx = Math.max(0, Math.min(s.x + s.w - minSize, s.x + dx));
        const nh = Math.max(minSize, Math.min(1 - s.y, s.h + dy));
        next = { x: nx, y: s.y, w: s.x + s.w - nx, h: nh };
      } else if (ds.handle === 'se') {
        const nw = Math.max(minSize, Math.min(1 - s.x, s.w + dx));
        const nh = Math.max(minSize, Math.min(1 - s.y, s.h + dy));
        next = { x: s.x, y: s.y, w: nw, h: nh };
      }

      setCropRect(next);
    };

    const onPointerUp = () => {
      dragStateRef.current.handle = null;
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  function applyAspectPreset(presetId: string) {
    setAspectId(presetId);
    const preset = ASPECT_PRESETS.find((p) => p.id === presetId);
    if (!preset || !preset.ratio || !cropStageRef.current) return;
    const rect = cropStageRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    // Target ratio in visual pixel coordinates -> normalized ratio
    const stageRatio = rect.width / rect.height;
    const normRatio = preset.ratio / stageRatio;
    let w = cropRect.w;
    let h = w / normRatio;
    if (h > 0.88) {
      h = 0.88;
      w = h * normRatio;
    }
    if (w > 0.88) {
      w = 0.88;
      h = w / normRatio;
    }
    const x = Math.max(0, Math.min(1 - w, cropRect.x + (cropRect.w - w) / 2));
    const y = Math.max(0, Math.min(1 - h, cropRect.y + (cropRect.h - h) / 2));
    setCropRect({ x, y, w, h });
  }

  async function commitCurrentCrop(): Promise<string | null> {
    if (!rawCropSrc) return null;
    setBusyMsg(lang === 'hi' ? 'क्रॉप लागू हो रहा है...' : 'Applying crop...');
    try {
      const outUrl = await renderTransformedImageDataUrl(rawCropSrc, {
        crop: cropRect,
        rotateDeg,
        flipH,
        brightness,
        contrast,
        bwEnhance,
      });
      if (cropTarget === 'passport') {
        setPassportPhotoUrl(outUrl);
        setCropModalOpen(false);
      } else if (cropTarget === 'idFront') {
        setIdFrontUrl(outUrl);
        setCropModalOpen(false);
      } else if (cropTarget === 'idBack') {
        setIdBackUrl(outUrl);
        setCropModalOpen(false);
      } else {
        setCroppedMainUrl(outUrl);
      }
      return outUrl;
    } catch {
      setErrorMsg(lang === 'hi' ? 'इमेज प्रोसेस नहीं हो सकी।' : 'Could not process image.');
      return null;
    } finally {
      setBusyMsg('');
    }
  }

  // Live Preview: Passport Sheet
  useEffect(() => {
    if (mode !== 'passport' || !passportPhotoUrl) {
      setPassportPreviewUrls([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const { canvases } = await renderPassportSheetCanvases(
          {
            photoDataUrl: passportPhotoUrl,
            paper: passportPaper,
            sizePreset: passportSize,
            copies: passportCopies,
            showBorder: passportBorder,
            gapMm: 3,
          },
          100
        );
        if (!cancelled) {
          setPassportPreviewUrls(canvases.map((c) => c.toDataURL('image/jpeg', 0.82)));
        }
      } catch {
        // Ignore transient preview error
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mode, passportPhotoUrl, passportPaper, passportSize, passportCopies, passportBorder]);

  // Live Preview: A4 Multi-Image Grid
  useEffect(() => {
    if (mode !== 'a4grid' || gridImages.length === 0) {
      setGridPreviewUrls([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const { canvases } = await renderA4GridCanvases(
          {
            imageDataUrls: gridImages.map((g) => g.url),
            perPage: gridPerPage,
            orientation: gridOrient,
            fitMode: gridFit,
            showBorder: gridBorder,
            gapMm: gridGapMm,
          },
          90
        );
        if (!cancelled) {
          setGridPreviewUrls(canvases.map((c) => c.toDataURL('image/jpeg', 0.82)));
        }
      } catch {
        // Ignore transient preview error
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mode, gridImages, gridPerPage, gridOrient, gridFit, gridBorder, gridGapMm]);

  // Live Preview: ID Card Front + Back 1 Page
  useEffect(() => {
    if (mode !== 'idcard' || (!idFrontUrl && !idBackUrl)) {
      setIdPreviewUrl('');
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const { canvas } = await renderIdCardA4Canvas(
          {
            frontDataUrl: idFrontUrl,
            backDataUrl: idBackUrl,
            layout: idLayout,
            cardScale: idScale,
            showCutBorder: idBorder,
          },
          100
        );
        if (!cancelled) {
          setIdPreviewUrl(canvas.toDataURL('image/jpeg', 0.85));
        }
      } catch {
        // Ignore transient preview error
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mode, idFrontUrl, idBackUrl, idLayout, idScale, idBorder]);

  async function handleExportMainCropToPrint() {
    const outUrl = await commitCurrentCrop();
    if (!outUrl) return;
    setBusyMsg(lang === 'hi' ? 'प्रिंट फाइल तैयार हो रही है...' : 'Preparing print file...');
    try {
      const res = await fetch(outUrl);
      const blob = await res.blob();
      const file = new File([blob], 'edited-document.jpg', { type: 'image/jpeg' });
      await onExportReady(file, { colorMode: bwEnhance ? 'bw' : 'color', paperSize: 'A4' });
    } finally {
      setBusyMsg('');
    }
  }

  async function handleExportPassportPdf() {
    if (!passportPhotoUrl) return;
    setBusyMsg(lang === 'hi' ? 'पासपोर्ट फोटो शीट बन रही है...' : 'Generating passport photo PDF...');
    setErrorMsg('');
    try {
      const { canvases, pagePt } = await renderPassportSheetCanvases(
        {
          photoDataUrl: passportPhotoUrl,
          paper: passportPaper,
          sizePreset: passportSize,
          copies: passportCopies,
          showBorder: passportBorder,
          gapMm: 3,
        },
        240
      );
      const file = await buildMultiPagePdfFromCanvases(
        canvases,
        pagePt[0],
        pagePt[1],
        `passport-photos-${passportCopies}x.pdf`
      );
      await onExportReady(file, { colorMode: 'color', paperSize: passportPaper });
    } catch {
      setErrorMsg(lang === 'hi' ? 'पासपोर्ट शीट बनाने में त्रुटि आई।' : 'Failed to create passport sheet.');
    } finally {
      setBusyMsg('');
    }
  }

  async function handleExportA4GridPdf() {
    if (gridImages.length === 0) return;
    setBusyMsg(lang === 'hi' ? 'A4 मल्टी-इमेज PDF बन रहा है...' : 'Building A4 multi-image PDF...');
    setErrorMsg('');
    try {
      const { canvases, pagePt } = await renderA4GridCanvases(
        {
          imageDataUrls: gridImages.map((g) => g.url),
          perPage: gridPerPage,
          orientation: gridOrient,
          fitMode: gridFit,
          showBorder: gridBorder,
          gapMm: gridGapMm,
        },
        210
      );
      const file = await buildMultiPagePdfFromCanvases(
        canvases,
        pagePt[0],
        pagePt[1],
        `a4-grid-${gridPerPage}-per-page.pdf`
      );
      await onExportReady(file, { paperSize: 'A4' });
    } catch {
      setErrorMsg(lang === 'hi' ? 'A4 ग्रिड PDF बनाने में त्रुटि आई।' : 'Failed to build A4 grid PDF.');
    } finally {
      setBusyMsg('');
    }
  }

  async function handleExportIdCardPdf() {
    if (!idFrontUrl && !idBackUrl) return;
    setBusyMsg(lang === 'hi' ? '1-पेज ID कार्ड PDF बन रहा है...' : 'Creating 1-page ID Card PDF...');
    setErrorMsg('');
    try {
      const { canvas, pagePt } = await renderIdCardA4Canvas(
        {
          frontDataUrl: idFrontUrl,
          backDataUrl: idBackUrl,
          layout: idLayout,
          cardScale: idScale,
          showCutBorder: idBorder,
        },
        240
      );
      const file = await buildMultiPagePdfFromCanvases(
        [canvas],
        pagePt[0],
        pagePt[1],
        'id-card-front-back-A4.pdf'
      );
      await onExportReady(file, { colorMode: 'color', paperSize: 'A4' });
    } catch {
      setErrorMsg(lang === 'hi' ? 'ID कार्ड PDF बनाने में त्रुटि आई।' : 'Failed to create ID card PDF.');
    } finally {
      setBusyMsg('');
    }
  }

  async function handleUnlockPdfSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!lockedPdfFile) return;
    if (!pdfPassword) {
      setErrorMsg(lang === 'hi' ? 'कृपया PDF का पासवर्ड दर्ज करें।' : 'Please enter the PDF password.');
      return;
    }
    setErrorMsg('');
    setBusyMsg(lang === 'hi' ? 'पासवर्ड जांचा जा रहा है...' : 'Verifying password...');
    try {
      const check = await inspectPdfProtection(lockedPdfFile, pdfPassword);
      if (check.needsPassword) {
        setBusyMsg('');
        setErrorMsg(
          lang === 'hi'
            ? 'गलत पासवर्ड! कृपया सही पासवर्ड डालें (उदा. e-Aadhaar में नाम के पहले 4 अक्षर CAPITAL + जन्म वर्ष)।'
            : 'Incorrect PDF password. Please check and try again (e.g. e-Aadhaar: 4 CAPITAL letters of name + birth year).'
        );
        return;
      }

      const unlocked = await unlockPdfToFile(lockedPdfFile, pdfPassword, (cur, tot) => {
        setPdfUnlockProgress(
          lang === 'hi' ? `पेज अनलॉक हो रहा है ${cur} / ${tot}...` : `Unlocking page ${cur} of ${tot}...`
        );
      });
      setPdfUnlockProgress('');
      setBusyMsg('');
      setUnlockedReadyFile(unlocked);
      setUnlockedPageCount(check.pageCount);
      setPdfNeedsPwd(false);
    } catch {
      setBusyMsg('');
      setPdfUnlockProgress('');
      setErrorMsg(lang === 'hi' ? 'PDF अनलॉक नहीं हो सका।' : 'Could not unlock PDF.');
    }
  }

  async function sendUnlockedPdfToIdCardCropper() {
    if (!unlockedReadyFile) return;
    setBusyMsg(lang === 'hi' ? 'अनलॉक पेज लोड हो रहे हैं...' : 'Loading unlocked PDF pages...');
    try {
      const imgs = await renderPdfPagesAsImages(unlockedReadyFile, undefined, 6);
      setBusyMsg('');
      setMode('idcard');
      if (imgs.length === 1) {
        openCropperWithImage(imgs[0], 'idFront', 'idcard');
      } else if (imgs.length > 1) {
        setPdfPickerTarget('idFront');
        setPdfPageChoices(imgs);
      }
    } catch {
      setBusyMsg('');
      setErrorMsg(lang === 'hi' ? 'पेज लोड नहीं हो सके।' : 'Could not render unlocked pages.');
    }
  }

  const tabs: Array<{ id: StudioToolMode; label: string; icon: React.ReactNode }> = [
    {
      id: 'crop',
      label: lang === 'hi' ? 'फोटो क्रॉप / एडिट' : 'Crop & Edit',
      icon: <Crop className="w-4 h-4" />,
    },
    {
      id: 'passport',
      label: lang === 'hi' ? 'पासपोर्ट फोटो' : 'Passport Photo',
      icon: <UserSquare2 className="w-4 h-4" />,
    },
    {
      id: 'a4grid',
      label: lang === 'hi' ? 'A4 में कई इमेज' : 'Images per A4',
      icon: <Grid2x2 className="w-4 h-4" />,
    },
    {
      id: 'idcard',
      label: lang === 'hi' ? 'ID कार्ड (1 पेज)' : 'ID Card (1 Page)',
      icon: <IdCard className="w-4 h-4" />,
    },
    {
      id: 'unlock',
      label: lang === 'hi' ? 'पासवर्ड PDF खोलें' : 'Unlock PDF',
      icon: <FileKey2 className="w-4 h-4" />,
    },
  ];

  const renderInteractiveCropper = (showSendShortcuts: boolean) => (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      <div className="lg:col-span-7 space-y-3">
        {!rawCropSrc ? (
          <label className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 p-10 text-center cursor-pointer hover:border-blue-500">
            <input
              type="file"
              accept="image/*,.pdf"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handlePickedSourceFile(f, cropTarget);
              }}
            />
            <ImagePlus className="w-9 h-9 text-blue-600 mb-2" />
            <p className="text-sm font-semibold text-slate-900">
              {lang === 'hi' ? 'क्रॉप करने के लिए फोटो या PDF चुनें' : 'Select Image or PDF to Crop & Edit'}
            </p>
            <p className="mt-1 text-xs text-slate-500">JPG, PNG, WEBP, PDF</p>
          </label>
        ) : (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
              <span>
                {lang === 'hi'
                  ? 'कोनों या बॉक्स को खींचकर मनचाहा हिस्सा चुनें'
                  : 'Drag box or corner handles to select area'}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCropRect({ x: 0, y: 0, w: 1, h: 1 })}
                  className="text-blue-700 font-semibold hover:underline cursor-pointer"
                >
                  {lang === 'hi' ? 'पूरा पेज चुनें' : 'Full Image'}
                </button>
                <label className="text-slate-700 font-semibold cursor-pointer hover:underline">
                  <input
                    type="file"
                    accept="image/*,.pdf"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handlePickedSourceFile(f, cropTarget);
                    }}
                  />
                  {lang === 'hi' ? 'फ़ाइल बदलें' : 'Change File'}
                </label>
              </div>
            </div>

            <div className="rounded-xl bg-slate-900 p-3 flex items-center justify-center overflow-hidden select-none">
              <div
                ref={cropStageRef}
                className="relative inline-block max-w-full max-h-[380px] overflow-hidden touch-none"
              >
                <img
                  src={rawCropSrc}
                  alt="Crop source"
                  draggable={false}
                  style={{
                    transform: `rotate(${rotateDeg}deg) scaleX(${flipH ? -1 : 1})`,
                    filter: `brightness(${brightness}%) contrast(${contrast}%) grayscale(${bwEnhance ? 100 : 0}%)`,
                  }}
                  className="block max-h-[360px] w-auto object-contain pointer-events-none select-none"
                />
                {/* Dimmed overlay outside crop rect via box-shadow */}
                <div
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    dragStateRef.current = {
                      handle: 'move',
                      startX: e.clientX,
                      startY: e.clientY,
                      startRect: { ...cropRect },
                    };
                  }}
                  style={{
                    left: `${cropRect.x * 100}%`,
                    top: `${cropRect.y * 100}%`,
                    width: `${cropRect.w * 100}%`,
                    height: `${cropRect.h * 100}%`,
                    boxShadow: '0 0 0 9999px rgba(15, 23, 42, 0.58)',
                  }}
                  className="absolute border-2 border-white cursor-move touch-none"
                >
                  {/* Grid thirds guides */}
                  <div className="absolute inset-0 pointer-events-none grid grid-cols-3 grid-rows-3">
                    <div className="border-r border-b border-white/25" />
                    <div className="border-r border-b border-white/25" />
                    <div className="border-b border-white/25" />
                    <div className="border-r border-b border-white/25" />
                    <div className="border-r border-b border-white/25" />
                    <div className="border-b border-white/25" />
                    <div className="border-r border-white/25" />
                    <div className="border-r border-white/25" />
                    <div />
                  </div>

                  {/* 4 corner resize handles */}
                  {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => {
                    const posCls =
                      corner === 'nw'
                        ? '-left-2 -top-2 cursor-nwse-resize'
                        : corner === 'ne'
                        ? '-right-2 -top-2 cursor-nesw-resize'
                        : corner === 'sw'
                        ? '-left-2 -bottom-2 cursor-nesw-resize'
                        : '-right-2 -bottom-2 cursor-nwse-resize';
                    return (
                      <div
                        key={corner}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          dragStateRef.current = {
                            handle: corner,
                            startX: e.clientX,
                            startY: e.clientY,
                            startRect: { ...cropRect },
                          };
                        }}
                        className={`absolute w-4 h-4 rounded-sm bg-blue-600 border-2 border-white shadow-sm touch-none ${posCls}`}
                      />
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="lg:col-span-5 space-y-4">
        <div>
          <p className="text-xs font-semibold text-slate-700 mb-2">
            {lang === 'hi' ? 'क्रॉप अनुपात (Aspect Ratio)' : 'Crop Ratio'}
          </p>
          <div className="flex flex-wrap gap-1.5">
            {ASPECT_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyAspectPreset(p.id)}
                className={`min-h-[36px] rounded-lg border px-2.5 py-1 text-xs font-semibold cursor-pointer ${
                  aspectId === p.id
                    ? 'border-blue-600 bg-blue-50 text-blue-700'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={!rawCropSrc}
            onClick={() => setRotateDeg((d) => (d + 90) % 360)}
            className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer disabled:opacity-40"
          >
            <RotateCw className="w-3.5 h-3.5" />
            <span>{lang === 'hi' ? '90° घुमाएं' : 'Rotate 90°'}</span>
          </button>
          <button
            type="button"
            disabled={!rawCropSrc}
            onClick={() => setFlipH((f) => !f)}
            className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer disabled:opacity-40"
          >
            <FlipHorizontal className="w-3.5 h-3.5" />
            <span>{lang === 'hi' ? 'पलटें (Flip)' : 'Flip Horizontal'}</span>
          </button>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-3">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-800">
            <span className="inline-flex items-center gap-1.5">
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>{lang === 'hi' ? 'चमक / स्पष्टता (Document Clarity)' : 'Brightness & Contrast'}</span>
            </span>
            <button
              type="button"
              onClick={() => {
                setBrightness(100);
                setContrast(100);
                setBwEnhance(false);
              }}
              className="text-blue-700 hover:underline cursor-pointer"
            >
              Reset
            </button>
          </div>
          <div className="space-y-1">
            <div className="flex justify-between text-[11px] text-slate-600">
              <span>{lang === 'hi' ? 'चमक (Brightness)' : 'Brightness'}</span>
              <span className="font-mono tabular-nums">{brightness}%</span>
            </div>
            <input
              type="range"
              min={60}
              max={150}
              value={brightness}
              onChange={(e) => setBrightness(Number(e.target.value))}
              className="w-full"
            />
          </div>
          <div className="space-y-1">
            <div className="flex justify-between text-[11px] text-slate-600">
              <span>{lang === 'hi' ? 'कंट्रास्ट (Contrast)' : 'Contrast'}</span>
              <span className="font-mono tabular-nums">{contrast}%</span>
            </div>
            <input
              type="range"
              min={70}
              max={180}
              value={contrast}
              onChange={(e) => setContrast(Number(e.target.value))}
              className="w-full"
            />
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={bwEnhance}
              onChange={(e) => {
                const checked = e.target.checked;
                setBwEnhance(checked);
                if (checked) {
                  setContrast(125);
                  setBrightness(108);
                }
              }}
              className="h-4 w-4 rounded border-slate-300 text-blue-600"
            />
            <span>{lang === 'hi' ? 'साफ़ B&W डॉक्यूमेंट स्कैन मोड' : 'Crisp B&W Document Scan Filter'}</span>
          </label>
        </div>

        {rawCropSrc && (
          <div className="space-y-2 pt-1">
            {cropTarget === 'main' ? (
              <>
                <button
                  type="button"
                  disabled={Boolean(busyMsg)}
                  onClick={() => void handleExportMainCropToPrint()}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 cursor-pointer disabled:opacity-50"
                >
                  <Check className="w-4 h-4" />
                  <span>{lang === 'hi' ? 'क्रॉप सेव करें व प्रिंट के लिए अपलोड करें' : 'Save Crop & Upload for Print'}</span>
                </button>
                {showSendShortcuts && (
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        void (async () => {
                          const out = await commitCurrentCrop();
                          if (out) {
                            setPassportPhotoUrl(out);
                            setMode('passport');
                          }
                        })();
                      }}
                      className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                    >
                      {lang === 'hi' ? '→ पासपोर्ट फोटो बनाएं' : '→ Use in Passport'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void (async () => {
                          const out = await commitCurrentCrop();
                          if (out) {
                            setGridImages((prev) => [
                              ...prev,
                              { id: `${Date.now()}`, url: out, name: 'cropped.jpg' },
                            ]);
                            setMode('a4grid');
                          }
                        })();
                      }}
                      className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                    >
                      {lang === 'hi' ? '→ A4 ग्रिड में जोड़ें' : '→ Add to A4 Grid'}
                    </button>
                  </div>
                )}
              </>
            ) : (
              <button
                type="button"
                disabled={Boolean(busyMsg)}
                onClick={() => void commitCurrentCrop()}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 cursor-pointer disabled:opacity-50"
              >
                <Check className="w-4 h-4" />
                <span>{lang === 'hi' ? 'क्रॉप लागू करें' : 'Apply Cropped Image'}</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div className="w-full max-w-5xl rounded-2xl border border-slate-200 bg-white shadow-xl overflow-hidden my-auto">
        {/* Studio Header */}
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-4 sm:px-6 py-3.5">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900">
              {lang === 'hi'
                ? 'डॉक्यूमेंट और फोटो एडिट स्टूडियो'
                : 'Document & Photo Print Studio'}
            </h2>
            <p className="text-xs text-slate-500">
              {lang === 'hi'
                ? 'क्रॉप · पासपोर्ट फोटो · A4 मल्टी-इमेज · ID कार्ड (आगे-पीछे 1 पेज) · लॉक्ड PDF अनलॉक'
                : 'Crop · Passport Photos · Images per A4 · 1-Page ID Card · Password PDF Unlock'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-10 h-10 rounded-lg border border-slate-200 flex items-center justify-center text-slate-600 hover:bg-slate-100 cursor-pointer shrink-0"
            aria-label="Close studio"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Studio Mode Tabs */}
        <div className="border-b border-slate-200 bg-slate-50 px-4 sm:px-6 py-2 overflow-x-auto">
          <div className="inline-flex items-center gap-1.5">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setMode(tab.id);
                  if (tab.id === 'crop' && !rawCropSrc && croppedMainUrl) {
                    openCropperWithImage(croppedMainUrl, 'main', 'free');
                  }
                }}
                className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  mode === tab.id
                    ? 'bg-white text-blue-700 border border-slate-200 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Status / Error Bar */}
        {(errorMsg || busyMsg) && (
          <div className="px-4 sm:px-6 pt-3">
            {errorMsg && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800">
                {errorMsg}
              </div>
            )}
            {busyMsg && (
              <div className="rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-xs font-medium text-blue-800 flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>{busyMsg}</span>
              </div>
            )}
          </div>
        )}

        {/* Studio Body */}
        <div className="p-4 sm:p-6 max-h-[78vh] overflow-y-auto">
          {/* Sub-modal: Visual Cropper for Passport / ID Card Slots */}
          {cropModalOpen && (
            <div className="mb-6 rounded-xl border border-blue-200 bg-blue-50/40 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">
                  {cropTarget === 'passport'
                    ? lang === 'hi'
                      ? 'पासपोर्ट फोटो क्रॉप करें'
                      : 'Crop Passport Photo'
                    : cropTarget === 'idFront'
                    ? lang === 'hi'
                      ? 'ID कार्ड आगे का हिस्सा क्रॉप करें'
                      : 'Crop ID Card Front Side'
                    : lang === 'hi'
                    ? 'ID कार्ड पीछे का हिस्सा क्रॉप करें'
                    : 'Crop ID Card Back Side'}
                </h3>
                <button
                  type="button"
                  onClick={() => setCropModalOpen(false)}
                  className="text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  {lang === 'hi' ? 'बंद करें' : 'Cancel'}
                </button>
              </div>
              {renderInteractiveCropper(false)}
            </div>
          )}

          {/* Sub-modal: Pick Page from Multi-page PDF */}
          {pdfPageChoices.length > 0 && (
            <div className="mb-6 rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-slate-900">
                  {lang === 'hi'
                    ? 'PDF में से पेज चुनें जिसे क्रॉप करना है:'
                    : 'Choose which PDF page to crop:'}
                </p>
                <button
                  type="button"
                  onClick={() => setPdfPageChoices([])}
                  className="text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  {lang === 'hi' ? 'हटाएं' : 'Dismiss'}
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3">
                {pdfPageChoices.map((imgUrl, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      setPdfPageChoices([]);
                      if (pdfPickerTarget === 'grid') {
                        setGridImages((prev) => [
                          ...prev,
                          { id: `${Date.now()}-${idx}`, url: imgUrl, name: `page-${idx + 1}.jpg` },
                        ]);
                      } else {
                        const asp =
                          pdfPickerTarget === 'passport'
                            ? 'passport'
                            : pdfPickerTarget === 'main'
                            ? 'free'
                            : 'idcard';
                        openCropperWithImage(imgUrl, pdfPickerTarget, asp);
                      }
                    }}
                    className="rounded-lg border border-slate-200 bg-white p-1.5 hover:border-blue-600 cursor-pointer text-center"
                  >
                    <img src={imgUrl} alt={`Page ${idx + 1}`} className="w-full h-24 object-contain" />
                    <span className="mt-1 block text-[11px] font-semibold text-slate-700">
                      Page {idx + 1}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* TAB 1: CROP & EDIT */}
          {mode === 'crop' && renderInteractiveCropper(true)}

          {/* TAB 2: PASSPORT SIZE PHOTO MAKER */}
          {mode === 'passport' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-5 space-y-4">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex items-center gap-4">
                  <div className="w-20 h-24 rounded-lg border border-slate-200 bg-white overflow-hidden flex items-center justify-center shrink-0">
                    {passportPhotoUrl ? (
                      <img src={passportPhotoUrl} alt="Passport face" className="w-full h-full object-cover" />
                    ) : (
                      <UserSquare2 className="w-8 h-8 text-slate-300" />
                    )}
                  </div>
                  <div className="space-y-2 flex-1">
                    <label className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      <span>
                        {passportPhotoUrl
                          ? lang === 'hi'
                            ? 'नई फोटो चुनें'
                            : 'Change Photo'
                          : lang === 'hi'
                          ? 'फोटो अपलोड करें'
                          : 'Upload Photo'}
                      </span>
                      <input
                        type="file"
                        accept="image/*,.pdf"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handlePickedSourceFile(f, 'passport');
                        }}
                      />
                    </label>
                    {passportPhotoUrl && (
                      <button
                        type="button"
                        onClick={() => openCropperWithImage(passportPhotoUrl, 'passport', 'passport')}
                        className="block text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
                      >
                        <Scissors className="w-3.5 h-3.5 inline mr-1" />
                        {lang === 'hi' ? 'फोटो क्रॉप / लाइट सेट करें' : 'Crop & Adjust Face'}
                      </button>
                    )}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    {lang === 'hi' ? 'पासपोर्ट साइज़ चुनें' : 'Photo Size Preset'}
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { id: '35x45' as const, label: '35×45 mm', sub: 'India / Visa' },
                      { id: '25x30' as const, label: '25×30 mm', sub: 'Stamp Size' },
                      { id: '51x51' as const, label: '2×2 Inch', sub: 'US / OCI' },
                    ].map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setPassportSize(s.id)}
                        className={`rounded-lg border px-2 py-2 text-center cursor-pointer ${
                          passportSize === s.id
                            ? 'border-blue-600 bg-blue-50 text-blue-800'
                            : 'border-slate-200 bg-white text-slate-700'
                        }`}
                      >
                        <span className="block text-xs font-bold">{s.label}</span>
                        <span className="block text-[10px] text-slate-500">{s.sub}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      {lang === 'hi' ? 'शीट पेपर' : 'Sheet Paper'}
                    </label>
                    <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                      {(['A4', 'Photo_4x6'] as const).map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setPassportPaper(p)}
                          className={`min-h-[36px] rounded-md text-xs font-semibold cursor-pointer ${
                            passportPaper === p ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                          }`}
                        >
                          {p === 'A4' ? 'A4' : '4×6'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      {lang === 'hi' ? 'फोटो संख्या (Copies)' : 'Photo Copies'}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={60}
                      value={passportCopies}
                      onChange={(e) => setPassportCopies(Math.max(1, Math.min(60, Number(e.target.value) || 1)))}
                      className="w-full min-h-[40px] rounded-lg border border-slate-300 px-3 text-sm font-mono font-semibold text-slate-900"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {[4, 6, 8, 12, 16, 20, 24, 30, 36].map((cnt) => (
                    <button
                      key={cnt}
                      type="button"
                      onClick={() => setPassportCopies(cnt)}
                      className={`min-h-[32px] rounded-md border px-2.5 text-xs font-mono font-semibold cursor-pointer ${
                        passportCopies === cnt
                          ? 'border-blue-600 bg-blue-50 text-blue-700'
                          : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      {cnt}
                    </button>
                  ))}
                </div>

                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={passportBorder}
                    onChange={(e) => setPassportBorder(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                  <span>{lang === 'hi' ? 'काटने के लिए बॉर्डर लाइन (Cut Border)' : 'Add Thin Cut Border'}</span>
                </label>

                <button
                  type="button"
                  disabled={!passportPhotoUrl || Boolean(busyMsg)}
                  onClick={() => void handleExportPassportPdf()}
                  className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 cursor-pointer disabled:opacity-50"
                >
                  <Check className="w-4 h-4" />
                  <span>
                    {lang === 'hi'
                      ? `${passportCopies} पासपोर्ट फोटो शीट प्रिंट करें (${passportPaper.replace('_', ' ')})`
                      : `Create & Print ${passportCopies} Passport Photos`}
                  </span>
                </button>
              </div>

              <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-slate-100 p-4">
                <div className="flex items-center justify-between text-xs text-slate-600 mb-3">
                  <span className="font-semibold text-slate-800">
                    {lang === 'hi' ? 'लाइव शीट प्रीव्यू' : 'Live Sheet Preview'}
                  </span>
                  <span className="font-mono tabular-nums">
                    {passportPreviewUrls.length || 1} {lang === 'hi' ? 'पेज' : 'sheet(s)'}
                  </span>
                </div>
                {passportPreviewUrls.length > 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[420px] overflow-y-auto">
                    {passportPreviewUrls.map((u, idx) => (
                      <div key={idx} className="bg-white rounded-lg border border-slate-200 p-2 shadow-xs">
                        <img src={u} alt={`Passport sheet ${idx + 1}`} className="w-full h-auto" />
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="py-16 text-center text-xs text-slate-500">
                    {lang === 'hi'
                      ? 'प्रीव्यू देखने के लिए पहले फोटो चुनें।'
                      : 'Upload a photo to preview passport layout.'}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: IMAGES PER A4 PAGE GRID */}
          {mode === 'a4grid' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer">
                    <Plus className="w-4 h-4" />
                    <span>{lang === 'hi' ? 'इमेज जोड़ें (1 या अधिक)' : 'Add Images / PDF'}</span>
                    <input
                      type="file"
                      accept="image/*,.pdf"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        const files = Array.from(e.target.files || []);
                        void (async () => {
                          for (const f of files) {
                            await handlePickedSourceFile(f, 'grid');
                          }
                        })();
                      }}
                    />
                  </label>
                  {gridImages.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setGridImages([])}
                      className="text-xs font-semibold text-red-700 hover:underline cursor-pointer"
                    >
                      {lang === 'hi' ? 'सभी हटाएं' : 'Clear All'}
                    </button>
                  )}
                </div>

                {gridImages.length > 0 && (
                  <div className="max-h-40 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">
                    {gridImages.map((item, idx) => (
                      <div key={item.id} className="flex items-center justify-between gap-2 p-2 text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <img src={item.url} alt="" className="w-9 h-9 rounded object-cover border border-slate-200" />
                          <span className="truncate text-slate-800 font-medium">
                            {idx + 1}. {item.name}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              setGridImages((prev) => [
                                ...prev,
                                { ...item, id: `${Date.now()}-${Math.random()}` },
                              ])
                            }
                            className="rounded border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                            title="Duplicate"
                          >
                            +1
                          </button>
                          <button
                            type="button"
                            onClick={() => setGridImages((prev) => prev.filter((g) => g.id !== item.id))}
                            className="p-1 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                            aria-label="Remove image"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    {lang === 'hi' ? '1 A4 पेज में कितनी इमेज प्रिंट हों?' : 'Images per A4 Page'}
                  </label>
                  <div className="grid grid-cols-4 gap-2">
                    {([1, 2, 4, 6, 8, 9, 12, 16] as const).map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setGridPerPage(n)}
                        className={`min-h-[38px] rounded-lg border font-mono text-xs font-bold cursor-pointer ${
                          gridPerPage === n
                            ? 'border-blue-600 bg-blue-50 text-blue-700'
                            : 'border-slate-200 bg-white text-slate-700'
                        }`}
                      >
                        {n} / A4
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {lang === 'hi' ? 'पेज दिशा' : 'Page Orientation'}
                    </label>
                    <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                      {(['portrait', 'landscape'] as const).map((o) => (
                        <button
                          key={o}
                          type="button"
                          onClick={() => setGridOrient(o)}
                          className={`min-h-[34px] rounded-md text-xs font-semibold cursor-pointer ${
                            gridOrient === o ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                          }`}
                        >
                          {o === 'portrait' ? 'Portrait' : 'Landscape'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {lang === 'hi' ? 'फिट मोड' : 'Image Fit'}
                    </label>
                    <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                      {(['contain', 'cover'] as const).map((f) => (
                        <button
                          key={f}
                          type="button"
                          onClick={() => setGridFit(f)}
                          className={`min-h-[34px] rounded-md text-xs font-semibold cursor-pointer ${
                            gridFit === f ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                          }`}
                        >
                          {f === 'contain' ? 'Full' : 'Fill'}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-4">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={gridBorder}
                      onChange={(e) => setGridBorder(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-blue-600"
                    />
                    <span>{lang === 'hi' ? 'बॉर्डर लाइन दिखाएं' : 'Thin Frame Border'}</span>
                  </label>
                  <div className="flex items-center gap-2 text-xs text-slate-600">
                    <span>Gap:</span>
                    <input
                      type="number"
                      min={0}
                      max={15}
                      value={gridGapMm}
                      onChange={(e) => setGridGapMm(Math.max(0, Math.min(15, Number(e.target.value) || 0)))}
                      className="w-16 rounded border border-slate-300 px-2 py-1 font-mono text-xs"
                    />
                    <span>mm</span>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={gridImages.length === 0 || Boolean(busyMsg)}
                  onClick={() => void handleExportA4GridPdf()}
                  className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 cursor-pointer disabled:opacity-50"
                >
                  <Check className="w-4 h-4" />
                  <span>
                    {lang === 'hi'
                      ? `${Math.max(1, Math.ceil(gridImages.length / gridPerPage))} A4 पेज प्रिंट के लिए अपलोड करें`
                      : `Export & Print ${Math.max(1, Math.ceil(gridImages.length / gridPerPage))} A4 Page(s)`}
                  </span>
                </button>
              </div>

              <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-slate-100 p-4">
                <div className="flex items-center justify-between text-xs text-slate-600 mb-3">
                  <span className="font-semibold text-slate-800">
                    {lang === 'hi' ? 'A4 पेज लाइव प्रीव्यू' : 'A4 Sheet Live Preview'}
                  </span>
                  <span className="font-mono tabular-nums">
                    {gridImages.length} images → {Math.max(1, Math.ceil(gridImages.length / gridPerPage))} A4 page(s)
                  </span>
                </div>
                {gridPreviewUrls.length > 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[420px] overflow-y-auto">
                    {gridPreviewUrls.map((u, idx) => (
                      <div key={idx} className="bg-white rounded-lg border border-slate-200 p-2 shadow-xs">
                        <img src={u} alt={`A4 sheet ${idx + 1}`} className="w-full h-auto" />
                        <span className="mt-1 block text-center text-[11px] font-mono text-slate-500">
                          Page {idx + 1}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="py-16 text-center text-xs text-slate-500">
                    {lang === 'hi'
                      ? 'प्रिंट प्रीव्यू देखने के लिए 1 या अधिक फोटो जोड़ें।'
                      : 'Add one or more images to preview your A4 layout.'}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 4: ID CARD PRINT (FRONT + BACK ON 1 SINGLE A4 PAGE) */}
          {mode === 'idcard' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-5 space-y-4">
                <p className="text-xs text-slate-600 leading-relaxed">
                  {lang === 'hi'
                    ? 'आधार कार्ड, पैन कार्ड या वोटर आईडी का आगे (Front) और पीछे (Back) हिस्सा अपलोड/क्रॉप करें—दोनों एक साथ 1 ही A4 पेज पर प्रिंट हो जाएंगे।'
                    : 'Upload or crop Front & Back of Aadhaar, PAN, or Voter ID—both print cleanly together on 1 single A4 page.'}
                </p>

                {/* Front & Back Slots */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-3">
                  {/* Front Slot */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-16 h-11 rounded border border-slate-200 bg-white overflow-hidden flex items-center justify-center shrink-0">
                        {idFrontUrl ? (
                          <img src={idFrontUrl} alt="Front side" className="w-full h-full object-contain" />
                        ) : (
                          <IdCard className="w-5 h-5 text-slate-300" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900">
                          {lang === 'hi' ? '1. आगे का हिस्सा (Front)' : '1. Front Side'}
                        </p>
                        {idFrontUrl && (
                          <button
                            type="button"
                            onClick={() => openCropperWithImage(idFrontUrl, 'idFront', 'idcard')}
                            className="text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer"
                          >
                            {lang === 'hi' ? 'क्रॉप / साफ़ करें' : 'Crop & Rotate'}
                          </button>
                        )}
                      </div>
                    </div>
                    <label className="min-h-[34px] inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 text-[11px] font-semibold text-white cursor-pointer shrink-0">
                      <Upload className="w-3 h-3" />
                      <span>{idFrontUrl ? (lang === 'hi' ? 'बदलें' : 'Change') : (lang === 'hi' ? 'चुनें' : 'Upload')}</span>
                      <input
                        type="file"
                        accept="image/*,.pdf"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handlePickedSourceFile(f, 'idFront');
                        }}
                      />
                    </label>
                  </div>

                  {/* Back Slot */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-16 h-11 rounded border border-slate-200 bg-white overflow-hidden flex items-center justify-center shrink-0">
                        {idBackUrl ? (
                          <img src={idBackUrl} alt="Back side" className="w-full h-full object-contain" />
                        ) : (
                          <IdCard className="w-5 h-5 text-slate-300" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900">
                          {lang === 'hi' ? '2. पीछे का हिस्सा (Back)' : '2. Back Side'}
                        </p>
                        {idBackUrl && (
                          <button
                            type="button"
                            onClick={() => openCropperWithImage(idBackUrl, 'idBack', 'idcard')}
                            className="text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer"
                          >
                            {lang === 'hi' ? 'क्रॉप / साफ़ करें' : 'Crop & Rotate'}
                          </button>
                        )}
                      </div>
                    </div>
                    <label className="min-h-[34px] inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 text-[11px] font-semibold text-white cursor-pointer shrink-0">
                      <Upload className="w-3 h-3" />
                      <span>{idBackUrl ? (lang === 'hi' ? 'बदलें' : 'Change') : (lang === 'hi' ? 'चुनें' : 'Upload')}</span>
                      <input
                        type="file"
                        accept="image/*,.pdf"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handlePickedSourceFile(f, 'idBack');
                        }}
                      />
                    </label>
                  </div>
                </div>

                {idFrontUrl && idBackUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      const tmp = idFrontUrl;
                      setIdFrontUrl(idBackUrl);
                      setIdBackUrl(tmp);
                    }}
                    className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
                  >
                    {lang === 'hi' ? 'आगे ↔ पीछे आपस में बदलें' : 'Swap Front ↔ Back'}
                  </button>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {lang === 'hi' ? 'लेआउट' : 'Arrangement'}
                    </label>
                    <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                      <button
                        type="button"
                        onClick={() => setIdLayout('stacked')}
                        className={`min-h-[34px] rounded-md text-xs font-semibold cursor-pointer ${
                          idLayout === 'stacked' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                        }`}
                      >
                        {lang === 'hi' ? 'ऊपर-नीचे' : 'Top / Bottom'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setIdLayout('side_by_side')}
                        className={`min-h-[34px] rounded-md text-xs font-semibold cursor-pointer inline-flex items-center justify-center gap-1 ${
                          idLayout === 'side_by_side' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                        }`}
                      >
                        <Columns2 className="w-3 h-3" />
                        <span>{lang === 'hi' ? 'बगल-बगल' : 'Side-by-Side'}</span>
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {lang === 'hi' ? 'कार्ड साइज़' : 'Card Scale'}
                    </label>
                    <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                      <button
                        type="button"
                        onClick={() => setIdScale('standard')}
                        className={`min-h-[34px] rounded-md text-xs font-semibold cursor-pointer ${
                          idScale === 'standard' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                        }`}
                      >
                        {lang === 'hi' ? 'असली (86×54)' : 'Standard'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setIdScale('large')}
                        className={`min-h-[34px] rounded-md text-xs font-semibold cursor-pointer ${
                          idScale === 'large' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                        }`}
                      >
                        {lang === 'hi' ? 'बड़ा (Clear)' : 'Large'}
                      </button>
                    </div>
                  </div>
                </div>

                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={idBorder}
                    onChange={(e) => setIdBorder(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                  <span>{lang === 'hi' ? 'काटने के लिए डॉटेड बॉर्डर (Cut Guide)' : 'Dashed Cut Guide Border'}</span>
                </label>

                <button
                  type="button"
                  disabled={(!idFrontUrl && !idBackUrl) || Boolean(busyMsg)}
                  onClick={() => void handleExportIdCardPdf()}
                  className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 cursor-pointer disabled:opacity-50"
                >
                  <Check className="w-4 h-4" />
                  <span>
                    {lang === 'hi'
                      ? '1-पेज ID कार्ड (आगे+पीछे) प्रिंट करें'
                      : 'Create & Print 1-Page ID Card'}
                  </span>
                </button>
              </div>

              <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-slate-100 p-4 flex flex-col items-center">
                <div className="w-full flex items-center justify-between text-xs text-slate-600 mb-3">
                  <span className="font-semibold text-slate-800">
                    {lang === 'hi' ? 'A4 1-पेज प्रीव्यू (आगे + पीछे)' : 'A4 1-Page Preview (Front + Back)'}
                  </span>
                  <span className="font-mono">1 × A4 Page</span>
                </div>
                {idPreviewUrl ? (
                  <div className="bg-white rounded-lg border border-slate-200 p-2 shadow-xs max-w-xs w-full">
                    <img src={idPreviewUrl} alt="ID Card 1-page preview" className="w-full h-auto" />
                  </div>
                ) : (
                  <div className="py-16 text-center text-xs text-slate-500">
                    {lang === 'hi'
                      ? 'आगे और पीछे की फोटो या e-Aadhaar PDF चुनें।'
                      : 'Upload Front & Back images or an e-Aadhaar PDF.'}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 5: PASSWORD-PROTECTED PDF UNLOCK */}
          {mode === 'unlock' && (
            <div className="max-w-xl mx-auto space-y-5 py-2">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 text-center space-y-3">
                <div className="mx-auto w-11 h-11 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center">
                  <LockOpen className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    {lang === 'hi'
                      ? 'पासवर्ड लॉक PDF अनलॉक करके प्रिंट करें'
                      : 'Unlock Password-Protected PDF for Printing'}
                  </h3>
                  <p className="mt-1 text-xs text-slate-600">
                    {lang === 'hi'
                      ? 'e-Aadhaar, PAN, बैंक स्टेटमेंट या किसी भी लॉक्ड PDF को पासवर्ड डालकर अनलॉक करें (आपका पासवर्ड केवल आपके डिवाइस पर रहता है)।'
                      : 'Unlock e-Aadhaar, PAN, Bank Statements, or any encrypted PDF. Password stays strictly in your browser.'}
                  </p>
                </div>
                <label className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer">
                  <Upload className="w-4 h-4" />
                  <span>
                    {lockedPdfFile
                      ? lockedPdfFile.name
                      : lang === 'hi'
                      ? 'लॉक्ड PDF फ़ाइल चुनें'
                      : 'Choose Protected PDF'}
                  </span>
                  <input
                    type="file"
                    accept=".pdf,application/pdf"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handlePickedSourceFile(f, 'unlock');
                    }}
                  />
                </label>
              </div>

              {pdfNeedsPwd && lockedPdfFile && (
                <form
                  onSubmit={(e) => void handleUnlockPdfSubmit(e)}
                  className="rounded-xl border border-amber-200 bg-amber-50/70 p-5 space-y-3"
                >
                  <p className="text-xs font-semibold text-amber-950">
                    {lang === 'hi'
                      ? `"${lockedPdfFile.name}" पासवर्ड से सुरक्षित है। अनलॉक करने के लिए पासवर्ड दर्ज करें:`
                      : `"${lockedPdfFile.name}" requires a password to print:`}
                  </p>
                  <div className="flex gap-2">
                    <input
                      type={showPdfPwd ? 'text' : 'password'}
                      value={pdfPassword}
                      onChange={(e) => setPdfPassword(e.target.value)}
                      placeholder={lang === 'hi' ? 'PDF पासवर्ड लिखें (जैसे RAHU1995)' : 'Enter PDF password'}
                      className="flex-1 min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm font-mono text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPdfPwd((v) => !v)}
                      className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 cursor-pointer"
                    >
                      {showPdfPwd ? (lang === 'hi' ? 'छुपाएं' : 'Hide') : (lang === 'hi' ? 'दिखाएं' : 'Show')}
                    </button>
                  </div>
                  {pdfUnlockProgress && (
                    <p className="text-xs font-medium text-blue-800">{pdfUnlockProgress}</p>
                  )}
                  <button
                    type="submit"
                    disabled={Boolean(busyMsg)}
                    className="w-full min-h-[44px] rounded-xl bg-blue-600 text-sm font-semibold text-white hover:bg-blue-700 cursor-pointer disabled:opacity-50"
                  >
                    {lang === 'hi' ? 'PDF अनलॉक करें' : 'Unlock PDF Now'}
                  </button>
                </form>
              )}

              {unlockedReadyFile && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-5 space-y-3">
                  <div className="flex items-center justify-between text-xs text-emerald-900">
                    <span className="font-bold">
                      {lang === 'hi'
                        ? 'PDF सफलतापूर्वक अनलॉक हो गया!'
                        : 'PDF Unlocked & Ready to Print!'}
                    </span>
                    <span className="font-mono font-semibold">
                      {unlockedPageCount} {lang === 'hi' ? 'पेज' : 'page(s)'}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      disabled={Boolean(busyMsg)}
                      onClick={() => void onExportReady(unlockedReadyFile)}
                      className="min-h-[44px] rounded-xl bg-emerald-700 px-4 text-xs font-semibold text-white hover:bg-emerald-800 cursor-pointer"
                    >
                      {lang === 'hi'
                        ? 'सीधे प्रिंट के लिए अपलोड करें'
                        : 'Upload Unlocked PDF to Print'}
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(busyMsg)}
                      onClick={() => void sendUnlockedPdfToIdCardCropper()}
                      className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                    >
                      {lang === 'hi'
                        ? 'ID कार्ड क्रॉप (आगे-पीछे 1 पेज) में खोलें'
                        : 'Crop Front & Back on 1 Page'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
