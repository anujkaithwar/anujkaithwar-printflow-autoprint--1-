import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  FileText,
  Image as ImageIcon,
  Loader2,
  LogIn,
  Minus,
  Palette,
  Plus,
  Printer,
  Save,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
} from 'lucide-react';
import type {
  BusinessSettings,
  ColorMode,
  CustomerProfile,
  Language,
  ResumeData,
  ResumeEducationEntry,
  ResumeExperienceEntry,
  ResumeTemplateId,
  SavedResumeRecord,
} from '../types';
import { apiUrl } from '../utils/api';
import { renderPdfPagesAsImages } from '../utils/documentStudioUtils';
import { extractPlainTextFromPdf } from '../utils/pageContentAnalyzer';
import { buildResumePrintPdfFile, renderResumePreviewUrls } from '../utils/resumeRenderer';

interface ResumeBuilderProps {
  lang: Language;
  customerToken: string;
  customerProfile: CustomerProfile | null;
  savedResumes: SavedResumeRecord[];
  pricing: BusinessSettings['pricing'];
  onRequireLogin: () => void;
  onRefreshCustomerSession: () => Promise<void> | void;
  onPayAndPrintResume: (
    file: File,
    opts: { colorMode: ColorMode; paperSize: 'A4'; copies: number; notes: string }
  ) => Promise<void>;
}

function createEmptyResume(profile?: CustomerProfile | null): ResumeData {
  return {
    template: 'classic',
    fullName: profile?.name || '',
    headline: '',
    email: '',
    phone: profile?.phone || '',
    address: profile?.savedAddresses?.[0]
      ? [profile.savedAddresses[0].addressLine1, profile.savedAddresses[0].city, profile.savedAddresses[0].pincode]
          .filter(Boolean)
          .join(', ')
      : '',
    linkedinOrWebsite: '',
    photoDataUrl: '',
    summary: '',
    education: [
      {
        id: 'edu_1',
        degree: '',
        institution: '',
        year: '',
        score: '',
      },
    ],
    experience: [
      {
        id: 'exp_1',
        role: '',
        organization: '',
        duration: '',
        details: '',
      },
    ],
    skills: '',
    languages: 'Hindi, English',
    certifications: '',
    declaration:
      'I hereby declare that all the information furnished above is true and correct to the best of my knowledge and belief.',
  };
}

