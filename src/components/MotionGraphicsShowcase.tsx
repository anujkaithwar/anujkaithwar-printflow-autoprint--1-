import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Briefcase,
  FileText,
  Newspaper,
  Printer,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  Language,
  MotionGraphicsTemplateId,
  MotionIntensityLevel,
  ShopWebsiteTheme,
} from '../types';

export interface MotionTemplateMeta {
  id: MotionGraphicsTemplateId;
  titleHi: string;
  titleEn: string;
  descHi: string;
  descEn: string;
  backdropClass: string;
  accentSwatch: string;
}

export const MOTION_TEMPLATE_CATALOG: MotionTemplateMeta[] = [
  {
    id: 'ae_kinetic_prism',
    titleHi: 'काइनेटिक प्रिज्म (After Effects 3D)',
    titleEn: 'Kinetic Prism 3D',
    descHi: '3D फ्लोटिंग प्रिंट शीट्स, स्पेक्युलर लाइट-स्वीप और ज्योमेट्रिक प्रिज्म रिंग्स।',
    descEn: '3D floating print sheets, diagonal specular light-sweep & geometric prism rings.',
    backdropClass: 'bg-slate-950 text-white',
    accentSwatch: '#6366f1',
  },
  {
    id: 'ae_aurora_waves',
    titleHi: 'ऑरोरा वेव्स (लिक्विड ग्रेडिएंट)',
    titleEn: 'Aurora Waves',
    descHi: 'सॉफ्ट बहती लिक्विड ऑरोरा वेव्स, ग्लास कार्ड्स व ग्लो पार्टिकल्स।',
    descEn: 'Fluid organic aurora ribbons with luminous glass planes & bokeh particles.',
    backdropClass: 'bg-indigo-950 text-white',
    accentSwatch: '#06b6d4',
  },
  {
    id: 'ae_cyber_blueprint',
    titleHi: 'साइबर लेजर ब्लूप्रिंट',
    titleEn: 'Laser Blueprint',
    descHi: 'ड्राफ्टिंग ग्रिड, लाइव लेजर स्कैन बीम और सटीक प्रिंट वायरफ्रेम एनिमेशन।',
    descEn: 'Precision drafting grid with sweeping laser scan beam over A4 wireframe.',
    backdropClass: 'bg-slate-900 text-white',
    accentSwatch: '#10b981',
  },
  {
    id: 'ae_spotlight_reel',
    titleHi: 'स्पॉटलाइट सर्विस रील',
    titleEn: 'Spotlight Service Reel',
    descHi: 'प्रिंट, पोस्ट, रेज़्यूमे व फॉर्म सेवाओं का 3D इंटरैक्टिव शोकेस रील।',
    descEn: 'Interactive 3D showcase reel highlighting instant print, posts, resumes & forms.',
    backdropClass: 'bg-zinc-950 text-white',
    accentSwatch: '#f59e0b',
  },
  {
    id: 'ae_minimal_flip',
    titleHi: 'स्विस मिनिमल फ्लिप',
    titleEn: 'Swiss Minimal Flip',
    descHi: 'हाई-कंट्रास्ट लाइट एडिटोरियल स्टेज, पेपर-फोल्ड वेक्टर व क्रिस्प टाइप फ्लिप।',
    descEn: 'High-contrast crisp editorial stage with paper-fold vector & kinetic type flip.',
    backdropClass: 'bg-white text-slate-900',
    accentSwatch: '#0f172a',
  },
  {
    id: 'none',
    titleHi: 'मोशन बंद (Off)',
    titleEn: 'Motion Disabled (Off)',
    descHi: 'केवल सादा क्लासिक हेडर दिखाएं (मोशन ग्राफिक्स बंद रखें)।',
    descEn: 'Hide the animated showcase stage and keep a flat compact header.',
    backdropClass: 'bg-slate-100 text-slate-700',
    accentSwatch: '#94a3b8',
  },
];

