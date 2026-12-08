import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Columns2,
  Crop,
  FileKey2,
  FlipHorizontal,
  FlipVertical,
  Grid2x2,
  IdCard,
  ImagePlus,
  LayoutGrid,
  Loader2,
  LockOpen,
  Plus,
  RefreshCw,
  RotateCw,
  Scissors,
  SlidersHorizontal,
  Sparkles,
  SwitchCamera,
  Trash2,
  Upload,
  UserSquare2,
  X,
} from 'lucide-react';
import type { BusinessSettings, ColorMode, Language, PaperSize, PaperType } from '../types';
import {
  buildMultiPagePdfFromCanvases,
  getCollageLayoutRects,
  inspectPdfProtection,
  loadImageElement,
  packMultiPhotoLayout,
  readFileAsDataUrl,
  renderA4GridCanvases,
  renderCollageCanvas,
  renderIdCardA4Canvas,
  renderMultiPhotoSheetCanvases,
  renderPdfPagesAsImages,
  renderTransformedImageDataUrl,
  unlockPdfToFile,
  type CollageLayoutId,
  type CollageSlotItem,
  type CropRectNormalized,
  type ImageFilterPreset,
  type MultiPhotoPaper,
  type PhotoSheetItem,
} from '../utils/documentStudioUtils';

export type StudioToolMode =
  | 'crop'
  | 'camera'
  | 'collage'
  | 'passport'
  | 'a4grid'
  | 'idcard'
  | 'unlock';

interface DocumentStudioProps {
  lang: Language;
  initialMode?: StudioToolMode;
  initialImageUrl?: string;
  initialFilename?: string;
  pricing?: BusinessSettings['pricing'];
  onClose: () => void;
  onExportReady: (
    file: File,
    recommendedOptions?: {
      colorMode?: ColorMode;
      paperSize?: PaperSize;
      paperType?: PaperType;
      isPhotoSheet?: boolean;
      photoCount?: number;
      photoSheetSummary?: string;
    }
  ) => Promise<void>;
}

type DragHandle = 'move' | 'nw' | 'ne' | 'sw' | 'se' | null;

const ASPECT_PRESETS: Array<{ id: string; label: string; ratio: number | null }> = [
  { id: 'free', label: 'Free', ratio: null },
  { id: '1:1', label: '1:1', ratio: 1 },
  { id: '4:3', label: '4:3', ratio: 4 / 3 },
  { id: '4:6', label: '4:6', ratio: 2 / 3 },
  { id: '16:9', label: '16:9', ratio: 16 / 9 },
  { id: 'passport', label: '35×45 mm', ratio: 35 / 45 },
  { id: 'idcard', label: 'ID Card', ratio: 85.6 / 54 },
  { id: 'a4', label: 'A4', ratio: 210 / 297 },
];

const PHOTO_ITEM_PRESETS: Array<{ id: string; label: string; w: number; h: number }> = [
  { id: '35x45', label: 'Passport (35×45 mm)', w: 35, h: 45 },
  { id: '25x30', label: 'Stamp (25×30 mm)', w: 25, h: 30 },
  { id: '51x51', label: '2×2 Inch (51×51 mm)', w: 50.8, h: 50.8 },
  { id: '86x54', label: 'Card / ID (86×54 mm)', w: 85.6, h: 54 },
  { id: '100x150', label: '4×6 Photo (100×150 mm)', w: 100, h: 150 },
  { id: '180x130', label: 'Large Image (180×130 mm)', w: 180, h: 130 },
];

const PAPER_QUALITY_OPTIONS: Array<{
  id: PaperType;
  labelEn: string;
  labelHi: string;
  printerHintEn: string;
}> = [
  { id: 'normal', labelEn: 'Normal Paper', labelHi: 'नॉर्मल पेपर', printerHintEn: 'Standard' },
  { id: 'gsm_80', labelEn: '80 GSM Paper', labelHi: '80 GSM पेपर', printerHintEn: 'Standard' },
  { id: 'gsm_100', labelEn: '100 GSM Paper', labelHi: '100 GSM पेपर', printerHintEn: 'Standard' },
  { id: 'glossy', labelEn: 'Glossy Photo Paper', labelHi: 'ग्लॉसी फोटो पेपर', printerHintEn: 'High Photo' },
];

const FILTER_PRESETS: Array<{ id: ImageFilterPreset; labelEn: string; labelHi: string }> = [
  { id: 'none', labelEn: 'Original', labelHi: 'ओरिजिनल' },
  { id: 'bw_scan', labelEn: 'B&W Scan', labelHi: 'B&W स्कैन' },
  { id: 'vivid', labelEn: 'Vivid', labelHi: 'चमकदार' },
  { id: 'grayscale', labelEn: 'Grayscale', labelHi: 'ग्रेस्केल' },
  { id: 'warm', labelEn: 'Warm', labelHi: 'वॉर्म' },
];

const COLLAGE_LAYOUTS: Array<{ id: CollageLayoutId; label: string; count: number }> = [
  { id: '2_v', label: '2 Top/Bot', count: 2 },
  { id: '2_h', label: '2 Side', count: 2 },
  { id: '3_left', label: '3 Left', count: 3 },
  { id: '3_top', label: '3 Top', count: 3 },
  { id: '4_grid', label: '4 Grid', count: 4 },
  { id: '6_grid', label: '6 Grid', count: 6 },
  { id: '9_grid', label: '9 Grid', count: 9 },
];

const COLLAGE_BG_COLORS = ['#ffffff', '#f1f5f9', '#fef3c7', '#dbeafe', '#0f172a'];