export const ResumeBuilder: React.FC<ResumeBuilderProps> = ({
  lang,
  customerToken,
  customerProfile,
  savedResumes,
  pricing,
  onRequireLogin,
  onRefreshCustomerSession,
  onPayAndPrintResume,
}) => {
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const pdfImportRef = useRef<HTMLInputElement | null>(null);
  const [editingResumeId, setEditingResumeId] = useState<string | null>(null);
  const [resumeTitle, setResumeTitle] = useState<string>('My Resume');
  const [formData, setFormData] = useState<ResumeData>(() => createEmptyResume(customerProfile));

  const [previewUrls, setPreviewUrls] = useState<string[]>([]);
  const [previewRendering, setPreviewRendering] = useState<boolean>(false);
  const [parsingPdf, setParsingPdf] = useState<boolean>(false);

  const [printColorMode, setPrintColorMode] = useState<ColorMode>('bw');
  const [printCopies, setPrintCopies] = useState<number>(1);
  const [submittingPrint, setSubmittingPrint] = useState<boolean>(false);

  const [savingProfile, setSavingProfile] = useState<boolean>(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');

  // Auto-fill name/phone on fresh draft when customer logs in
  useEffect(() => {
    if (!customerProfile || editingResumeId) return;
    setFormData((prev) => ({
      ...prev,
      fullName: prev.fullName || customerProfile.name || '',
      phone: prev.phone || customerProfile.phone || '',
    }));
  }, [customerProfile, editingResumeId]);

  // Debounced live preview rendering (watermarked/no-download viewer)
  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        setPreviewRendering(true);
        try {
          const urls = await renderResumePreviewUrls(formData);
          if (!cancelled) setPreviewUrls(urls);
        } catch {
          // Ignore transient canvas failure
        } finally {
          if (!cancelled) setPreviewRendering(false);
        }
      })();
    }, 260);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [formData]);

  function loadSavedResume(rec: SavedResumeRecord) {
    setEditingResumeId(rec.id);
    setResumeTitle(rec.title || rec.data.fullName || 'Saved Resume');
    setFormData({
      ...createEmptyResume(customerProfile),
      ...rec.data,
      education:
        rec.data.education && rec.data.education.length > 0
          ? rec.data.education
          : [{ id: 'edu_1', degree: '', institution: '', year: '', score: '' }],
      experience:
        rec.data.experience && rec.data.experience.length > 0
          ? rec.data.experience
          : [{ id: 'exp_1', role: '', organization: '', duration: '', details: '' }],
    });
    setStatusMsg(
      lang === 'hi'
        ? `"${rec.title}" लोड हो गया — अब आप इसे अपडेट कर के प्रिंट कर सकते हैं।`
        : `Loaded "${rec.title}" — you can update & save or print now.`
    );
    setErrorMsg('');
  }

  function startBlankDraft() {
    setEditingResumeId(null);
    setResumeTitle('My Resume');
    setFormData(createEmptyResume(customerProfile));
    setStatusMsg('');
    setErrorMsg('');
  }

  async function handlePdfAutoBuild(file: File | null) {
    if (!file) return;
    setErrorMsg('');
    setStatusMsg('');
    setParsingPdf(true);
    try {
      const extracted = await extractPlainTextFromPdf(file);
      const extractedText = extracted.text || '';
      let pageOneImageBase64 = extracted.pageOneImageBase64 || '';
      if (!pageOneImageBase64 && extractedText.trim().length < 40) {
        try {
          const imgs = await renderPdfPagesAsImages(file, undefined, 1);
          if (imgs[0]) {
            pageOneImageBase64 = imgs[0].replace(/^data:image\/[^;]+;base64,/i, '');
          }
        } catch {
          // Proceed with whatever text is available
        }
      }
      const res = await fetch(apiUrl('/api/resume/parse-pdf'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: file.name,
          text: extractedText,
          pageOneImageBase64,
        }),
      });
      const data = (await res.json()) as {
        aiParsed?: boolean;
        suggestedTemplate?: ResumeTemplateId;
        suggestedAccentColor?: string;
        resumeData?: ResumeData;
        error?: string;
      };
      if (!res.ok || !data.resumeData) {
        setErrorMsg(data.error || 'Could not parse resume PDF.');
        return;
      }
      const parsed = data.resumeData;
      setEditingResumeId(null);
      setResumeTitle(parsed.fullName ? `${parsed.fullName} Resume` : file.name.replace(/\.pdf$/i, ''));
      setFormData({
        ...createEmptyResume(customerProfile),
        ...parsed,
        template: data.suggestedTemplate || parsed.template || 'modern',
        accentColor: data.suggestedAccentColor || parsed.accentColor || '#1d4ed8',
        education:
          parsed.education && parsed.education.length > 0
            ? parsed.education
            : [{ id: 'edu_1', degree: '', institution: '', year: '', score: '' }],
        experience:
          parsed.experience && parsed.experience.length > 0
            ? parsed.experience
            : [{ id: 'exp_1', role: '', organization: '', duration: '', details: '' }],
      });
      setStatusMsg(
        lang === 'hi'
          ? `PDF से नया "${data.suggestedTemplate || parsed.template}" रेज़्यूमे टेम्पलेट ऑटो-बनाया गया!`
          : `Auto-built "${data.suggestedTemplate || parsed.template}" resume template from your PDF!`
      );
    } catch {
      setErrorMsg(lang === 'hi' ? 'रेज़्यूमे PDF पढ़ने में समस्या आई।' : 'Unable to parse uploaded PDF.');
    } finally {
      setParsingPdf(false);
    }
  }

  function handlePhotoSelected(file: File | null) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 420;
        const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
        const cw = Math.max(1, Math.round(img.naturalWidth * scale));
        const ch = Math.max(1, Math.round(img.naturalHeight * scale));
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, cw, ch);
          setFormData((prev) => ({ ...prev, photoDataUrl: canvas.toDataURL('image/jpeg', 0.85) }));
        }
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  }

  function updateEducation(idx: number, patch: Partial<ResumeEducationEntry>) {
    setFormData((prev) => ({
      ...prev,
      education: prev.education.map((e, i) => (i === idx ? { ...e, ...patch } : e)),
    }));
  }

  function addEducation() {
    setFormData((prev) => ({
      ...prev,
      education: [
        ...prev.education,
        { id: `edu_${Date.now().toString(36)}`, degree: '', institution: '', year: '', score: '' },
      ],
    }));
  }

  function removeEducation(idx: number) {
    setFormData((prev) => ({
      ...prev,
      education:
        prev.education.length <= 1
          ? [{ id: 'edu_1', degree: '', institution: '', year: '', score: '' }]
          : prev.education.filter((_, i) => i !== idx),
    }));
  }

  function updateExperience(idx: number, patch: Partial<ResumeExperienceEntry>) {
    setFormData((prev) => ({
      ...prev,
      experience: prev.experience.map((e, i) => (i === idx ? { ...e, ...patch } : e)),
    }));
  }

  function addExperience() {
    setFormData((prev) => ({
      ...prev,
      experience: [
        ...prev.experience,
        { id: `exp_${Date.now().toString(36)}`, role: '', organization: '', duration: '', details: '' },
      ],
    }));
  }

  function removeExperience(idx: number) {
    setFormData((prev) => ({
      ...prev,
      experience:
        prev.experience.length <= 1
          ? [{ id: 'exp_1', role: '', organization: '', duration: '', details: '' }]
          : prev.experience.filter((_, i) => i !== idx),
    }));
  }

  async function handleSaveToProfile(): Promise<boolean> {
    setErrorMsg('');
    setStatusMsg('');
    if (!customerToken) {
      onRequireLogin();
      return false;
    }
    if (!formData.fullName.trim()) {
      setErrorMsg(
        lang === 'hi' ? 'सेव करने के लिए कृपया अपना नाम दर्ज करें।' : 'Please enter your full name before saving.'
      );
      return false;
    }
    setSavingProfile(true);
    try {
      const res = await fetch(apiUrl('/api/customer/resumes'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${customerToken}`,
        },
        body: JSON.stringify({
          id: editingResumeId || undefined,
          title: resumeTitle.trim() || `${formData.fullName.trim()} Resume`,
          data: formData,
        }),
      });
      const data = (await res.json()) as { resume?: SavedResumeRecord; error?: string };
      if (!res.ok || !data.resume) {
        setErrorMsg(data.error || 'Could not save resume to your profile.');
        return false;
      }
      setEditingResumeId(data.resume.id);
      setResumeTitle(data.resume.title);
      await onRefreshCustomerSession();
      setStatusMsg(
        lang === 'hi'
          ? 'रेज़्यूमे आपके अकाउंट में फ्री सेव हो गया! आप कभी भी लॉगिन कर के इसे अपडेट और प्रिंट कर सकते हैं।'
          : 'Resume saved free in your account! Log in anytime to update and re-print.'
      );
      return true;
    } catch {
      setErrorMsg(lang === 'hi' ? 'रेज़्यूमे सेव करने में त्रुटि आई।' : 'Network error saving resume.');
      return false;
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleDeleteSavedResume(id: string) {
    if (!customerToken) return;
    setDeletingId(id);
    try {
      const res = await fetch(apiUrl(`/api/customer/resumes/${encodeURIComponent(id)}`), {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${customerToken}` },
      });
      if (res.ok) {
        if (editingResumeId === id) {
          setEditingResumeId(null);
        }
        await onRefreshCustomerSession();
      }
    } finally {
      setDeletingId(null);
    }
  }

  async function handlePayAndPrint() {
    setErrorMsg('');
    setStatusMsg('');
    if (!formData.fullName.trim()) {
      setErrorMsg(
        lang === 'hi' ? 'प्रिंट करने के लिए कृपया अपना नाम दर्ज करें।' : 'Please enter your Full Name first.'
      );
      return;
    }
    setSubmittingPrint(true);
    try {
      // Auto-save updates into profile if already logged in
      if (customerToken) {
        try {
          const saveRes = await fetch(apiUrl('/api/customer/resumes'), {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${customerToken}`,
            },
            body: JSON.stringify({
              id: editingResumeId || undefined,
              title: resumeTitle.trim() || `${formData.fullName.trim()} Resume`,
              data: formData,
            }),
          });
          if (saveRes.ok) {
            const savedData = (await saveRes.json()) as { resume?: SavedResumeRecord };
            if (savedData.resume) setEditingResumeId(savedData.resume.id);
            void onRefreshCustomerSession();
          }
        } catch {
          // Do not block printing if background profile save fails
        }
      }

      const pdfFile = await buildResumePrintPdfFile(formData);
      await onPayAndPrintResume(pdfFile, {
        colorMode: printColorMode,
        paperSize: 'A4',
        copies: Math.max(1, printCopies),
        notes: 'Resume Builder (Print Only)',
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : lang === 'hi'
          ? 'रेज़्यूमे प्रिंट के लिए तैयार नहीं हो सका।'
          : 'Could not prepare resume for print checkout.'
      );
    } finally {
      setSubmittingPrint(false);
    }
  }

  const estimatedPages = Math.max(1, previewUrls.length || 1);
  const perPageRate = printColorMode === 'color' ? pricing.colorPerPage : pricing.bwPerPage;
  const estimatedPrintPrice = Math.max(
    pricing.minOrderAmount || 0,
    estimatedPages * Math.max(1, printCopies) * perPageRate
  );

  return (
    <div className="space-y-6">
      {/* Top Policy Banner */}
      <div className="rounded-2xl border border-blue-200 bg-blue-50/70 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-blue-800">
            <Sparkles className="w-3.5 h-3.5" />
            <span>
              {lang === 'hi'
                ? 'फ्री रेज़्यूमे बिल्डर · केवल प्रिंट पेमेंट'
                : 'Free Resume Builder · Pay Only When You Print'}
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-700">
            {lang === 'hi'
              ? 'अपना Resume बिल्कुल मुफ्त बनाएं और प्रोफाइल में सेव करें। सुरक्षा के लिए डाउनलोड बंद है — सिर्फ प्रिंट शुल्क (₹'
              : 'Create, save & update your Resume for free. Download is disabled — pay only normal print charges (₹'}
            {perPageRate.toFixed(2)}/{lang === 'hi' ? 'पेज' : 'page'}
            {lang === 'hi' ? ') देकर सीधे शॉप से प्रिंट लें।' : ') to print at the shop.'}
          </p>
        </div>

        {!customerToken ? (
          <button
            type="button"
            onClick={onRequireLogin}
            className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <LogIn className="w-3.5 h-3.5" />
            <span>{lang === 'hi' ? 'सेव करने के लिए लॉगिन करें' : 'Login to Save & Update'}</span>
          </button>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 shrink-0">
            <UserCheck className="w-3.5 h-3.5" />
            <span>
              {lang === 'hi'
                ? `सेव सुविधा चालू (${savedResumes.length} सेव)`
                : `Profile Sync Active (${savedResumes.length} saved)`}
            </span>
          </span>
        )}
      </div>

      {/* Saved Resumes Strip (For Logged-in Customers) */}
      {customerToken && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <FileText className="w-4 h-4 text-blue-600" />
              <span>
                {lang === 'hi'
                  ? 'आपके सेव किए गए रेज़्यूमे (कभी भी अपडेट व प्रिंट करें)'
                  : 'Your Saved Resumes (Edit & Re-Print Anytime)'}
              </span>
            </h3>
            <button
              type="button"
              onClick={startBlankDraft}
              className="min-h-[32px] inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{lang === 'hi' ? 'नया रेज़्यूमे' : 'New Resume'}</span>
            </button>
          </div>

          {savedResumes.length === 0 ? (
            <p className="text-xs text-slate-500">
              {lang === 'hi'
                ? 'अभी कोई रेज़्यूमे सेव नहीं है। नीचे फॉर्म भरकर "प्रोफाइल में सेव करें" दबाएं।'
                : 'No saved resumes yet. Fill the form below and click "Save in Profile".'}
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {savedResumes.map((rec) => {
                const isSelected = editingResumeId === rec.id;
                return (
                  <div
                    key={rec.id}
                    className={`rounded-xl border p-3 flex items-start justify-between gap-2 ${
                      isSelected
                        ? 'border-blue-600 bg-blue-50/70'
                        : 'border-slate-200 bg-slate-50/60'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => loadSavedResume(rec)}
                      className="text-left min-w-0 flex-1 cursor-pointer"
                    >
                      <p className="text-xs font-bold text-slate-900 truncate">{rec.title}</p>
                      <p className="text-[11px] text-slate-600 truncate">
                        {rec.data.fullName || 'Draft'} · {rec.data.template}
                      </p>
                      <p className="text-[10px] font-mono text-slate-400 mt-0.5">
                        {lang === 'hi' ? 'अपडेट:' : 'Updated:'}{' '}
                        {new Date(rec.updatedAt).toLocaleDateString()}
                      </p>
                    </button>
                    <button
                      type="button"
                      disabled={deletingId === rec.id}
                      onClick={() => void handleDeleteSavedResume(rec.id)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                      aria-label="Delete saved resume"
                    >
                      {deletingId === rec.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800">
          {errorMsg}
        </div>
      )}
      {statusMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {/* Main Split: Resume Editor + Protected Live Print Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Form Builder */}
        <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-5">
          {/* PDF Auto-Template Builder */}
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-bold text-indigo-950 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                <span>
                  {lang === 'hi'
                    ? 'पुराने Resume PDF से नया डिज़ाइन ऑटो-बनाएँ'
                    : 'Auto-Build New Template from Resume PDF'}
                </span>
              </p>
              <p className="text-[11px] text-indigo-800/80 mt-0.5">
                {lang === 'hi'
                  ? 'PDF अपलोड करें — सभी जानकारी व उपयुक्त टेम्पलेट अपने-आप भर जाएंगे।'
                  : 'Upload your existing resume PDF to auto-fill all sections and pick the matching style.'}
              </p>
            </div>
            <div>
              <input
                ref={pdfImportRef}
                type="file"
                accept=".pdf,application/pdf"
                className="hidden"
                onChange={(e) => {
                  void handlePdfAutoBuild(e.target.files?.[0] || null);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                disabled={parsingPdf}
                onClick={() => pdfImportRef.current?.click()}
                className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
              >
                {parsingPdf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                <span>{parsingPdf ? (lang === 'hi' ? 'पढ़ रहा है...' : 'Building...') : lang === 'hi' ? 'PDF अपलोड करें' : 'Upload Resume PDF'}</span>
              </button>
            </div>
          </div>

          {/* 8 Templates + Accent Color + Save Title */}
          <div className="space-y-3 pb-4 border-b border-slate-100">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                {lang === 'hi' ? 'डिज़ाइन टेम्पलेट चुनें (8 स्टाइल)' : 'Choose Resume Template (8 Styles)'}
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 bg-slate-100 p-1.5 rounded-xl text-xs">
                {(
                  [
                    { id: 'classic', label: 'Classic' },
                    { id: 'modern', label: 'Modern' },
                    { id: 'compact', label: 'Compact' },
                    { id: 'executive', label: 'Executive' },
                    { id: 'minimal', label: 'Minimal' },
                    { id: 'creative', label: 'Creative' },
                    { id: 'govt_biodata', label: 'Govt Biodata' },
                    { id: 'tech_grid', label: 'Tech Grid' },
                  ] as Array<{ id: ResumeTemplateId; label: string }>
                ).map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => setFormData((p) => ({ ...p, template: tpl.id }))}
                    className={`min-h-[34px] rounded-lg font-semibold cursor-pointer px-2 ${
                      formData.template === tpl.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tpl.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5 flex items-center gap-1.5">
                  <Palette className="w-3.5 h-3.5 text-indigo-600" />
                  <span>{lang === 'hi' ? 'टेम्पलेट रंग (Accent Color)' : 'Template Color'}</span>
                </label>
                <div className="flex flex-wrap items-center gap-1.5">
                  {['#1d4ed8', '#0f172a', '#047857', '#7c2d12', '#7e22ce', '#be123c', '#0284c7', '#b45309'].map(
                    (hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => setFormData((p) => ({ ...p, accentColor: hex }))}
                        style={{ backgroundColor: hex }}
                        className={`w-6 h-6 rounded-full border-2 cursor-pointer transition ${
                          (formData.accentColor || '#1d4ed8') === hex
                            ? 'border-slate-900 scale-110'
                            : 'border-white shadow-xs'
                        }`}
                        title={hex}
                      />
                    )
                  )}
                  <input
                    type="color"
                    value={formData.accentColor || '#1d4ed8'}
                    onChange={(e) => setFormData((p) => ({ ...p, accentColor: e.target.value }))}
                    className="w-7 h-7 rounded cursor-pointer border border-slate-300 bg-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  {lang === 'hi' ? 'प्रोफाइल सेव नाम (Title)' : 'Save Name (in Profile)'}
                </label>
                <input
                  type="text"
                  value={resumeTitle}
                  onChange={(e) => setResumeTitle(e.target.value)}
                  placeholder="e.g. Office Job Resume"
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs text-slate-900"
                />
              </div>
            </div>
          </div>

          {/* Personal Info & Photo */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                {lang === 'hi' ? '1. व्यक्तिगत जानकारी' : '1. Personal Details'}
              </h4>
              <div className="flex items-center gap-2">
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    handlePhotoSelected(e.target.files?.[0] || null);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
                >
                  <ImageIcon className="w-3.5 h-3.5 text-blue-600" />
                  <span>
                    {formData.photoDataUrl
                      ? lang === 'hi'
                        ? 'फोटो बदलें'
                        : 'Change Photo'
                      : lang === 'hi'
                      ? 'पासपोर्ट फोटो जोड़ें (वैकल्पिक)'
                      : 'Add Photo (Optional)'}
                  </span>
                </button>
                {formData.photoDataUrl && (
                  <button
                    type="button"
                    onClick={() => setFormData((p) => ({ ...p, photoDataUrl: '' }))}
                    className="text-xs text-red-600 hover:underline font-medium cursor-pointer"
                  >
                    {lang === 'hi' ? 'हटाएं' : 'Remove'}
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-medium text-slate-600 mb-1">
                  {lang === 'hi' ? 'पूरा नाम *' : 'Full Name *'}
                </label>
                <input
                  type="text"
                  value={formData.fullName}
                  onChange={(e) => setFormData((p) => ({ ...p, fullName: e.target.value }))}
                  placeholder="e.g. Rahul Kumar Sharma"
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-slate-900"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 mb-1">
                  {lang === 'hi' ? 'पद / प्रोफेशन (Headline)' : 'Target Role / Headline'}
                </label>
                <input
                  type="text"
                  value={formData.headline}
                  onChange={(e) => setFormData((p) => ({ ...p, headline: e.target.value }))}
                  placeholder="e.g. Computer Operator / Accountant"
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-slate-900"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 mb-1">
                  {lang === 'hi' ? 'मोबाइल नंबर' : 'Phone Number'}
                </label>
                <input
                  type="tel"
                  value={formData.phone}
                  onChange={(e) => setFormData((p) => ({ ...p, phone: e.target.value }))}
                  placeholder="+91 98XXXXXXXX"
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 font-mono text-slate-900"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 mb-1">Email</label>
                <input
                  type="email"
                  value={formData.email}
                  onChange={(e) => setFormData((p) => ({ ...p, email: e.target.value }))}
                  placeholder="name@example.com"
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-slate-900"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 mb-1">
                  {lang === 'hi' ? 'पूरा पता' : 'Address / City'}
                </label>
                <input
                  type="text"
                  value={formData.address}
                  onChange={(e) => setFormData((p) => ({ ...p, address: e.target.value }))}
                  placeholder="House No, Street, City, State"
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-slate-900"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 mb-1">LinkedIn / Portfolio</label>
                <input
                  type="text"
                  value={formData.linkedinOrWebsite || ''}
                  onChange={(e) => setFormData((p) => ({ ...p, linkedinOrWebsite: e.target.value }))}
                  placeholder="linkedin.com/in/username"
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-slate-900"
                />
              </div>
            </div>
          </div>

          {/* Summary */}
          <div className="space-y-1.5 text-xs">
            <label className="block font-bold uppercase tracking-wide text-slate-700">
              {lang === 'hi' ? '2. करियर उद्देश्य / सारांश' : '2. Career Objective / Summary'}
            </label>
            <textarea
              rows={2}
              value={formData.summary}
              onChange={(e) => setFormData((p) => ({ ...p, summary: e.target.value }))}
              placeholder={
                lang === 'hi'
                  ? 'अपने अनुभव व लक्ष्य के बारे में 2-3 लाइन लिखें...'
                  : '2-3 lines summarizing your goals, strengths, and background...'
              }
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-slate-900"
            />
          </div>

          {/* Education */}
          <div className="space-y-2.5 text-xs">
            <div className="flex items-center justify-between">
              <h4 className="font-bold uppercase tracking-wide text-slate-700">
                {lang === 'hi' ? '3. शिक्षा (Education)' : '3. Education'}
              </h4>
              <button
                type="button"
                onClick={addEducation}
                className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 font-semibold text-blue-700 cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                <span>{lang === 'hi' ? 'जोड़ें' : 'Add'}</span>
              </button>
            </div>
            {formData.education.map((edu, idx) => (
              <div
                key={edu.id}
                className="grid grid-cols-1 sm:grid-cols-12 gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 items-center"
              >
                <input
                  type="text"
                  value={edu.degree}
                  onChange={(e) => updateEducation(idx, { degree: e.target.value })}
                  placeholder={lang === 'hi' ? 'डिग्री / कक्षा (जैसे B.A., 12th)' : 'Degree / Class'}
                  className="sm:col-span-4 min-h-[34px] rounded-lg border border-slate-300 bg-white px-2.5"
                />
                <input
                  type="text"
                  value={edu.institution}
                  onChange={(e) => updateEducation(idx, { institution: e.target.value })}
                  placeholder={lang === 'hi' ? 'स्कूल / यूनिवर्सिटी' : 'School / University'}
                  className="sm:col-span-4 min-h-[34px] rounded-lg border border-slate-300 bg-white px-2.5"
                />
                <input
                  type="text"
                  value={edu.year}
                  onChange={(e) => updateEducation(idx, { year: e.target.value })}
                  placeholder="Year"
                  className="sm:col-span-2 min-h-[34px] rounded-lg border border-slate-300 bg-white px-2"
                />
                <div className="sm:col-span-2 flex items-center gap-1">
                  <input
                    type="text"
                    value={edu.score || ''}
                    onChange={(e) => updateEducation(idx, { score: e.target.value })}
                    placeholder="%"
                    className="w-full min-h-[34px] rounded-lg border border-slate-300 bg-white px-2"
                  />
                  <button
                    type="button"
                    onClick={() => removeEducation(idx)}
                    className="p-1 text-slate-400 hover:text-red-600 cursor-pointer shrink-0"
                    aria-label="Remove education"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Experience */}
          <div className="space-y-2.5 text-xs">
            <div className="flex items-center justify-between">
              <h4 className="font-bold uppercase tracking-wide text-slate-700">
                {lang === 'hi' ? '4. कार्य अनुभव / प्रोजेक्ट्स' : '4. Experience / Projects'}
              </h4>
              <button
                type="button"
                onClick={addExperience}
                className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 font-semibold text-blue-700 cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                <span>{lang === 'hi' ? 'जोड़ें' : 'Add'}</span>
              </button>
            </div>
            {formData.experience.map((exp, idx) => (
              <div
                key={exp.id}
                className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5"
              >
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                  <input
                    type="text"
                    value={exp.role}
                    onChange={(e) => updateExperience(idx, { role: e.target.value })}
                    placeholder={lang === 'hi' ? 'पद / भूमिका' : 'Job Title / Role'}
                    className="sm:col-span-4 min-h-[34px] rounded-lg border border-slate-300 bg-white px-2.5"
                  />
                  <input
                    type="text"
                    value={exp.organization}
                    onChange={(e) => updateExperience(idx, { organization: e.target.value })}
                    placeholder={lang === 'hi' ? 'कंपनी / संस्थान' : 'Company / Org'}
                    className="sm:col-span-5 min-h-[34px] rounded-lg border border-slate-300 bg-white px-2.5"
                  />
                  <div className="sm:col-span-3 flex items-center gap-1">
                    <input
                      type="text"
                      value={exp.duration}
                      onChange={(e) => updateExperience(idx, { duration: e.target.value })}
                      placeholder="2022 - 2025"
                      className="w-full min-h-[34px] rounded-lg border border-slate-300 bg-white px-2"
                    />
                    <button
                      type="button"
                      onClick={() => removeExperience(idx)}
                      className="p-1 text-slate-400 hover:text-red-600 cursor-pointer shrink-0"
                      aria-label="Remove experience"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <textarea
                  rows={2}
                  value={exp.details}
                  onChange={(e) => updateExperience(idx, { details: e.target.value })}
                  placeholder={lang === 'hi' ? 'मुख्य कार्य विवरण...' : 'Key responsibilities or achievements...'}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                />
              </div>
            ))}
          </div>

          {/* Skills, Certifications, Languages, Declaration */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block font-medium text-slate-600 mb-1">
                {lang === 'hi' ? 'स्किल्स (Skills)' : 'Key Skills'}
              </label>
              <input
                type="text"
                value={formData.skills}
                onChange={(e) => setFormData((p) => ({ ...p, skills: e.target.value }))}
                placeholder="MS Excel, Tally, Typing, Customer Support"
                className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-slate-900"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-600 mb-1">
                {lang === 'hi' ? 'भाषाएं (Languages)' : 'Languages Known'}
              </label>
              <input
                type="text"
                value={formData.languages}
                onChange={(e) => setFormData((p) => ({ ...p, languages: e.target.value }))}
                placeholder="Hindi, English"
                className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-slate-900"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-medium text-slate-600 mb-1">
                {lang === 'hi' ? 'सर्टिफिकेट / उपलब्धियां' : 'Certifications & Achievements'}
              </label>
              <input
                type="text"
                value={formData.certifications}
                onChange={(e) => setFormData((p) => ({ ...p, certifications: e.target.value }))}
                placeholder="CCC Certificate, ADCA Diploma"
                className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-slate-900"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-medium text-slate-600 mb-1">
                {lang === 'hi' ? 'घोषणा (Declaration)' : 'Declaration'}
              </label>
              <input
                type="text"
                value={formData.declaration || ''}
                onChange={(e) => setFormData((p) => ({ ...p, declaration: e.target.value }))}
                className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-slate-900"
              />
            </div>
          </div>

          {/* Save Profile Action */}
          <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              disabled={savingProfile}
              onClick={() => void handleSaveToProfile()}
              className="min-h-[42px] inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-900 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
            >
              {savingProfile ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4 text-blue-600" />}
              <span>
                {editingResumeId
                  ? lang === 'hi'
                    ? 'प्रोफाइल में अपडेट करें (फ्री)'
                    : 'Update Saved Resume (Free)'
                  : lang === 'hi'
                  ? 'प्रोफाइल में सेव करें (फ्री)'
                  : 'Save in Profile (Free)'}
              </span>
            </button>

            <span className="text-[11px] text-slate-500">
              {lang === 'hi'
                ? 'डाउनलोड बंद है · केवल प्रिंट के समय भुगतान'
                : 'No download · Pay only for physical printing'}
            </span>
          </div>
        </div>

        {/* Right: Protected Live Preview (Strictly No Download) + Paid Print Dispatch */}
        <div className="lg:col-span-5 space-y-4">
          <div
            className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3"
            onContextMenu={(e) => e.preventDefault()}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-900">
                {lang === 'hi' ? 'लाइव प्रिंट प्रीव्यू (A4 · डाउनलोड बंद)' : 'Live Print Preview (A4 · Print Only)'}
              </span>
              <span className="font-mono text-[11px] text-slate-500">
                {previewRendering ? 'Updating...' : `${estimatedPages} ${estimatedPages === 1 ? 'page' : 'pages'}`}
              </span>
            </div>

            <div className="max-h-[460px] overflow-y-auto rounded-xl border border-slate-200 bg-slate-100 p-2.5 space-y-3 select-none">
              {previewUrls.length === 0 ? (
                <div className="h-64 flex items-center justify-center text-xs text-slate-500">
                  <Loader2 className="w-5 h-5 animate-spin mr-2" />
                  <span>{lang === 'hi' ? 'प्रीव्यू तैयार हो रहा है...' : 'Generating preview...'}</span>
                </div>
              ) : (
                previewUrls.map((url, idx) => (
                  <div
                    key={idx}
                    className="relative rounded-lg border border-slate-300 bg-white shadow-sm overflow-hidden"
                  >
                    <img
                      src={url}
                      alt={`Resume Page ${idx + 1}`}
                      draggable={false}
                      onContextMenu={(e) => e.preventDefault()}
                      className={`w-full h-auto pointer-events-none select-none ${
                        printColorMode === 'bw' ? 'grayscale contrast-110' : ''
                      }`}
                    />
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Paid Print Options Card */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
            <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Printer className="w-4 h-4 text-blue-600" />
              <span>{lang === 'hi' ? 'रेज़्यूमे प्रिंट करें (पे-टू-प्रिंट)' : 'Print Resume at Shop'}</span>
            </h4>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-medium text-slate-600 mb-1">
                  {lang === 'hi' ? 'प्रिंट मोड' : 'Print Mode'}
                </label>
                <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100">
                  <button
                    type="button"
                    onClick={() => setPrintColorMode('bw')}
                    className={`min-h-[34px] rounded-lg font-semibold cursor-pointer ${
                      printColorMode === 'bw' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    B&amp;W (₹{pricing.bwPerPage})
                  </button>
                  <button
                    type="button"
                    onClick={() => setPrintColorMode('color')}
                    className={`min-h-[34px] rounded-lg font-semibold cursor-pointer ${
                      printColorMode === 'color' ? 'bg-blue-600 text-white' : 'text-slate-600'
                    }`}
                  >
                    Color (₹{pricing.colorPerPage})
                  </button>
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-600 mb-1">
                  {lang === 'hi' ? 'कॉपी संख्या' : 'Copies'}
                </label>
                <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-2 h-[42px]">
                  <button
                    type="button"
                    disabled={printCopies <= 1}
                    onClick={() => setPrintCopies((c) => Math.max(1, c - 1))}
                    className="p-1 text-slate-600 hover:text-slate-900 disabled:opacity-40 cursor-pointer"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <span className="font-mono font-bold text-slate-900">{printCopies}×</span>
                  <button
                    type="button"
                    onClick={() => setPrintCopies((c) => c + 1)}
                    className="p-1 text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-slate-100 pt-3 text-xs">
              <span className="text-slate-600">
                {lang === 'hi'
                  ? `अनुमानित प्रिंट शुल्क (${estimatedPages} पेज × ${printCopies} कॉपी)`
                  : `Estimated Print Bill (${estimatedPages}p × ${printCopies} copies)`}
              </span>
              <span className="text-lg font-bold font-mono tabular-nums text-slate-900">
                ₹{estimatedPrintPrice.toFixed(2)}
              </span>
            </div>

            <button
              type="button"
              disabled={submittingPrint}
              onClick={() => void handlePayAndPrint()}
              className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 cursor-pointer disabled:opacity-50"
            >
              {submittingPrint ? <Loader2 className="w-4 h-4 animate-spin" /> : <Printer className="w-4 h-4" />}
              <span>
                {lang === 'hi'
                  ? `पेमेंट व प्रिंट करें (₹${estimatedPrintPrice.toFixed(2)})`
                  : `Pay ₹${estimatedPrintPrice.toFixed(2)} & Print Resume`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