interface MotionGraphicsShowcaseProps {
  lang: Language;
  shopName: string;
  shopAddress?: string;
  shopTagline?: string;
  theme?: ShopWebsiteTheme;
  compactPreview?: boolean;
  resumeEnabled?: boolean;
  servicesEnabled?: boolean;
  postsCount?: number;
  onQuickAction?: (tab: 'print' | 'posts' | 'resume' | 'services') => void;
  onUploadClick?: () => void;
}

interface ParticleSeed {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  shape: 'circle' | 'diamond' | 'tri';
  useAccent: boolean;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '').trim();
  let r = 79;
  let g = 70;
  let b = 229;
  if (clean.length === 3) {
    r = parseInt(clean[0] + clean[0], 16) || r;
    g = parseInt(clean[1] + clean[1], 16) || g;
    b = parseInt(clean[2] + clean[2], 16) || b;
  } else if (clean.length >= 6) {
    r = parseInt(clean.slice(0, 2), 16) || r;
    g = parseInt(clean.slice(2, 4), 16) || g;
    b = parseInt(clean.slice(4, 6), 16) || b;
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export const MotionGraphicsShowcase: React.FC<MotionGraphicsShowcaseProps> = ({
  lang,
  shopName,
  shopAddress,
  shopTagline,
  theme,
  compactPreview = false,
  resumeEnabled = true,
  servicesEnabled = true,
  postsCount = 0,
  onQuickAction,
  onUploadClick,
}) => {
  const motionEnabled = theme?.motionEnabled !== false;
  const templateId: MotionGraphicsTemplateId =
    theme?.motionTemplateId || 'ae_kinetic_prism';
  const intensity: MotionIntensityLevel = theme?.motionIntensity || 'balanced';
  const showParticles = theme?.motionParticles !== false;
  const showInteractiveCards = theme?.motionShowInteractiveCards !== false;

  const primaryColor = theme?.primaryColor || '#4f46e5';
  const accentColor = theme?.accentColor || '#059669';

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLElement | null>(null);
  const [tilt, setTilt] = useState<{ rx: number; ry: number }>({ rx: 0, ry: 0 });
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReducedMotion(mq.matches);
    sync();
    mq.addEventListener?.('change', sync);
    return () => mq.removeEventListener?.('change', sync);
  }, []);

  const isLightMinimal = templateId === 'ae_minimal_flip';
  const isDisabled = !motionEnabled || templateId === 'none';

  // Canvas Geometric Particle & Bokeh Layer (composited smoothly, pauses when hidden/reduced motion)
  useEffect(() => {
    if (isDisabled || !showParticles || reducedMotion) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const count = compactPreview
      ? 16
      : intensity === 'dynamic'
      ? 34
      : intensity === 'subtle'
      ? 14
      : 22;
    const speedScale =
      intensity === 'dynamic' ? 1.55 : intensity === 'subtle' ? 0.55 : 1.0;

    let width = canvas.clientWidth || 800;
    let height = canvas.clientHeight || 360;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      if (!canvas) return;
      width = canvas.clientWidth || 800;
      height = canvas.clientHeight || 360;
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const seeds: ParticleSeed[] = Array.from({ length: count }, (_, i) => ({
      x: ((i * 97) % 100) / 100 * width,
      y: ((i * 53) % 100) / 100 * height,
      vx: (((i % 7) - 3) * 0.14 + 0.08) * speedScale,
      vy: (((i % 5) - 2) * 0.12 - 0.1) * speedScale,
      size: 2.2 + (i % 5) * 1.1,
      alpha: isLightMinimal ? 0.18 + (i % 4) * 0.06 : 0.22 + (i % 4) * 0.09,
      shape: i % 3 === 0 ? 'diamond' : i % 3 === 1 ? 'tri' : 'circle',
      useAccent: i % 2 === 1,
    }));

    let rafId = 0;
    let running = true;

    const renderFrame = () => {
      if (!running) return;
      if (document.visibilityState === 'visible') {
        ctx.clearRect(0, 0, width, height);
        for (let i = 0; i < seeds.length; i++) {
          const p = seeds[i];
          p.x += p.vx;
          p.y += p.vy;
          if (p.x < -20) p.x = width + 20;
          if (p.x > width + 20) p.x = -20;
          if (p.y < -20) p.y = height + 20;
          if (p.y > height + 20) p.y = -20;

          const color = p.useAccent
            ? hexToRgba(accentColor, p.alpha)
            : hexToRgba(primaryColor, p.alpha);
          ctx.fillStyle = color;
          ctx.strokeStyle = color;
          ctx.lineWidth = 1;

          if (p.shape === 'circle') {
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
            ctx.fill();
          } else if (p.shape === 'diamond') {
            ctx.save();
            ctx.translate(p.x, p.y);
            ctx.rotate(Math.PI / 4);
            ctx.strokeRect(-p.size, -p.size, p.size * 2, p.size * 2);
            ctx.restore();
          } else {
            ctx.beginPath();
            ctx.moveTo(p.x, p.y - p.size * 1.2);
            ctx.lineTo(p.x + p.size * 1.1, p.y + p.size);
            ctx.lineTo(p.x - p.size * 1.1, p.y + p.size);
            ctx.closePath();
            ctx.stroke();
          }
        }
      }
      rafId = window.requestAnimationFrame(renderFrame);
    };

    window.addEventListener('resize', resize);
    rafId = window.requestAnimationFrame(renderFrame);

    return () => {
      running = false;
      window.removeEventListener('resize', resize);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [
    isDisabled,
    showParticles,
    reducedMotion,
    intensity,
    compactPreview,
    primaryColor,
    accentColor,
    isLightMinimal,
  ]);

  const actionTiles = useMemo(() => {
    const items: Array<{
      id: 'print' | 'posts' | 'resume' | 'services';
      titleHi: string;
      titleEn: string;
      subHi: string;
      subEn: string;
      icon: React.ReactNode;
      color: string;
    }> = [
      {
        id: 'print',
        titleHi: 'तुरंत प्रिंट व फोटो',
        titleEn: 'Instant Print & Photo',
        subHi: 'PDF, Word व पासपोर्ट फोटो ऑटो-प्रिंट',
        subEn: 'PDF, Word & photo auto-print',
        icon: <Printer className="w-4 h-4" />,
        color: primaryColor,
      },
      {
        id: 'posts',
        titleHi: `योजनाएं व पोस्ट${postsCount > 0 ? ` (${postsCount})` : ''}`,
        titleEn: `Updates & Posts${postsCount > 0 ? ` (${postsCount})` : ''}`,
        subHi: 'ताज़ा नोटिस, जॉब्स और डायरेक्ट लिंक',
        subEn: 'Latest notices, schemes & direct apply',
        icon: <Newspaper className="w-4 h-4" />,
        color: accentColor,
      },
    ];
    if (resumeEnabled) {
      items.push({
        id: 'resume',
        titleHi: 'फ्री AI रेज़्यूमे बिल्डर',
        titleEn: 'Free Resume Builder',
        subHi: 'मिनटों में CV बनाएं · केवल प्रिंट शुल्क',
        subEn: 'Build CV free · pay only to print',
        icon: <FileText className="w-4 h-4" />,
        color: primaryColor,
      });
    }
    if (servicesEnabled) {
      items.push({
        id: 'services',
        titleHi: 'ऑनलाइन फॉर्म व ई-स्टाम्प',
        titleEn: 'Online Forms & e-Stamp',
        subHi: 'सरकारी/प्राइवेट फॉर्म व दस्तावेज़ सेवा',
        subEn: 'Custom forms & digital certificates',
        icon: <Briefcase className="w-4 h-4" />,
        color: accentColor,
      });
    }
    return items;
  }, [primaryColor, accentColor, postsCount, resumeEnabled, servicesEnabled]);

  if (isDisabled) {
    if (!compactPreview) return null;
    return (
      <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-center text-xs text-slate-600">
        {lang === 'hi'
          ? 'मोशन ग्राफिक्स शोकेस अभी बंद है — ऊपर से कोई भी After Effects टेम्पलेट चुनें।'
          : 'Motion Graphics showcase is currently disabled — pick an After Effects template above to preview.'}
      </div>
    );
  }

  const intensityClass =
    intensity === 'dynamic'
      ? 'pf-ae-intensity-dynamic'
      : intensity === 'subtle'
      ? 'pf-ae-intensity-subtle'
      : 'pf-ae-intensity-balanced';

  const defaultHeadline =
    lang === 'hi'
      ? `${shopName} — हाई-स्पीड डिजिटल प्रिंट एवं ऑनलाइन स्टूडियो`
      : `${shopName} — High-Speed Print & Digital Services Studio`;
  const defaultSubtext =
    shopTagline?.trim() ||
    (lang === 'hi'
      ? 'फाइल अपलोड करें, प्रीव्यू देखें, तुरंत UPI से भुगतान करें और कुछ ही सेकंड में प्रिंट प्राप्त करें।'
      : 'Upload documents or photos, inspect live preview, pay securely, and pick up your prints in seconds.');

  const headline = theme?.motionShowcaseHeadline?.trim() || defaultHeadline;
  const subtext = theme?.motionShowcaseSubtext?.trim() || defaultSubtext;

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (reducedMotion || compactPreview || e.pointerType !== 'mouse') return;
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return;
    const nx = (e.clientX - rect.left) / rect.width - 0.5;
    const ny = (e.clientY - rect.top) / rect.height - 0.5;
    const maxDeg = intensity === 'dynamic' ? 5.5 : intensity === 'subtle' ? 2 : 3.5;
    setTilt({ rx: Number((-ny * maxDeg).toFixed(2)), ry: Number((nx * maxDeg).toFixed(2)) });
  };

  const handlePointerLeave = () => {
    if (tilt.rx !== 0 || tilt.ry !== 0) setTilt({ rx: 0, ry: 0 });
  };

  const stageBgClass =
    templateId === 'ae_aurora_waves'
      ? 'bg-slate-950 text-white border-indigo-500/30'
      : templateId === 'ae_cyber_blueprint'
      ? 'bg-[#07111e] text-white border-emerald-500/30'
      : templateId === 'ae_spotlight_reel'
      ? 'bg-zinc-950 text-white border-amber-500/30'
      : templateId === 'ae_minimal_flip'
      ? 'bg-white text-slate-900 border-slate-900/15 shadow-sm'
      : 'bg-slate-950 text-white border-white/15';

  const textMutedClass = isLightMinimal ? 'text-slate-600' : 'text-slate-300';
  const cardSurfaceClass = isLightMinimal
    ? 'border-slate-200 bg-slate-50/90 hover:bg-white hover:border-slate-400 text-slate-900'
    : 'border-white/15 bg-white/8 hover:bg-white/14 hover:border-white/30 text-white backdrop-blur-md';

  return (
    <section
      ref={stageRef}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      aria-label="Motion Graphics Studio Showcase"
      className={`relative overflow-hidden rounded-2xl border ${stageBgClass} ${intensityClass} ${
        compactPreview ? 'p-4 sm:p-5' : 'p-5 sm:p-8'
      }`}
    >
      {/* Dynamic Backdrop Layers per After Effects Template */}
      {templateId === 'ae_kinetic_prism' && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <div
            className="pf-ae-beam-pulse absolute -top-24 -left-16 h-72 w-72 rounded-full blur-3xl"
            style={{ background: hexToRgba(primaryColor, 0.34) }}
          />
          <div
            className="pf-ae-beam-pulse absolute -bottom-24 right-4 h-72 w-72 rounded-full blur-3xl"
            style={{ background: hexToRgba(accentColor, 0.28), animationDelay: '1.2s' }}
          />
          <div
            className="pf-ae-sweep absolute inset-y-0 w-1/3"
            style={{
              background: `linear-gradient(90deg, transparent, ${hexToRgba('#ffffff', 0.14)}, transparent)`,
            }}
          />
        </div>
      )}

      {templateId === 'ae_aurora_waves' && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <div
            className="pf-ae-aurora absolute -inset-12 opacity-60 blur-3xl"
            style={{
              background: `radial-gradient(circle at 20% 30%, ${hexToRgba(
                primaryColor,
                0.52
              )}, transparent 55%), radial-gradient(circle at 80% 70%, ${hexToRgba(
                accentColor,
                0.48
              )}, transparent 55%)`,
            }}
          />
          <svg
            viewBox="0 0 1200 320"
            preserveAspectRatio="none"
            className="pf-ae-aurora absolute bottom-0 left-0 w-full h-44 opacity-30"
          >
            <path
              d="M0,192 C240,96 420,288 720,176 C960,88 1080,224 1200,144 L1200,320 L0,320 Z"
              fill={primaryColor}
            />
            <path
              d="M0,240 C300,150 540,300 860,190 C1040,130 1120,210 1200,190 L1200,320 L0,320 Z"
              fill={accentColor}
              opacity="0.7"
            />
          </svg>
        </div>
      )}

      {templateId === 'ae_cyber_blueprint' && (
        <div
          className="pointer-events-none absolute inset-0 opacity-35"
          style={{
            backgroundImage: `linear-gradient(to right, ${hexToRgba(
              accentColor,
              0.22
            )} 1px, transparent 1px), linear-gradient(to bottom, ${hexToRgba(
              accentColor,
              0.22
            )} 1px, transparent 1px)`,
            backgroundSize: '32px 32px',
          }}
        />
      )}

      {templateId === 'ae_spotlight_reel' && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <div
            className="pf-ae-beam-pulse absolute -top-28 left-1/3 h-80 w-96 rounded-full blur-3xl"
            style={{ background: hexToRgba(primaryColor, 0.36) }}
          />
          <div
            className="pf-ae-sweep absolute inset-y-0 w-1/4"
            style={{
              background: `linear-gradient(90deg, transparent, ${hexToRgba(
                accentColor,
                0.22
              )}, transparent)`,
            }}
          />
        </div>
      )}

      {templateId === 'ae_minimal_flip' && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <div
            className="pf-ae-sweep absolute inset-y-0 w-1/3"
            style={{
              background: `linear-gradient(90deg, transparent, ${hexToRgba(
                primaryColor,
                0.08
              )}, transparent)`,
            }}
          />
        </div>
      )}

      {/* Optional HTML5 Canvas Geometric Particle Layer */}
      {showParticles && (
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 w-full h-full"
        />
      )}

      {/* Foreground Content Grid */}
      <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
        {/* Left Copy + Primary Studio Actions */}
        <div className="lg:col-span-7 space-y-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-semibold uppercase tracking-wider">
            <span
              className="inline-flex items-center gap-1.5"
              style={{ color: isLightMinimal ? primaryColor : '#ffffff' }}
            >
              <Sparkles className="w-3.5 h-3.5" style={{ color: accentColor }} />
              <span>{shopName}</span>
            </span>
            {shopAddress && (
              <>
                <span className={textMutedClass}>·</span>
                <span className={`${textMutedClass} truncate max-w-[260px]`}>
                  {shopAddress}
                </span>
              </>
            )}
          </div>

          <h2
            key={`${templateId}-title`}
            className={`${
              templateId === 'ae_minimal_flip' ? 'pf-ae-flip-in' : 'pf-ae-reveal-up'
            } ${
              compactPreview ? 'text-lg sm:text-xl' : 'text-2xl sm:text-3xl lg:text-4xl'
            } font-extrabold tracking-tight leading-tight text-balance`}
          >
            {headline}
          </h2>

          <p
            className={`${textMutedClass} ${
              compactPreview ? 'text-xs' : 'text-sm sm:text-base'
            } leading-relaxed max-w-xl`}
          >
            {subtext}
          </p>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => {
                if (onUploadClick) onUploadClick();
                else if (onQuickAction) onQuickAction('print');
              }}
              style={{ backgroundColor: primaryColor }}
              className="min-h-[42px] inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-semibold text-white shadow-md hover:brightness-110 transition-all whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              <span>
                {lang === 'hi' ? 'फाइल अपलोड व प्रिंट करें' : 'Upload & Print Now'}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => onQuickAction?.('posts')}
              className={`min-h-[42px] inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isLightMinimal
                  ? 'border-slate-300 bg-white text-slate-900 hover:bg-slate-50'
                  : 'border-white/25 bg-white/10 text-white hover:bg-white/20'
              }`}
            >
              <Newspaper className="w-4 h-4" />
              <span>
                {lang === 'hi' ? 'पोस्ट व सरकारी योजनाएं' : 'Posts & Schemes'}
              </span>
            </button>
          </div>
        </div>

        {/* Right 3D Animated Print / Vector Composition Stage */}
        <div
          className="lg:col-span-5 flex items-center justify-center"
          style={{
            transform: reducedMotion
              ? undefined
              : `perspective(900px) rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)`,
            transition: 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          {templateId === 'ae_cyber_blueprint' ? (
            <div
              className={`relative w-full max-w-[300px] ${
                compactPreview ? 'h-40' : 'h-52 sm:h-56'
              } rounded-xl border border-emerald-400/40 bg-slate-950/80 p-4 overflow-hidden`}
            >
              {/* Corner registration crosshairs */}
              <span className="absolute top-2 left-2 w-3 h-3 border-t-2 border-l-2 border-emerald-400/70" />
              <span className="absolute top-2 right-2 w-3 h-3 border-t-2 border-r-2 border-emerald-400/70" />
              <span className="absolute bottom-2 left-2 w-3 h-3 border-b-2 border-l-2 border-emerald-400/70" />
              <span className="absolute bottom-2 right-2 w-3 h-3 border-b-2 border-r-2 border-emerald-400/70" />

              {/* Sweeping horizontal laser beam */}
              <div
                className="pf-ae-laser absolute left-2 right-2 h-0.5 rounded-full"
                style={{
                  backgroundColor: accentColor,
                  boxShadow: `0 0 14px 2px ${accentColor}`,
                }}
              />

              {/* Blueprint A4 Wireframe */}
              <div className="h-full flex flex-col justify-between">
                <div className="flex items-center justify-between text-[11px] font-mono text-emerald-300">
                  <span>A4 · 300 DPI</span>
                  <span>CMYK / B&W</span>
                </div>
                <div className="space-y-2 my-auto">
                  <div className="h-2.5 w-3/4 rounded bg-emerald-400/30" />
                  <div className="h-2 w-full rounded bg-white/15" />
                  <div className="h-2 w-5/6 rounded bg-white/15" />
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <div className="h-10 rounded border border-emerald-400/30 bg-emerald-500/10" />
                    <div className="h-10 rounded border border-white/15 bg-white/5" />
                  </div>
                </div>
                <div className="flex items-center justify-between text-[11px] font-mono text-slate-300">
                  <span>{lang === 'hi' ? 'रेडी टू प्रिंट' : 'Ready to Print'}</span>
                  <span style={{ color: accentColor }}>AUTO-QUEUE</span>
                </div>
              </div>
            </div>
          ) : templateId === 'ae_minimal_flip' ? (
            <div
              className={`relative w-full max-w-[300px] ${
                compactPreview ? 'h-40' : 'h-52 sm:h-56'
              } flex items-center justify-center`}
            >
              <div
                className="pf-ae-float w-48 sm:w-56 rounded-xl border-2 border-slate-900 bg-white p-4 shadow-[8px_8px_0px_0px_rgba(15,23,42,0.9)]"
              >
                <div className="flex items-center justify-between border-b border-slate-200 pb-2 mb-3">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-900">
                    {lang === 'hi' ? 'इंस्टेंट स्टूडियो' : 'Instant Studio'}
                  </span>
                  <Printer className="w-4 h-4 text-slate-900" />
                </div>
                <div className="space-y-2">
                  <div className="h-2.5 w-4/5 rounded-sm bg-slate-900" />
                  <div className="h-2 w-full rounded-sm bg-slate-200" />
                  <div className="h-2 w-2/3 rounded-sm bg-slate-200" />
                </div>
                <div
                  className="mt-4 h-8 rounded-md flex items-center justify-center text-[11px] font-bold text-white"
                  style={{ backgroundColor: primaryColor }}
                >
                  {lang === 'hi' ? 'प्रिंट · रेज़्यूमे · फॉर्म' : 'Print · Resume · Forms'}
                </div>
              </div>
            </div>
          ) : templateId === 'ae_spotlight_reel' ? (
            <div
              className={`relative w-full max-w-[320px] ${
                compactPreview ? 'h-40' : 'h-52 sm:h-56'
              } flex items-center justify-center`}
            >
              <div className="w-full space-y-2.5">
                {[
                  {
                    icon: <Printer className="w-3.5 h-3.5" />,
                    title: lang === 'hi' ? '01 · इंस्टेंट प्रिंट व फोटो' : '01 · Instant Print & Photo',
                    tag: 'PDF / DOCX',
                    anim: 'pf-ae-float',
                    tint: primaryColor,
                  },
                  {
                    icon: <FileText className="w-3.5 h-3.5" />,
                    title: lang === 'hi' ? '02 · फ्री रेज़्यूमे स्टूडियो' : '02 · Free Resume Studio',
                    tag: '8 TEMPLATES',
                    anim: 'pf-ae-float-alt',
                    tint: accentColor,
                  },
                  {
                    icon: <Briefcase className="w-3.5 h-3.5" />,
                    title: lang === 'hi' ? '03 · योजनाएं व ऑनलाइन फॉर्म' : '03 · Forms & Updates',
                    tag: 'FAST SUBMIT',
                    anim: 'pf-ae-float',
                    tint: primaryColor,
                  },
                ].map((row, idx) => (
                  <div
                    key={row.title}
                    style={{ animationDelay: `${idx * 220}ms` }}
                    className={`${row.anim} relative overflow-hidden rounded-xl border border-white/20 bg-white/10 backdrop-blur-md px-3.5 py-2.5 flex items-center justify-between gap-2 shadow-lg`}
                  >
                    <div
                      className="pf-ae-sweep pointer-events-none absolute inset-y-0 w-1/3"
                      style={{
                        background:
                          'linear-gradient(90deg, transparent, rgba(255,255,255,0.18), transparent)',
                        animationDelay: `${idx * 650}ms`,
                      }}
                    />
                    <span className="inline-flex items-center gap-2 text-xs font-bold text-white min-w-0 truncate">
                      <span
                        className="w-6 h-6 rounded-md flex items-center justify-center text-white shrink-0"
                        style={{ backgroundColor: row.tint }}
                      >
                        {row.icon}
                      </span>
                      <span className="truncate">{row.title}</span>
                    </span>
                    <span className="font-mono text-[10px] font-semibold text-amber-300 shrink-0">
                      {row.tag}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            /* 3D Stacked Print Sheets + Geometric SVG Orbit Prism (Kinetic Prism / Aurora) */
            <div
              className={`relative w-full max-w-[310px] ${
                compactPreview ? 'h-40' : 'h-52 sm:h-56'
              } flex items-center justify-center`}
            >
              {/* Concentric Orbit Ring SVG */}
              <svg
                viewBox="0 0 220 220"
                className="pf-ae-orbit absolute w-48 h-48 sm:w-56 sm:h-56 opacity-40 pointer-events-none"
              >
                <circle
                  cx="110"
                  cy="110"
                  r="98"
                  fill="none"
                  stroke={primaryColor}
                  strokeWidth="1.2"
                  strokeDasharray="8 10"
                />
                <circle
                  cx="110"
                  cy="110"
                  r="76"
                  fill="none"
                  stroke={accentColor}
                  strokeWidth="1"
                  strokeDasharray="4 8"
                />
              </svg>

              {/* Back floating card */}
              <div
                className="pf-ae-float-alt absolute right-4 top-3 w-36 rounded-xl border border-white/20 bg-white/10 backdrop-blur-md p-3 shadow-xl"
              >
                <div className="flex items-center justify-between text-[10px] font-semibold text-white/90 mb-2">
                  <span>{lang === 'hi' ? 'फोटो लैब' : 'Photo Print'}</span>
                  <span
                    className="w-2.5 h-2.5 rounded-sm"
                    style={{ backgroundColor: accentColor }}
                  />
                </div>
                <div className="h-14 rounded-lg bg-gradient-to-br from-white/20 to-white/5 border border-white/15" />
              </div>

              {/* Front floating primary document sheet */}
              <div
                className="pf-ae-float relative z-10 -translate-x-4 translate-y-3 w-48 rounded-xl border border-white/25 bg-slate-900/90 backdrop-blur-xl p-3.5 shadow-2xl overflow-hidden"
              >
                <div
                  className="pf-ae-sweep pointer-events-none absolute inset-y-0 w-1/2"
                  style={{
                    background:
                      'linear-gradient(90deg, transparent, rgba(255,255,255,0.22), transparent)',
                  }}
                />
                <div className="flex items-center justify-between text-[11px] font-bold text-white mb-2.5">
                  <span className="inline-flex items-center gap-1.5">
                    <Printer className="w-3.5 h-3.5" style={{ color: accentColor }} />
                    <span>{lang === 'hi' ? 'प्रिंट प्रीव्यू' : 'Print Studio'}</span>
                  </span>
                  <span className="font-mono text-[10px] text-slate-300">PDF / IMG</span>
                </div>
                <div className="space-y-1.5">
                  <div
                    className="h-2 w-4/5 rounded"
                    style={{ backgroundColor: hexToRgba(primaryColor, 0.85) }}
                  />
                  <div className="h-1.5 w-full rounded bg-white/20" />
                  <div className="h-1.5 w-5/6 rounded bg-white/15" />
                  <div className="h-1.5 w-2/3 rounded bg-white/15" />
                </div>
                <div className="mt-3 pt-2 border-t border-white/10 flex items-center justify-between text-[10px] font-semibold text-slate-200">
                  <span>{lang === 'hi' ? 'इंस्टेंट UPI' : 'Instant Pay'}</span>
                  <span style={{ color: accentColor }}>
                    {lang === 'hi' ? 'ऑटो प्रिंट' : 'Auto Print'}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Interactive Motion Cards Strip (Click-to-Switch Studio Tab) */}
      {showInteractiveCards && (
        <div
          className={`relative z-10 mt-5 pt-4 border-t ${
            isLightMinimal ? 'border-slate-200' : 'border-white/15'
          } grid grid-cols-1 sm:grid-cols-2 ${
            actionTiles.length === 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-3'
          } gap-2.5`}
        >
          {actionTiles.map((tile, idx) => (
            <button
              key={tile.id}
              type="button"
              onClick={() => onQuickAction?.(tile.id)}
              style={{ animationDelay: `${idx * 75}ms` }}
              className={`pf-ae-reveal-up group relative overflow-hidden rounded-xl border p-3 text-left transition-all cursor-pointer ${cardSurfaceClass}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-white shrink-0 transition-transform duration-300 group-hover:scale-105"
                  style={{ backgroundColor: tile.color }}
                >
                  {tile.icon}
                </div>
                <ArrowRight className="w-3.5 h-3.5 opacity-60 group-hover:translate-x-0.5 group-hover:opacity-100 transition-all shrink-0 mt-1" />
              </div>
              <p className="mt-2 text-xs font-bold leading-snug">
                {lang === 'hi' ? tile.titleHi : tile.titleEn}
              </p>
              <p className={`mt-0.5 text-[11px] leading-snug ${textMutedClass}`}>
                {lang === 'hi' ? tile.subHi : tile.subEn}
              </p>
            </button>
          ))}
        </div>
      )}
    </section>
  );
};