export const DocumentStudio: React.FC<DocumentStudioProps> = ({
  lang,
  initialMode = 'crop',
  initialImageUrl,
  initialFilename,
  pricing,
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
  const [flipV, setFlipV] = useState(false);
  const [brightness, setBrightness] = useState(100);
  const [contrast, setContrast] = useState(100);
  const [saturation, setSaturation] = useState(100);
  const [filterPreset, setFilterPreset] = useState<ImageFilterPreset>('none');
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

  // Mobile / Webcam Live Camera Capture State
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [capturedPhotoUrl, setCapturedPhotoUrl] = useState<string>('');

  // Photo Collage Maker State
  const [collageLayout, setCollageLayout] = useState<CollageLayoutId>('4_grid');
  const [collagePaper, setCollagePaper] = useState<'A4' | 'Photo_4x6'>('A4');
  const [collageGapMm, setCollageGapMm] = useState<number>(4);
  const [collageRadiusPx, setCollageRadiusPx] = useState<number>(20);
  const [collageBgColor, setCollageBgColor] = useState<string>('#ffffff');
  const [collageBorder, setCollageBorder] = useState<boolean>(true);
  const [collageSlots, setCollageSlots] = useState<Array<CollageSlotItem | null>>(() =>
    initialImageUrl ? [{ id: 'init-c0', url: initialImageUrl, fit: 'cover' }] : []
  );
  const [collagePreviewUrl, setCollagePreviewUrl] = useState<string>('');

  // Mixed Multi-Person Photo & Custom Image Sheet State
  const [photoItems, setPhotoItems] = useState<PhotoSheetItem[]>(() =>
    initialImageUrl
      ? [
          {
            id: 'photo-init-1',
            name: initialFilename || (lang === 'hi' ? 'फोटो 1' : 'Photo 1'),
            dataUrl: initialImageUrl,
            quantity: 6,
            widthMm: 35,
            heightMm: 45,
            fitMode: 'cover',
          },
        ]
      : []
  );
  const [photoPaper, setPhotoPaper] = useState<MultiPhotoPaper>('A4');
  const [photoPaperType, setPhotoPaperType] = useState<PaperType>('glossy');
  const [photoGapMm, setPhotoGapMm] = useState<number>(3);
  const [photoBorder, setPhotoBorder] = useState(true);
  const [photoForceSinglePage, setPhotoForceSinglePage] = useState<boolean>(true);
  const [photoPreviewUrls, setPhotoPreviewUrls] = useState<string[]>([]);
  const [cropPhotoItemId, setCropPhotoItemId] = useState<string | null>(null);
  const [collagePaperType, setCollagePaperType] = useState<PaperType>('glossy');
  const [gridPaperType, setGridPaperType] = useState<PaperType>('normal');
  const [cameraPaperType, setCameraPaperType] = useState<PaperType>('glossy');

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

  const appendPhotoItemToSheet = useCallback(
    (
      dataUrl: string,
      name: string,
      opts?: { widthMm?: number; heightMm?: number; quantity?: number; fitMode?: 'cover' | 'contain' }
    ) => {
      setPhotoItems((prev) => [
        ...prev,
        {
          id: `ph-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: name || `Person ${prev.length + 1}`,
          dataUrl,
          quantity: opts?.quantity ?? 4,
          widthMm: opts?.widthMm ?? 35,
          heightMm: opts?.heightMm ?? 45,
          fitMode: opts?.fitMode ?? 'cover',
        },
      ]);
    },
    []
  );

  const openCropperWithImage = useCallback(
    (
      url: string,
      target: 'main' | 'passport' | 'idFront' | 'idBack',
      preferredAspect: string,
      photoItemId?: string
    ) => {
      setCropTarget(target);
      setCropPhotoItemId(target === 'passport' ? photoItemId || null : null);
      setRawCropSrc(url);
      setAspectId(preferredAspect);
      setRotateDeg(0);
      setFlipH(false);
      setFlipV(false);
      setBrightness(100);
      setContrast(100);
      setSaturation(100);
      setFilterPreset('none');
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
      appendPhotoItemToSheet(dataUrl, file.name.replace(/\.[^.]+$/, ''));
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

  async function computeAspectAwareCustomSizeMm(dataUrl: string): Promise<{ widthMm: number; heightMm: number }> {
    const maxW = photoPaper === 'Photo_4x6' ? 76 : photoPaper === 'A3' ? 165 : 130;
    const maxH = photoPaper === 'Photo_4x6' ? 68 : photoPaper === 'A3' ? 160 : 125;
    try {
      const img = await loadImageElement(dataUrl);
      const natW = img.naturalWidth || 4;
      const natH = img.naturalHeight || 3;
      const ratio = natW / natH;
      if (ratio >= maxW / maxH) {
        return {
          widthMm: Math.round(maxW),
          heightMm: Math.max(25, Math.round(maxW / ratio)),
        };
      }
      return {
        widthMm: Math.max(25, Math.round(maxH * ratio)),
        heightMm: Math.round(maxH),
      };
    } catch {
      return photoPaper === 'Photo_4x6' ? { widthMm: 72, heightMm: 54 } : { widthMm: 120, heightMm: 90 };
    }
  }

  async function handleAddMultiPhotoFiles(files: File[], isCustomLarge = false) {
    setErrorMsg('');
    for (const f of files) {
      if (f.type.startsWith('image/')) {
        const u = await readFileAsDataUrl(f);
        if (isCustomLarge) {
          const dims = await computeAspectAwareCustomSizeMm(u);
          appendPhotoItemToSheet(u, f.name.replace(/\.[^.]+$/, ''), {
            quantity: 1,
            widthMm: dims.widthMm,
            heightMm: dims.heightMm,
            fitMode: 'contain',
          });
        } else {
          appendPhotoItemToSheet(u, f.name.replace(/\.[^.]+$/, ''), {
            quantity: 4,
            widthMm: 35,
            heightMm: 45,
            fitMode: 'cover',
          });
        }
      } else if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
        try {
          const imgs = await renderPdfPagesAsImages(f, undefined, 4);
          for (let idx = 0; idx < imgs.length; idx++) {
            const imgUrl = imgs[idx];
            if (isCustomLarge) {
              const dims = await computeAspectAwareCustomSizeMm(imgUrl);
              appendPhotoItemToSheet(imgUrl, `${f.name.replace(/\.pdf$/i, '')}-p${idx + 1}`, {
                quantity: 1,
                widthMm: dims.widthMm,
                heightMm: dims.heightMm,
                fitMode: 'contain',
              });
            } else {
              appendPhotoItemToSheet(imgUrl, `${f.name.replace(/\.pdf$/i, '')}-p${idx + 1}`, {
                quantity: 2,
                widthMm: 35,
                heightMm: 45,
                fitMode: 'cover',
              });
            }
          }
        } catch {
          // Ignore invalid/protected pdf in bulk add
        }
      }
    }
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
        flipV,
        brightness,
        contrast,
        saturation,
        filterPreset,
        bwEnhance,
      });
      if (cropTarget === 'passport') {
        if (cropPhotoItemId) {
          setPhotoItems((prev) =>
            prev.map((it) => (it.id === cropPhotoItemId ? { ...it, dataUrl: outUrl } : it))
          );
        } else {
          appendPhotoItemToSheet(outUrl, lang === 'hi' ? 'फोटो' : 'Photo');
        }
        setCropPhotoItemId(null);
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

  const stopCameraStream = useCallback(() => {
    if (cameraStreamRef.current) {
      cameraStreamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      });
      cameraStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  const startLiveCamera = useCallback(
    async (facing: 'environment' | 'user') => {
      stopCameraStream();
      setCameraError('');
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        setCameraError(
          lang === 'hi'
            ? 'इस ब्राउज़र में लाइव कैमरा उपलब्ध नहीं है। नीचे "Phone Camera App" बटन का उपयोग करें।'
            : 'Live camera preview is unavailable in this browser. Use "Phone Camera App" below.'
        );
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facing },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        });
        cameraStreamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setCameraActive(true);
      } catch {
        setCameraError(
          lang === 'hi'
            ? 'कैमरा अनुमति नहीं मिली या कैमरा व्यस्त है। कृपया नीचे दिए गए "Phone Camera App" बटन से फोटो खींचें।'
            : 'Camera access blocked or unavailable. Use the "Phone Camera App" button below to snap a photo.'
        );
      }
    },
    [lang, stopCameraStream]
  );

  useEffect(() => {
    if (mode === 'camera' && !capturedPhotoUrl) {
      void startLiveCamera(facingMode);
    } else {
      stopCameraStream();
    }
    return () => {
      stopCameraStream();
    };
  }, [mode, facingMode, capturedPhotoUrl, startLiveCamera, stopCameraStream]);

  function handleCaptureFromVideo() {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    if (facingMode === 'user') {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.94);
    stopCameraStream();
    setCapturedPhotoUrl(dataUrl);
  }

  function pushImageToCollageSlot(url: string, explicitIndex?: number) {
    const totalRects = getCollageLayoutRects(collageLayout).length;
    setCollageSlots((prev) => {
      const next = [...prev];
      if (typeof explicitIndex === 'number') {
        next[explicitIndex] = { id: `col-${Date.now()}-${explicitIndex}`, url, fit: 'cover' };
        return next;
      }
      let targetIdx = next.findIndex((s, idx) => idx < totalRects && !s);
      if (targetIdx === -1 && next.length < totalRects) {
        targetIdx = next.length;
      } else if (targetIdx === -1) {
        targetIdx = totalRects - 1;
      }
      next[targetIdx] = { id: `col-${Date.now()}-${targetIdx}`, url, fit: 'cover' };
      return next;
    });
  }

  async function handleAddCollageFiles(files: File[], explicitIndex?: number) {
    setErrorMsg('');
    const totalRects = getCollageLayoutRects(collageLayout).length;
    const loadedUrls: string[] = [];
    for (const f of files) {
      if (f.type.startsWith('image/')) {
        loadedUrls.push(await readFileAsDataUrl(f));
      } else if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
        try {
          const imgs = await renderPdfPagesAsImages(f, undefined, 4);
          loadedUrls.push(...imgs);
        } catch {
          // Skip invalid pdf
        }
      }
    }
    if (loadedUrls.length === 0) return;
    if (typeof explicitIndex === 'number') {
      pushImageToCollageSlot(loadedUrls[0], explicitIndex);
      return;
    }
    setCollageSlots((prev) => {
      const next = [...prev];
      for (const u of loadedUrls) {
        let idx = next.findIndex((s, i) => i < totalRects && !s);
        if (idx === -1 && next.length < totalRects) {
          idx = next.length;
        }
        if (idx !== -1 && idx < totalRects) {
          next[idx] = { id: `col-${Date.now()}-${idx}-${Math.random()}`, url: u, fit: 'cover' };
        }
      }
      return next;
    });
  }

  // Live Preview: Photo Collage
  useEffect(() => {
    if (mode !== 'collage') {
      setCollagePreviewUrl('');
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const { canvas } = await renderCollageCanvas(
          {
            slots: collageSlots,
            layout: collageLayout,
            paper: collagePaper,
            gapMm: collageGapMm,
            radiusPx: collageRadiusPx,
            bgColor: collageBgColor,
            showBorder: collageBorder,
          },
          110
        );
        if (!cancelled) {
          setCollagePreviewUrl(canvas.toDataURL('image/jpeg', 0.85));
        }
      } catch {
        // Ignore transient preview error
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    mode,
    collageSlots,
    collageLayout,
    collagePaper,
    collageGapMm,
    collageRadiusPx,
    collageBgColor,
    collageBorder,
  ]);

  const photoLayoutInfo = useMemo(
    () =>
      packMultiPhotoLayout({
        items: photoItems,
        paper: photoPaper,
        showBorder: photoBorder,
        gapMm: photoGapMm,
        fitSinglePage: photoForceSinglePage,
      }),
    [photoItems, photoPaper, photoBorder, photoGapMm, photoForceSinglePage]
  );

  const photoPricingEstimate = useMemo(() => {
    const unitPhotoRate = pricing?.photoPerUnitRate ?? 5;
    const paperExtra =
      photoPaperType === 'gsm_80'
        ? pricing?.paper80GsmExtra ?? 1
        : photoPaperType === 'gsm_100'
        ? pricing?.paper100GsmExtra ?? 3
        : photoPaperType === 'glossy'
        ? pricing?.paperGlossyExtra ?? 15
        : 0;
    const photosCost = photoLayoutInfo.totalPhotos * unitPhotoRate;
    const sheetsCost =
      photoLayoutInfo.totalPhotos > 0 ? photoLayoutInfo.totalPages * paperExtra : 0;
    return {
      unitPhotoRate,
      paperExtra,
      photosCost,
      sheetsCost,
      total: photosCost + sheetsCost,
    };
  }, [photoLayoutInfo.totalPages, photoLayoutInfo.totalPhotos, photoPaperType, pricing]);

  // Live Preview: Mixed Multi-Person Photo & Custom Image Sheet
  useEffect(() => {
    if (mode !== 'passport' || photoLayoutInfo.totalPhotos === 0) {
      setPhotoPreviewUrls([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const { canvases } = await renderMultiPhotoSheetCanvases(
          {
            items: photoItems,
            paper: photoPaper,
            showBorder: photoBorder,
            gapMm: photoGapMm,
            fitSinglePage: photoForceSinglePage,
          },
          105
        );
        if (!cancelled) {
          setPhotoPreviewUrls(canvases.map((c) => c.toDataURL('image/jpeg', 0.84)));
        }
      } catch {
        // Ignore transient preview error
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    mode,
    photoItems,
    photoPaper,
    photoBorder,
    photoGapMm,
    photoForceSinglePage,
    photoLayoutInfo.totalPhotos,
  ]);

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
      const isBw = bwEnhance || filterPreset === 'bw_scan' || filterPreset === 'grayscale';
      await onExportReady(file, { colorMode: isBw ? 'bw' : 'color', paperSize: 'A4' });
    } finally {
      setBusyMsg('');
    }
  }

  async function handleExportCameraDirectToPrint() {
    if (!capturedPhotoUrl) return;
    setBusyMsg(lang === 'hi' ? 'फोटो प्रिंट के लिए तैयार हो रही है...' : 'Preparing camera photo...');
    try {
      const res = await fetch(capturedPhotoUrl);
      const blob = await res.blob();
      const file = new File([blob], `camera-photo-${Date.now()}.jpg`, { type: 'image/jpeg' });
      await onExportReady(file, {
        colorMode: 'color',
        paperSize: 'A4',
        paperType: cameraPaperType,
        isPhotoSheet: cameraPaperType === 'glossy',
      });
    } finally {
      setBusyMsg('');
    }
  }

  async function handleExportCollagePdf() {
    const hasAny = collageSlots.some((s) => Boolean(s?.url));
    if (!hasAny) return;
    setBusyMsg(lang === 'hi' ? 'कोलाज PDF बन रहा है...' : 'Generating photo collage PDF...');
    setErrorMsg('');
    try {
      const { canvas, pagePt } = await renderCollageCanvas(
        {
          slots: collageSlots,
          layout: collageLayout,
          paper: collagePaper,
          gapMm: collageGapMm,
          radiusPx: collageRadiusPx,
          bgColor: collageBgColor,
          showBorder: collageBorder,
        },
        220
      );
      const file = await buildMultiPagePdfFromCanvases(
        [canvas],
        pagePt[0],
        pagePt[1],
        `photo-collage-${collageLayout}.pdf`
      );
      await onExportReady(file, {
        colorMode: 'color',
        paperSize: collagePaper,
        paperType: collagePaperType,
        isPhotoSheet: true,
        photoCount: collageSlots.filter((s) => Boolean(s?.url)).length || 1,
      });
    } catch {
      setErrorMsg(lang === 'hi' ? 'कोलाज बनाने में त्रुटि आई।' : 'Failed to build photo collage PDF.');
    } finally {
      setBusyMsg('');
    }
  }

  async function handleExportMultiPhotoPdf() {
    if (photoLayoutInfo.totalPhotos === 0) return;
    setBusyMsg(lang === 'hi' ? 'मल्टी-फोटो शीट PDF बन रहा है...' : 'Generating photo sheet PDF...');
    setErrorMsg('');
    try {
      const { canvases, pagePt, totalPages, totalPhotos } = await renderMultiPhotoSheetCanvases(
        {
          items: photoItems,
          paper: photoPaper,
          showBorder: photoBorder,
          gapMm: photoGapMm,
          fitSinglePage: photoForceSinglePage,
        },
        240
      );
      const summaryParts = photoItems
        .filter((it) => it.quantity > 0)
        .map((it) => `${it.name}×${it.quantity}(${Math.round(it.widthMm)}×${Math.round(it.heightMm)}mm)`);
      const photoSheetSummary = `${summaryParts.join(', ')} · ${totalPhotos} photos on ${totalPages} ${photoPaper}`.slice(
        0,
        240
      );
      const file = await buildMultiPagePdfFromCanvases(
        canvases,
        pagePt[0],
        pagePt[1],
        `photo-sheet-${totalPhotos}photos-${photoPaper}.pdf`
      );
      await onExportReady(file, {
        colorMode: 'color',
        paperSize: photoPaper,
        paperType: photoPaperType,
        isPhotoSheet: true,
        photoCount: totalPhotos,
        photoSheetSummary,
      });
    } catch {
      setErrorMsg(lang === 'hi' ? 'फोटो शीट बनाने में त्रुटि आई।' : 'Failed to create photo sheet.');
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
      await onExportReady(file, { paperSize: 'A4', paperType: gridPaperType });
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
      id: 'camera',
      label: lang === 'hi' ? 'कैमरा फोटो' : 'Camera Photo',
      icon: <Camera className="w-4 h-4" />,
    },
    {
      id: 'crop',
      label: lang === 'hi' ? 'क्रॉप व एडिट' : 'Crop & Edit',
      icon: <Crop className="w-4 h-4" />,
    },
    {
      id: 'collage',
      label: lang === 'hi' ? 'फोटो कोलाज' : 'Photo Collage',
      icon: <LayoutGrid className="w-4 h-4" />,
    },
    {
      id: 'passport',
      label: lang === 'hi' ? 'पासपोर्ट + अन्य फोटो' : 'Passport + Image (1 Page)',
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

  const previewGray = filterPreset === 'bw_scan' || filterPreset === 'grayscale' || bwEnhance ? 100 : 0;
  const previewSepia = filterPreset === 'warm' ? 35 : 0;
  const previewSat = filterPreset === 'vivid' ? Math.max(saturation, 135) : saturation;

  const renderInteractiveCropper = (showSendShortcuts: boolean) => (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      <div className="lg:col-span-7 space-y-3">
        {!rawCropSrc ? (
          <div className="rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 p-8 text-center space-y-4">
            <label className="flex flex-col items-center justify-center cursor-pointer">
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
            {cropTarget === 'main' && (
              <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setMode('camera')}
                  className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>{lang === 'hi' ? 'लाइव कैमरा से खींचें' : 'Capture from Camera'}</span>
                </button>
                <label className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer">
                  <Camera className="w-3.5 h-3.5 text-blue-600" />
                  <span>{lang === 'hi' ? 'फ़ोन कैमरा' : 'Phone Camera'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handlePickedSourceFile(f, cropTarget);
                    }}
                  />
                </label>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
              <span>
                {lang === 'hi'
                  ? 'कोनों या बॉक्स को खींचकर मनचाहा हिस्सा चुनें'
                  : 'Drag box or corner handles to select area'}
              </span>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setCropRect({ x: 0, y: 0, w: 1, h: 1 })}
                  className="text-blue-700 font-semibold hover:underline cursor-pointer"
                >
                  {lang === 'hi' ? 'पूरा पेज चुनें' : 'Full Image'}
                </button>
                <label className="text-blue-700 font-semibold cursor-pointer hover:underline inline-flex items-center gap-1">
                  <Camera className="w-3 h-3" />
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handlePickedSourceFile(f, cropTarget);
                    }}
                  />
                  <span>{lang === 'hi' ? 'कैमरा' : 'Camera'}</span>
                </label>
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
                    transform: `rotate(${rotateDeg}deg) scale(${flipH ? -1 : 1}, ${flipV ? -1 : 1})`,
                    filter: `brightness(${brightness}%) contrast(${contrast}%) saturate(${previewSat}%) grayscale(${previewGray}%) sepia(${previewSepia}%)`,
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

        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            disabled={!rawCropSrc}
            onClick={() => setRotateDeg((d) => (d + 90) % 360)}
            className="min-h-[40px] inline-flex items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer disabled:opacity-40"
          >
            <RotateCw className="w-3.5 h-3.5" />
            <span>{lang === 'hi' ? '90° घुमाएं' : 'Rotate 90°'}</span>
          </button>
          <button
            type="button"
            disabled={!rawCropSrc}
            onClick={() => setFlipH((f) => !f)}
            className={`min-h-[40px] inline-flex items-center justify-center gap-1 rounded-lg border px-2 text-xs font-semibold cursor-pointer disabled:opacity-40 ${
              flipH ? 'border-blue-600 bg-blue-50 text-blue-700' : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
            }`}
          >
            <FlipHorizontal className="w-3.5 h-3.5" />
            <span>{lang === 'hi' ? 'दाएँ-बाएँ' : 'Flip H'}</span>
          </button>
          <button
            type="button"
            disabled={!rawCropSrc}
            onClick={() => setFlipV((f) => !f)}
            className={`min-h-[40px] inline-flex items-center justify-center gap-1 rounded-lg border px-2 text-xs font-semibold cursor-pointer disabled:opacity-40 ${
              flipV ? 'border-blue-600 bg-blue-50 text-blue-700' : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
            }`}
          >
            <FlipVertical className="w-3.5 h-3.5" />
            <span>{lang === 'hi' ? 'ऊपर-नीचे' : 'Flip V'}</span>
          </button>
        </div>

        {/* 1-Tap Filter Presets */}
        <div>
          <p className="text-xs font-semibold text-slate-700 mb-1.5 inline-flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-blue-600" />
            <span>{lang === 'hi' ? 'इमेज फ़िल्टर प्रीसेट' : 'Image Filter Presets'}</span>
          </p>
          <div className="flex flex-wrap gap-1.5">
            {FILTER_PRESETS.map((fp) => (
              <button
                key={fp.id}
                type="button"
                disabled={!rawCropSrc}
                onClick={() => {
                  setFilterPreset(fp.id);
                  if (fp.id === 'bw_scan') {
                    setBwEnhance(true);
                    setContrast(125);
                    setBrightness(108);
                  } else {
                    setBwEnhance(false);
                    if (fp.id === 'none') {
                      setBrightness(100);
                      setContrast(100);
                      setSaturation(100);
                    }
                  }
                }}
                className={`min-h-[34px] rounded-lg border px-2.5 text-xs font-semibold cursor-pointer disabled:opacity-40 ${
                  filterPreset === fp.id
                    ? 'border-blue-600 bg-blue-50 text-blue-700'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {lang === 'hi' ? fp.labelHi : fp.labelEn}
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-800">
            <span className="inline-flex items-center gap-1.5">
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>{lang === 'hi' ? 'रंग व स्पष्टता (Adjustments)' : 'Brightness, Contrast & Color'}</span>
            </span>
            <button
              type="button"
              onClick={() => {
                setBrightness(100);
                setContrast(100);
                setSaturation(100);
                setFilterPreset('none');
                setBwEnhance(false);
                setFlipH(false);
                setFlipV(false);
                setRotateDeg(0);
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
          <div className="space-y-1">
            <div className="flex justify-between text-[11px] text-slate-600">
              <span>{lang === 'hi' ? 'रंग गहराई (Saturation)' : 'Saturation'}</span>
              <span className="font-mono tabular-nums">{saturation}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={200}
              value={saturation}
              onChange={(e) => setSaturation(Number(e.target.value))}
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
                  setFilterPreset('bw_scan');
                  setContrast(125);
                  setBrightness(108);
                } else if (filterPreset === 'bw_scan') {
                  setFilterPreset('none');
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
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        void (async () => {
                          const out = await commitCurrentCrop();
                          if (out) {
                            appendPhotoItemToSheet(out, lang === 'hi' ? 'क्रॉप्ड फोटो' : 'Cropped Photo');
                            setMode('passport');
                          }
                        })();
                      }}
                      className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                    >
                      {lang === 'hi' ? '→ फोटो शीट' : '→ Photo Sheet'}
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
                      className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                    >
                      {lang === 'hi' ? '→ A4 ग्रिड' : '→ A4 Grid'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void (async () => {
                          const out = await commitCurrentCrop();
                          if (out) {
                            pushImageToCollageSlot(out);
                            setMode('collage');
                          }
                        })();
                      }}
                      className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                    >
                      {lang === 'hi' ? '→ कोलाज' : '→ Collage'}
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
                ? 'मोबाइल कैमरा · क्रॉप व फ़िल्टर · फोटो कोलाज · पासपोर्ट फोटो · A4 ग्रिड · ID कार्ड · लॉक्ड PDF'
                : 'Camera Photo · Crop & Filters · Photo Collage · Passport Photos · Images per A4 · 1-Page ID Card · Unlock PDF'}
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

          {/* TAB 0: LIVE MOBILE & WEBCAM CAMERA CAPTURE */}
          {mode === 'camera' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-7 space-y-3">
                {!capturedPhotoUrl ? (
                  <div className="space-y-3">
                    <div className="relative rounded-2xl overflow-hidden bg-slate-950 border border-slate-800 aspect-[4/3] flex items-center justify-center">
                      <video
                        ref={videoRef}
                        autoPlay
                        playsInline
                        muted
                        style={{ transform: facingMode === 'user' ? 'scaleX(-1)' : 'none' }}
                        className="w-full h-full object-cover"
                      />
                      {!cameraActive && (
                        <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-slate-950/85 text-slate-200 space-y-3">
                          <Camera className="w-10 h-10 text-blue-400" />
                          <p className="text-xs sm:text-sm max-w-sm">
                            {cameraError ||
                              (lang === 'hi'
                                ? 'कैमरा शुरू हो रहा है...'
                                : 'Starting camera viewfinder...')}
                          </p>
                          <label className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer">
                            <Camera className="w-4 h-4" />
                            <span>
                              {lang === 'hi' ? 'मोबाइल कैमरा ऐप से फोटो लें' : 'Open Phone Camera App'}
                            </span>
                            <input
                              type="file"
                              accept="image/*"
                              capture="environment"
                              className="hidden"
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                if (!f) return;
                                void readFileAsDataUrl(f).then((url) => setCapturedPhotoUrl(url));
                              }}
                            />
                          </label>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'))
                          }
                          className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                        >
                          <SwitchCamera className="w-4 h-4 text-blue-600" />
                          <span>
                            {facingMode === 'environment'
                              ? lang === 'hi'
                                ? 'फ्रंट कैमरा'
                                : 'Flip Front'
                              : lang === 'hi'
                              ? 'रियर कैमरा'
                              : 'Flip Rear'}
                          </span>
                        </button>
                        <label className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer">
                          <Upload className="w-4 h-4 text-slate-600" />
                          <span>{lang === 'hi' ? 'फ़ोन कैमरा ऐप' : 'Phone Camera App'}</span>
                          <input
                            type="file"
                            accept="image/*"
                            capture="environment"
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (!f) return;
                              void readFileAsDataUrl(f).then((url) => setCapturedPhotoUrl(url));
                            }}
                          />
                        </label>
                      </div>

                      <button
                        type="button"
                        disabled={!cameraActive}
                        onClick={handleCaptureFromVideo}
                        className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 text-sm font-semibold text-white hover:bg-blue-700 cursor-pointer disabled:opacity-40"
                      >
                        <Camera className="w-4 h-4" />
                        <span>{lang === 'hi' ? 'फोटो क्लिक करें' : 'Capture Photo'}</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="rounded-2xl overflow-hidden bg-slate-900 border border-slate-800 p-2 flex items-center justify-center">
                      <img
                        src={capturedPhotoUrl}
                        alt="Captured camera"
                        className="max-h-[380px] w-auto object-contain rounded-lg"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setCapturedPhotoUrl('')}
                      className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>{lang === 'hi' ? 'दोबारा फोटो लें (Retake)' : 'Retake Photo'}</span>
                    </button>
                  </div>
                )}
              </div>

              <div className="lg:col-span-5 space-y-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2">
                  <h3 className="text-sm font-bold text-slate-900">
                    {lang === 'hi'
                      ? 'कैमरा फोटो से तुरंत प्रिंट या एडिट करें'
                      : 'Print or Edit Captured Photo'}
                  </h3>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {lang === 'hi'
                      ? 'मोबाइल या वेबकैम से फोटो खींचकर सीधे प्रिंट भेजें, पासपोर्ट फोटो बनाएं, क्रॉप/फ़िल्टर करें या फोटो कोलाज में जोड़ें।'
                      : 'Snap a photo with your phone or webcam and print directly, make passport photos, apply filters, or build a collage.'}
                  </p>
                </div>

                {capturedPhotoUrl ? (
                  <div className="space-y-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        {lang === 'hi' ? 'पेपर क्वालिटी' : 'Paper Quality'}
                      </label>
                      <div className="grid grid-cols-2 gap-1.5">
                        {PAPER_QUALITY_OPTIONS.map((pq) => (
                          <button
                            key={pq.id}
                            type="button"
                            onClick={() => setCameraPaperType(pq.id)}
                            className={`rounded-lg border px-2 py-1.5 text-[11px] font-semibold cursor-pointer ${
                              cameraPaperType === pq.id
                                ? 'border-blue-600 bg-blue-50 text-blue-800'
                                : 'border-slate-200 bg-white text-slate-700'
                            }`}
                          >
                            {lang === 'hi' ? pq.labelHi : pq.labelEn}
                          </button>
                        ))}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={Boolean(busyMsg)}
                      onClick={() => void handleExportCameraDirectToPrint()}
                      className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 cursor-pointer disabled:opacity-50"
                    >
                      <Check className="w-4 h-4" />
                      <span>{lang === 'hi' ? 'सीधे प्रिंट के लिए उपयोग करें' : 'Use Photo Directly & Print'}</span>
                    </button>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          openCropperWithImage(capturedPhotoUrl, 'main', 'free');
                          setMode('crop');
                        }}
                        className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                      >
                        <Crop className="w-3.5 h-3.5 text-blue-600" />
                        <span>{lang === 'hi' ? 'क्रॉप व फ़िल्टर' : 'Crop & Filters'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          appendPhotoItemToSheet(
                            capturedPhotoUrl,
                            lang === 'hi' ? 'कैमरा फोटो' : 'Camera Photo'
                          );
                          setMode('passport');
                        }}
                        className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                      >
                        <UserSquare2 className="w-3.5 h-3.5 text-blue-600" />
                        <span>{lang === 'hi' ? 'फोटो शीट में जोड़ें' : 'Add to Photo Sheet'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setGridImages((prev) => [
                            ...prev,
                            { id: `cam-${Date.now()}`, url: capturedPhotoUrl, name: 'camera-photo.jpg' },
                          ]);
                          setMode('a4grid');
                        }}
                        className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                      >
                        <Grid2x2 className="w-3.5 h-3.5 text-blue-600" />
                        <span>{lang === 'hi' ? 'A4 ग्रिड में जोड़ें' : 'Add to A4 Grid'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          pushImageToCollageSlot(capturedPhotoUrl);
                          setMode('collage');
                        }}
                        className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                      >
                        <LayoutGrid className="w-3.5 h-3.5 text-blue-600" />
                        <span>{lang === 'hi' ? 'कोलाज में जोड़ें' : 'Add to Collage'}</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-slate-300 p-5 text-center text-xs text-slate-500">
                    {lang === 'hi'
                      ? 'प्रिंट या एडिट विकल्प देखने के लिए पहले फोटो क्लिक करें।'
                      : 'Capture a photo to unlock Crop, Passport, Collage & direct Print actions.'}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 1: CROP & EDIT */}
          {mode === 'crop' && renderInteractiveCropper(true)}

          {/* TAB 1B: PHOTO COLLAGE MAKER */}
          {mode === 'collage' && (() => {
            const slotCount = getCollageLayoutRects(collageLayout).length;
            const hasFilledSlot = collageSlots.slice(0, slotCount).some((s) => Boolean(s?.url));
            return (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <div className="lg:col-span-5 space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      {lang === 'hi' ? 'कोलाज लेआउट चुनें' : 'Collage Layout'}
                    </label>
                    <div className="grid grid-cols-4 gap-1.5">
                      {COLLAGE_LAYOUTS.map((l) => (
                        <button
                          key={l.id}
                          type="button"
                          onClick={() => setCollageLayout(l.id)}
                          className={`min-h-[38px] rounded-lg border px-2 py-1 text-[11px] font-semibold cursor-pointer ${
                            collageLayout === l.id
                              ? 'border-blue-600 bg-blue-50 text-blue-700'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {l.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer">
                        <Plus className="w-3.5 h-3.5" />
                        <span>{lang === 'hi' ? 'सभी फोटो चुनें' : 'Fill Slots (Multi)'}</span>
                        <input
                          type="file"
                          accept="image/*,.pdf"
                          multiple
                          className="hidden"
                          onChange={(e) => {
                            const files = Array.from(e.target.files || []);
                            e.target.value = '';
                            void handleAddCollageFiles(files);
                          }}
                        />
                      </label>
                      <label className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer">
                        <Camera className="w-3.5 h-3.5 text-blue-600" />
                        <span>{lang === 'hi' ? 'कैमरा' : 'Camera'}</span>
                        <input
                          type="file"
                          accept="image/*"
                          capture="environment"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            if (f) void handleAddCollageFiles([f]);
                          }}
                        />
                      </label>
                    </div>
                    {hasFilledSlot && (
                      <button
                        type="button"
                        onClick={() => setCollageSlots([])}
                        className="text-xs font-semibold text-red-700 hover:underline cursor-pointer"
                      >
                        {lang === 'hi' ? 'साफ़ करें' : 'Clear All'}
                      </button>
                    )}
                  </div>

                  {/* Individual Collage Slots */}
                  <div className="grid grid-cols-3 gap-2 max-h-48 overflow-y-auto pr-1">
                    {Array.from({ length: slotCount }).map((_, idx) => {
                      const slot = collageSlots[idx];
                      return (
                        <div
                          key={idx}
                          className="rounded-lg border border-slate-200 bg-slate-50 p-1.5 space-y-1.5"
                        >
                          <div className="aspect-square rounded bg-white border border-slate-200 overflow-hidden flex items-center justify-center">
                            {slot?.url ? (
                              <img
                                src={slot.url}
                                alt={`Slot ${idx + 1}`}
                                className={`w-full h-full ${
                                  slot.fit === 'contain' ? 'object-contain' : 'object-cover'
                                }`}
                              />
                            ) : (
                              <span className="text-[11px] font-mono text-slate-400">#{idx + 1}</span>
                            )}
                          </div>
                          <div className="flex items-center justify-between gap-1">
                            <label className="flex-1 text-center rounded bg-white border border-slate-200 py-1 text-[10px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer">
                              {slot ? (lang === 'hi' ? 'बदलें' : 'Swap') : lang === 'hi' ? 'जोड़ें' : 'Add'}
                              <input
                                type="file"
                                accept="image/*,.pdf"
                                className="hidden"
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  e.target.value = '';
                                  if (f) void handleAddCollageFiles([f], idx);
                                }}
                              />
                            </label>
                            {slot && (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setCollageSlots((prev) => {
                                      const next = [...prev];
                                      if (next[idx]) {
                                        next[idx] = {
                                          ...next[idx]!,
                                          fit: next[idx]!.fit === 'contain' ? 'cover' : 'contain',
                                        };
                                      }
                                      return next;
                                    })
                                  }
                                  className="rounded bg-white border border-slate-200 px-1.5 py-1 text-[10px] font-mono text-slate-700 cursor-pointer"
                                  title="Toggle Fit / Crop"
                                >
                                  {slot.fit === 'contain' ? 'Fit' : 'Fill'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setCollageSlots((prev) => {
                                      const next = [...prev];
                                      next[idx] = null;
                                      return next;
                                    })
                                  }
                                  className="p-1 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                                  aria-label="Clear slot"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        {lang === 'hi' ? 'पेपर साइज़' : 'Paper Size'}
                      </label>
                      <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                        {(['A4', 'Photo_4x6'] as const).map((p) => (
                          <button
                            key={p}
                            type="button"
                            onClick={() => setCollagePaper(p)}
                            className={`min-h-[34px] rounded-md text-xs font-semibold cursor-pointer ${
                              collagePaper === p ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                            }`}
                          >
                            {p === 'A4' ? 'A4' : '4×6'}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        {lang === 'hi' ? 'बैकग्राउंड रंग' : 'Background'}
                      </label>
                      <div className="flex items-center gap-1.5 pt-1">
                        {COLLAGE_BG_COLORS.map((hex) => (
                          <button
                            key={hex}
                            type="button"
                            onClick={() => setCollageBgColor(hex)}
                            style={{ backgroundColor: hex }}
                            className={`w-7 h-7 rounded-lg border-2 cursor-pointer ${
                              collageBgColor === hex ? 'border-blue-600 scale-105' : 'border-slate-300'
                            }`}
                            aria-label={`Background ${hex}`}
                          />
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] text-slate-600">
                        <span>{lang === 'hi' ? 'फोटो गैप' : 'Gap Spacing'}</span>
                        <span className="font-mono">{collageGapMm} mm</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={15}
                        value={collageGapMm}
                        onChange={(e) => setCollageGapMm(Number(e.target.value))}
                        className="w-full"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] text-slate-600">
                        <span>{lang === 'hi' ? 'कोने गोल करें' : 'Corner Radius'}</span>
                        <span className="font-mono">{collageRadiusPx}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={collageRadiusPx}
                        onChange={(e) => setCollageRadiusPx(Number(e.target.value))}
                        className="w-full"
                      />
                    </div>
                  </div>

                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={collageBorder}
                      onChange={(e) => setCollageBorder(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-blue-600"
                    />
                    <span>{lang === 'hi' ? 'फ्रेम बॉर्डर लाइन दिखाएं' : 'Show Thin Photo Frame Border'}</span>
                  </label>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {lang === 'hi' ? 'पेपर क्वालिटी (Printer Auto Setting)' : 'Paper Quality'}
                    </label>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                      {PAPER_QUALITY_OPTIONS.map((pq) => (
                        <button
                          key={pq.id}
                          type="button"
                          onClick={() => setCollagePaperType(pq.id)}
                          className={`rounded-lg border px-2 py-1.5 text-[11px] font-semibold cursor-pointer ${
                            collagePaperType === pq.id
                              ? 'border-blue-600 bg-blue-50 text-blue-800'
                              : 'border-slate-200 bg-white text-slate-700'
                          }`}
                        >
                          {lang === 'hi' ? pq.labelHi : pq.labelEn}
                        </button>
                      ))}
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={!hasFilledSlot || Boolean(busyMsg)}
                    onClick={() => void handleExportCollagePdf()}
                    className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 cursor-pointer disabled:opacity-50"
                  >
                    <Check className="w-4 h-4" />
                    <span>
                      {lang === 'hi'
                        ? `कोलाज सेव करें व प्रिंट करें (${collagePaper === 'A4' ? 'A4' : '4×6'})`
                        : `Create & Print Collage (${collagePaper === 'A4' ? 'A4' : '4×6'})`}
                    </span>
                  </button>
                </div>

                <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-slate-100 p-4 flex flex-col items-center">
                  <div className="w-full flex items-center justify-between text-xs text-slate-600 mb-3">
                    <span className="font-semibold text-slate-800">
                      {lang === 'hi' ? 'लाइव कोलाज प्रीव्यू' : 'Live Collage Preview'}
                    </span>
                    <span className="font-mono">
                      {collagePaper === 'A4' ? 'A4 Sheet' : '4×6 Photo'} · {slotCount} slots
                    </span>
                  </div>
                  {collagePreviewUrl ? (
                    <div className="bg-white rounded-lg border border-slate-200 p-2 shadow-xs max-w-sm w-full">
                      <img src={collagePreviewUrl} alt="Collage live preview" className="w-full h-auto" />
                    </div>
                  ) : (
                    <div className="py-16 text-center text-xs text-slate-500">
                      {lang === 'hi'
                        ? 'कोलाज प्रीव्यू लोड हो रहा है...'
                        : 'Loading collage preview...'}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

          {/* TAB 2: MIXED MULTI-PERSON PHOTO & CUSTOM IMAGE SHEET COMPOSER */}
          {mode === 'passport' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-6 space-y-4">
                {/* Action Bar: Add passport photo(s), separate/other images, camera on 1 page */}
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-bold text-slate-900">
                        {lang === 'hi'
                          ? '1 ही पेज पर पासपोर्ट फोटो + कोई अलग इमेज साथ प्रिंट करें'
                          : 'Combine Passport Photos + Other Image(s) on 1 Page'}
                      </h3>
                      <p className="text-[11px] text-slate-500">
                        {lang === 'hi'
                          ? 'पासपोर्ट फोटो (1 या कई लोगों की) + कोई भी अलग फोटो, कार्ड या डॉक्यूमेंट एक ही पेज पर सेट करें'
                          : 'Mix passport photos (1 or multiple people) with any separate photo or document on one sheet'}
                      </p>
                    </div>
                    {photoItems.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setPhotoItems([])}
                        className="text-[11px] font-semibold text-red-700 hover:underline cursor-pointer"
                      >
                        {lang === 'hi' ? 'सब हटाएं' : 'Clear All'}
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <label className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer">
                      <Plus className="w-3.5 h-3.5" />
                      <span>{lang === 'hi' ? '+ पासपोर्ट फोटो (35×45mm)' : '+ Add Passport Photo'}</span>
                      <input
                        type="file"
                        accept="image/*,.pdf"
                        multiple
                        className="hidden"
                        onChange={(e) => {
                          const files = Array.from(e.target.files || []);
                          e.target.value = '';
                          if (files.length > 0) void handleAddMultiPhotoFiles(files, false);
                        }}
                      />
                    </label>
                    <label className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-3 text-xs font-semibold text-blue-800 hover:bg-blue-100 cursor-pointer">
                      <ImagePlus className="w-3.5 h-3.5" />
                      <span>
                        {lang === 'hi' ? '+ अलग इमेज / डॉक्यूमेंट (साथ में)' : '+ Add Other Image (Same Page)'}
                      </span>
                      <input
                        type="file"
                        accept="image/*,.pdf"
                        multiple
                        className="hidden"
                        onChange={(e) => {
                          const files = Array.from(e.target.files || []);
                          e.target.value = '';
                          if (files.length > 0) void handleAddMultiPhotoFiles(files, true);
                        }}
                      />
                    </label>
                    <label className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer">
                      <Camera className="w-3.5 h-3.5 text-blue-600" />
                      <span>{lang === 'hi' ? 'कैमरा' : 'Camera'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        capture="user"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          if (f) void handlePickedSourceFile(f, 'passport');
                        }}
                      />
                    </label>
                  </div>
                </div>

                {/* Individual Photo Items with Copies, Preset/Manual Size & Fit */}
                {photoItems.length > 0 && (
                  <div className="space-y-2.5 max-h-[300px] overflow-y-auto pr-1">
                    {photoItems.map((item, idx) => {
                      const matchingPreset = PHOTO_ITEM_PRESETS.find(
                        (p) =>
                          Math.abs(p.w - item.widthMm) < 0.5 &&
                          Math.abs(p.h - item.heightMm) < 0.5
                      );
                      return (
                        <div
                          key={item.id}
                          className="rounded-xl border border-slate-200 bg-white p-3 space-y-2.5 shadow-2xs"
                        >
                          <div className="flex items-start justify-between gap-2.5">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <img
                                src={item.dataUrl}
                                alt={item.name}
                                className="w-12 h-14 rounded-lg border border-slate-200 object-cover bg-slate-50 shrink-0"
                              />
                              <div className="min-w-0">
                                <input
                                  type="text"
                                  value={item.name}
                                  onChange={(e) =>
                                    setPhotoItems((prev) =>
                                      prev.map((x) =>
                                        x.id === item.id ? { ...x, name: e.target.value } : x
                                      )
                                    )
                                  }
                                  className="w-full text-xs font-bold text-slate-900 bg-transparent border-b border-transparent focus:border-blue-500 focus:outline-none truncate"
                                  placeholder={`Photo ${idx + 1}`}
                                />
                                <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px]">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openCropperWithImage(
                                        item.dataUrl,
                                        'passport',
                                        'passport',
                                        item.id
                                      )
                                    }
                                    className="font-semibold text-blue-700 hover:underline cursor-pointer inline-flex items-center gap-1"
                                  >
                                    <Scissors className="w-3 h-3" />
                                    <span>{lang === 'hi' ? 'क्रॉप' : 'Crop'}</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setPhotoItems((prev) =>
                                        prev.map((x) =>
                                          x.id === item.id
                                            ? {
                                                ...x,
                                                fitMode: x.fitMode === 'contain' ? 'cover' : 'contain',
                                              }
                                            : x
                                        )
                                      )
                                    }
                                    className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 cursor-pointer"
                                  >
                                    {item.fitMode === 'contain'
                                      ? lang === 'hi'
                                        ? 'फुल इमेज'
                                        : 'No Crop (Fit)'
                                      : lang === 'hi'
                                      ? 'फिल क्रॉप'
                                      : 'Fill Box'}
                                  </button>
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <div className="flex items-center rounded-lg border border-slate-300 bg-slate-50">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPhotoItems((prev) =>
                                      prev.map((x) =>
                                        x.id === item.id
                                          ? { ...x, quantity: Math.max(0, x.quantity - 1) }
                                          : x
                                      )
                                    )
                                  }
                                  className="px-2 py-1 text-xs font-bold text-slate-700 hover:bg-slate-200 rounded-l-lg cursor-pointer"
                                >
                                  −
                                </button>
                                <input
                                  type="number"
                                  min={0}
                                  max={100}
                                  value={item.quantity}
                                  onChange={(e) =>
                                    setPhotoItems((prev) =>
                                      prev.map((x) =>
                                        x.id === item.id
                                          ? {
                                              ...x,
                                              quantity: Math.max(
                                                0,
                                                Math.min(100, Number(e.target.value) || 0)
                                              ),
                                            }
                                          : x
                                      )
                                    )
                                  }
                                  className="w-11 text-center text-xs font-mono font-bold text-slate-900 bg-white py-1 focus:outline-none"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPhotoItems((prev) =>
                                      prev.map((x) =>
                                        x.id === item.id
                                          ? { ...x, quantity: Math.min(100, x.quantity + 1) }
                                          : x
                                      )
                                    )
                                  }
                                  className="px-2 py-1 text-xs font-bold text-slate-700 hover:bg-slate-200 rounded-r-lg cursor-pointer"
                                >
                                  +
                                </button>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  setPhotoItems((prev) => prev.filter((x) => x.id !== item.id))
                                }
                                className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg cursor-pointer"
                                aria-label="Remove photo item"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          {/* Size Preset + Manual Width x Height (mm) */}
                          <div className="grid grid-cols-12 gap-2 items-center">
                            <div className="col-span-6">
                              <select
                                value={matchingPreset?.id || 'custom'}
                                onChange={(e) => {
                                  const sel = PHOTO_ITEM_PRESETS.find((p) => p.id === e.target.value);
                                  if (sel) {
                                    setPhotoItems((prev) =>
                                      prev.map((x) =>
                                        x.id === item.id
                                          ? { ...x, widthMm: sel.w, heightMm: sel.h }
                                          : x
                                      )
                                    );
                                  }
                                }}
                                className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-[11px] font-semibold text-slate-800"
                              >
                                {PHOTO_ITEM_PRESETS.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.label}
                                  </option>
                                ))}
                                <option value="custom">
                                  {lang === 'hi' ? 'मैनुअल साइज़ (mm)' : 'Custom Manual Size'}
                                </option>
                              </select>
                            </div>
                            <div className="col-span-3">
                              <div className="relative">
                                <input
                                  type="number"
                                  min={10}
                                  max={290}
                                  value={Math.round(item.widthMm)}
                                  onChange={(e) =>
                                    setPhotoItems((prev) =>
                                      prev.map((x) =>
                                        x.id === item.id
                                          ? {
                                              ...x,
                                              widthMm: Math.max(
                                                10,
                                                Math.min(290, Number(e.target.value) || 35)
                                              ),
                                            }
                                          : x
                                      )
                                    )
                                  }
                                  title="Width (mm)"
                                  className="w-full rounded-lg border border-slate-300 px-2 py-1.5 pr-6 text-[11px] font-mono font-semibold text-slate-900"
                                />
                                <span className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[9px] text-slate-400">
                                  W
                                </span>
                              </div>
                            </div>
                            <div className="col-span-3">
                              <div className="relative">
                                <input
                                  type="number"
                                  min={10}
                                  max={410}
                                  value={Math.round(item.heightMm)}
                                  onChange={(e) =>
                                    setPhotoItems((prev) =>
                                      prev.map((x) =>
                                        x.id === item.id
                                          ? {
                                              ...x,
                                              heightMm: Math.max(
                                                10,
                                                Math.min(410, Number(e.target.value) || 45)
                                              ),
                                            }
                                          : x
                                      )
                                    )
                                  }
                                  title="Height (mm)"
                                  className="w-full rounded-lg border border-slate-300 px-2 py-1.5 pr-6 text-[11px] font-mono font-semibold text-slate-900"
                                />
                                <span className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[9px] text-slate-400">
                                  H
                                </span>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Sheet Paper Size + Single-Page Fit */}
                <div className="space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        {lang === 'hi' ? 'शीट साइज़ (Paper Size)' : 'Sheet Size'}
                      </label>
                      <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                        {(['A4', 'A3', 'Photo_4x6'] as const).map((p) => (
                          <button
                            key={p}
                            type="button"
                            onClick={() => setPhotoPaper(p)}
                            className={`min-h-[34px] rounded-md text-xs font-semibold cursor-pointer ${
                              photoPaper === p
                                ? 'bg-white text-slate-900 shadow-xs'
                                : 'text-slate-600'
                            }`}
                          >
                            {p === 'Photo_4x6' ? '4×6' : p}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="flex items-end justify-between gap-3">
                      <div className="flex-1">
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                          {lang === 'hi' ? 'फोटो गैप (mm)' : 'Gap (mm)'}
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={15}
                          value={photoGapMm}
                          onChange={(e) =>
                            setPhotoGapMm(Math.max(0, Math.min(15, Number(e.target.value) || 0)))
                          }
                          className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-mono font-semibold text-slate-900"
                        />
                      </div>
                      <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-800 pb-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={photoBorder}
                          onChange={(e) => setPhotoBorder(e.target.checked)}
                          className="h-4 w-4 rounded border-slate-300 text-blue-600"
                        />
                        <span>{lang === 'hi' ? 'कट बॉर्डर' : 'Cut Line'}</span>
                      </label>
                    </div>
                  </div>

                  <label className="flex items-center justify-between gap-2 rounded-xl border border-blue-200 bg-blue-50/70 px-3 py-2 cursor-pointer">
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={photoForceSinglePage}
                        onChange={(e) => setPhotoForceSinglePage(e.target.checked)}
                        className="h-4 w-4 rounded border-blue-400 text-blue-600"
                      />
                      <div>
                        <span className="block text-xs font-bold text-slate-900">
                          {lang === 'hi'
                            ? 'सभी फोटो व अलग इमेज को 1 ही पेज में फिट करें'
                            : 'Fit All Photos & Other Images on 1 Page'}
                        </span>
                        <span className="block text-[10px] text-slate-600">
                          {lang === 'hi'
                            ? 'जगह कम पड़ने पर सभी को ऑटो-स्केल करके एक ही पेज पर सेट कर देता है'
                            : 'Automatically scales items proportionally if needed so nothing spills to page 2'}
                        </span>
                      </div>
                    </div>
                    {photoForceSinglePage && (photoLayoutInfo.scaleApplied ?? 1) < 0.999 && (
                      <span className="rounded bg-blue-100 px-2 py-0.5 text-[10px] font-mono font-bold text-blue-800 shrink-0">
                        {Math.round((photoLayoutInfo.scaleApplied ?? 1) * 100)}%
                      </span>
                    )}
                  </label>
                </div>

                {/* Paper Type Selector (Normal / 80 GSM / 100 GSM / Glossy) */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    {lang === 'hi'
                      ? 'पेपर क्वालिटी चुनें (ऑटो प्रिंटर सेटिंग सहित)'
                      : 'Paper Quality (Auto Printer Setting)'}
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {PAPER_QUALITY_OPTIONS.map((pq) => {
                      const extra =
                        pq.id === 'gsm_80'
                          ? pricing?.paper80GsmExtra ?? 1
                          : pq.id === 'gsm_100'
                          ? pricing?.paper100GsmExtra ?? 3
                          : pq.id === 'glossy'
                          ? pricing?.paperGlossyExtra ?? 15
                          : 0;
                      return (
                        <button
                          key={pq.id}
                          type="button"
                          onClick={() => setPhotoPaperType(pq.id)}
                          className={`rounded-xl border px-3 py-2 text-left cursor-pointer transition-colors ${
                            photoPaperType === pq.id
                              ? 'border-blue-600 bg-blue-50 text-blue-900'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center justify-between text-xs font-bold">
                            <span>{lang === 'hi' ? pq.labelHi : pq.labelEn}</span>
                            <span className="font-mono text-[11px]">
                              {extra > 0 ? `+₹${extra}` : '₹0'}
                            </span>
                          </div>
                          <span className="block text-[10px] text-slate-500 mt-0.5">
                            {lang === 'hi' ? 'प्रिंटर मोड:' : 'Printer:'}{' '}
                            {pq.id === 'glossy'
                              ? 'High Photo Glossy'
                              : 'Photo Sheet High Color'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Live Per-Photo Billing Breakdown */}
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-800">
                    <span>
                      {photoLayoutInfo.totalPhotos} {lang === 'hi' ? 'फोटो' : 'photos'} × ₹
                      {photoPricingEstimate.unitPhotoRate}/photo
                    </span>
                    <span className="font-mono">₹{photoPricingEstimate.photosCost.toFixed(2)}</span>
                  </div>
                  <div className="flex items-center justify-between text-xs text-slate-600">
                    <span>
                      {photoLayoutInfo.totalPages} {lang === 'hi' ? 'शीट' : 'sheet(s)'} (
                      {photoPaper === 'Photo_4x6' ? '4×6' : photoPaper} ·{' '}
                      {PAPER_QUALITY_OPTIONS.find((p) => p.id === photoPaperType)?.labelEn})
                    </span>
                    <span className="font-mono">
                      {photoPricingEstimate.sheetsCost > 0
                        ? `+₹${photoPricingEstimate.sheetsCost.toFixed(2)}`
                        : '₹0.00'}
                    </span>
                  </div>
                  <div className="border-t border-emerald-200 pt-1.5 flex items-center justify-between text-sm font-bold text-emerald-900">
                    <span>{lang === 'hi' ? 'अनुमानित प्रिंट बिल' : 'Estimated Photo Total'}</span>
                    <span className="font-mono">₹{photoPricingEstimate.total.toFixed(2)}</span>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={photoLayoutInfo.totalPhotos === 0 || Boolean(busyMsg)}
                  onClick={() => void handleExportMultiPhotoPdf()}
                  className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 cursor-pointer disabled:opacity-50"
                >
                  <Check className="w-4 h-4" />
                  <span>
                    {lang === 'hi'
                      ? `${photoLayoutInfo.totalPhotos} फोटो शीट बनाएं व प्रिंट करें (${photoLayoutInfo.totalPages} पेज)`
                      : `Create & Print ${photoLayoutInfo.totalPhotos} Photos (${photoLayoutInfo.totalPages} Sheet)`}
                  </span>
                </button>
              </div>

              <div className="lg:col-span-6 rounded-xl border border-slate-200 bg-slate-100 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 mb-3">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-800">
                      {lang === 'hi' ? 'लाइव शीट प्रीव्यू' : 'Live Sheet Preview'}
                    </span>
                    {photoLayoutInfo.totalPhotos > 0 && photoLayoutInfo.totalPages === 1 && (
                      <span className="rounded bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                        {photoLayoutInfo.scaleApplied < 0.999
                          ? lang === 'hi'
                            ? `1 पेज ऑटो-फिट (${Math.round(photoLayoutInfo.scaleApplied * 100)}%)`
                            : `1-Page Auto-Fit (${Math.round(photoLayoutInfo.scaleApplied * 100)}%)`
                          : lang === 'hi'
                          ? '1 पेज पर फिट'
                          : 'Fits on 1 Page'}
                      </span>
                    )}
                  </div>
                  <span className="font-mono tabular-nums">
                    {photoLayoutInfo.totalPhotos} photos · {photoLayoutInfo.totalPages}{' '}
                    {lang === 'hi' ? 'पेज' : 'sheet(s)'}
                  </span>
                </div>
                {photoPreviewUrls.length > 0 ? (
                  <div
                    className={`grid gap-3 max-h-[540px] overflow-y-auto ${
                      photoPreviewUrls.length === 1 ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'
                    }`}
                  >
                    {photoPreviewUrls.map((u, idx) => (
                      <div key={idx} className="bg-white rounded-lg border border-slate-200 p-2 shadow-xs">
                        <img src={u} alt={`Photo sheet ${idx + 1}`} className="w-full h-auto" />
                        <span className="mt-1 block text-center text-[11px] font-mono text-slate-500">
                          Sheet {idx + 1} / {photoPreviewUrls.length}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="py-20 text-center text-xs text-slate-500">
                    {lang === 'hi'
                      ? 'प्रीव्यू देखने के लिए ऊपर से पासपोर्ट फोटो या कोई अलग इमेज जोड़ें।'
                      : 'Upload passport photos or any separate image on the left to preview 1-page layout.'}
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
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer">
                      <Plus className="w-4 h-4" />
                      <span>{lang === 'hi' ? 'इमेज जोड़ें' : 'Add Images / PDF'}</span>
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
                    <label className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer">
                      <Camera className="w-4 h-4 text-blue-600" />
                      <span>{lang === 'hi' ? 'कैमरा' : 'Camera'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handlePickedSourceFile(f, 'grid');
                        }}
                      />
                    </label>
                  </div>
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

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {lang === 'hi' ? 'पेपर क्वालिटी' : 'Paper Quality'}
                    </label>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                      {PAPER_QUALITY_OPTIONS.map((pq) => (
                        <button
                          key={pq.id}
                          type="button"
                          onClick={() => setGridPaperType(pq.id)}
                          className={`rounded-lg border px-2 py-1.5 text-[11px] font-semibold cursor-pointer ${
                            gridPaperType === pq.id
                              ? 'border-blue-600 bg-blue-50 text-blue-800'
                              : 'border-slate-200 bg-white text-slate-700'
                          }`}
                        >
                          {lang === 'hi' ? pq.labelHi : pq.labelEn}
                        </button>
                      ))}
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
                    <div className="flex items-center gap-1.5 shrink-0">
                      <label className="min-h-[34px] inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer">
                        <Camera className="w-3 h-3 text-blue-600" />
                        <input
                          type="file"
                          accept="image/*"
                          capture="environment"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void handlePickedSourceFile(f, 'idFront');
                          }}
                        />
                      </label>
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
                    <div className="flex items-center gap-1.5 shrink-0">
                      <label className="min-h-[34px] inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer">
                        <Camera className="w-3 h-3 text-blue-600" />
                        <input
                          type="file"
                          accept="image/*"
                          capture="environment"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void handlePickedSourceFile(f, 'idBack');
                          }}
                        />
                      </label>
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
