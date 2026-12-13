import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Edit3,
  ExternalLink,
  Image as ImageIcon,
  Loader2,
  Megaphone,
  Plus,
  RefreshCw,
  Save,
  Trash2,
} from 'lucide-react';
import type {
  AdPlacementType,
  AdSenseSettings,
  Language,
  ManualAdItem,
  ManualAdType,
} from '../types';
import { apiUrl } from '../utils/api';

interface AdminAdsPanelProps {
  lang: Language;
  token: string;
  shopId: string;
  onPublicDataChanged: () => void;
}

const DEFAULT_AD_CFG: AdSenseSettings = {
  enabled: false,
  publisherId: '',
  topBannerSlotId: '',
  bottomBannerSlotId: '',
  postInlineSlotId: '',
  formSidebarSlotId: '',
  adFormat: 'auto',
  manualAdsEnabled: false,
  manualAds: [],
};

export const AdminAdsPanel: React.FC<AdminAdsPanelProps> = ({
  lang,
  token,
  shopId,
  onPublicDataChanged,
}) => {
  const [adCfg, setAdCfg] = useState<AdSenseSettings>(DEFAULT_AD_CFG);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [noticeMsg, setNoticeMsg] = useState('');

  // Manual Ad editor
  const [editingAdId, setEditingAdId] = useState<string | null>(null);
  const [adTitle, setAdTitle] = useState('');
  const [adPlacement, setAdPlacement] = useState<AdPlacementType>('top');
  const [adType, setAdType] = useState<ManualAdType>('custom_card');
  const [adImageUrl, setAdImageUrl] = useState('');
  const [adHeadline, setAdHeadline] = useState('');
  const [adDescription, setAdDescription] = useState('');
  const [adCtaText, setAdCtaText] = useState('');
  const [adTargetUrl, setAdTargetUrl] = useState('');
  const [adHtmlCode, setAdHtmlCode] = useState('');
  const [adActive, setAdActive] = useState(true);

  const loadAds = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const q = shopId ? `?shopId=${encodeURIComponent(shopId)}` : '';
      const res = await fetch(apiUrl(`/api/admin/ads${q}`), {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const d = (await res.json()) as { adsense?: AdSenseSettings };
        if (d.adsense) {
          setAdCfg({
            ...DEFAULT_AD_CFG,
            ...d.adsense,
            manualAds: Array.isArray(d.adsense.manualAds) ? d.adsense.manualAds : [],
          });
        }
      }
    } catch {
      setErrorMsg(lang === 'hi' ? 'विज्ञापन सेटिंग लोड नहीं हो सकी।' : 'Could not load ad settings.');
    } finally {
      setLoading(false);
    }
  }, [token, shopId, lang]);

  useEffect(() => {
    void loadAds();
  }, [loadAds]);

  function resetManualAdForm() {
    setEditingAdId(null);
    setAdTitle('');
    setAdPlacement('top');
    setAdType('custom_card');
    setAdImageUrl('');
    setAdHeadline('');
    setAdDescription('');
    setAdCtaText('');
    setAdTargetUrl('');
    setAdHtmlCode('');
    setAdActive(true);
  }

  function startEditManualAd(item: ManualAdItem) {
    setEditingAdId(item.id);
    setAdTitle(item.title);
    setAdPlacement(item.placement);
    setAdType(item.adType);
    setAdImageUrl(item.imageUrl || '');
    setAdHeadline(item.headline || '');
    setAdDescription(item.description || '');
    setAdCtaText(item.ctaText || '');
    setAdTargetUrl(item.targetUrl || '');
    setAdHtmlCode(item.htmlCode || '');
    setAdActive(item.active);
    setErrorMsg('');
  }

  function handleAdImageUpload(file: File | undefined) {
    if (!file) return;
    if (file.size > 380 * 1024) {
      setErrorMsg(lang === 'hi' ? 'बैनर इमेज 380 KB से कम रखें।' : 'Keep banner image under 380 KB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setAdImageUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  }

  async function persistAdSettings(nextCfg: AdSenseSettings, successText: string) {
    setSaving(true);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const res = await fetch(apiUrl('/api/admin/ads'), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          shopId,
          adsense: nextCfg,
        }),
      });
      const data = (await res.json()) as { adsense?: AdSenseSettings; error?: string };
      if (!res.ok) {
        setErrorMsg(data.error || 'Could not save ad settings.');
        return false;
      }
      if (data.adsense) {
        setAdCfg({
          ...DEFAULT_AD_CFG,
          ...data.adsense,
          manualAds: Array.isArray(data.adsense.manualAds) ? data.adsense.manualAds : [],
        });
      }
      setNoticeMsg(successText);
      onPublicDataChanged();
      return true;
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveManualAd(e: React.FormEvent) {
    e.preventDefault();
    if (!adTitle.trim() && !adHeadline.trim()) {
      setErrorMsg(lang === 'hi' ? 'विज्ञापन का नाम / शीर्षक लिखें।' : 'Enter an ad title or headline.');
      return;
    }
    const existingList = adCfg.manualAds || [];
    const nextItem: ManualAdItem = {
      id: editingAdId || `ad-${Date.now().toString(36)}`,
      title: (adTitle || adHeadline).trim(),
      placement: adPlacement,
      adType,
      imageUrl: adImageUrl.trim() || undefined,
      headline: adHeadline.trim() || undefined,
      description: adDescription.trim() || undefined,
      ctaText: adCtaText.trim() || undefined,
      targetUrl: adTargetUrl.trim() || undefined,
      htmlCode: adType === 'html_snippet' ? adHtmlCode.trim() : undefined,
      active: adActive,
      views: editingAdId ? existingList.find((x) => x.id === editingAdId)?.views || 0 : 0,
      clicks: editingAdId ? existingList.find((x) => x.id === editingAdId)?.clicks || 0 : 0,
    };
    const nextList = editingAdId
      ? existingList.map((a) => (a.id === editingAdId ? nextItem : a))
      : [nextItem, ...existingList];

    const ok = await persistAdSettings(
      {
        ...adCfg,
        manualAdsEnabled: true,
        manualAds: nextList,
      },
      lang === 'hi' ? 'मैन्युअल विज्ञापन सेव हो गया!' : 'Manual ad saved!'
    );
    if (ok) resetManualAdForm();
  }

  async function handleToggleManualAd(ad: ManualAdItem) {
    const nextList = (adCfg.manualAds || []).map((a) =>
      a.id === ad.id ? { ...a, active: !a.active } : a
    );
    await persistAdSettings(
      { ...adCfg, manualAds: nextList },
      lang === 'hi' ? 'विज्ञापन स्थिति अपडेट हुई।' : 'Ad status updated.'
    );
  }

  async function handleDeleteManualAd(id: string) {
    const nextList = (adCfg.manualAds || []).filter((a) => a.id !== id);
    await persistAdSettings(
      { ...adCfg, manualAds: nextList },
      lang === 'hi' ? 'विज्ञापन हटाया गया।' : 'Manual ad deleted.'
    );
  }

  const cleanPub = (adCfg.publisherId || '').trim();
  const isValidPub = /^ca-pub-\d{10,20}$/i.test(cleanPub);

  return (
    <div className="space-y-5">
      {errorMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800">
          {errorMsg}
        </div>
      )}
      {noticeMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{noticeMsg}</span>
        </div>
      )}

      {/* Card 1: Google AdSense Setup */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <Megaphone className="w-5 h-5 text-blue-600" />
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {lang === 'hi'
                  ? 'Google AdSense सेटिंग (सभी पोर्टल प्लेसमेंट)'
                  : 'Google AdSense Settings (All Portal Placements)'}
              </h2>
              <p className="text-xs text-slate-500">
                {lang === 'hi'
                  ? 'Print Studio, पोस्ट फीड व ऑनलाइन फॉर्म के पास AdSense विज्ञापन और /ads.txt सक्रिय करें।'
                  : 'Configure AdSense Publisher ID, slots across Top, Bottom, Post-Inline, and Form-Sidebar placements.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={adCfg.enabled}
                onChange={(e) => setAdCfg((prev) => ({ ...prev, enabled: e.target.checked }))}
              />
              <span>{lang === 'hi' ? 'AdSense चालू करें' : 'Enable Google AdSense'}</span>
            </label>
            <button
              type="button"
              onClick={() => void loadAds()}
              disabled={loading}
              className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">
              Publisher ID (ca-pub-...)
            </label>
            <input
              type="text"
              value={adCfg.publisherId}
              onChange={(e) =>
                setAdCfg((prev) => ({ ...prev, publisherId: e.target.value.trim() }))
              }
              placeholder="ca-pub-1234567890123456"
              className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 font-mono text-slate-900"
            />
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Ad Format</label>
            <select
              value={adCfg.adFormat || 'auto'}
              onChange={(e) =>
                setAdCfg((prev) => ({
                  ...prev,
                  adFormat: e.target.value as 'auto' | 'horizontal' | 'rectangle',
                }))
              }
              className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-slate-900"
            >
              <option value="auto">Auto (Responsive)</option>
              <option value="horizontal">Horizontal Banner</option>
              <option value="rectangle">Rectangle</option>
            </select>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">
              Top Banner Slot ID
            </label>
            <input
              type="text"
              inputMode="numeric"
              value={adCfg.topBannerSlotId}
              onChange={(e) =>
                setAdCfg((prev) => ({
                  ...prev,
                  topBannerSlotId: e.target.value.replace(/\D/g, ''),
                }))
              }
              placeholder="1234567890"
              className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 font-mono tabular-nums text-slate-900"
            />
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">
              Bottom Banner Slot ID
            </label>
            <input
              type="text"
              inputMode="numeric"
              value={adCfg.bottomBannerSlotId}
              onChange={(e) =>
                setAdCfg((prev) => ({
                  ...prev,
                  bottomBannerSlotId: e.target.value.replace(/\D/g, ''),
                }))
              }
              placeholder="0987654321"
              className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 font-mono tabular-nums text-slate-900"
            />
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">
              Post-Inline Slot ID
            </label>
            <input
              type="text"
              inputMode="numeric"
              value={adCfg.postInlineSlotId || ''}
              onChange={(e) =>
                setAdCfg((prev) => ({
                  ...prev,
                  postInlineSlotId: e.target.value.replace(/\D/g, ''),
                }))
              }
              placeholder="1122334455"
              className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 font-mono tabular-nums text-slate-900"
            />
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">
              Form-Sidebar Slot ID
            </label>
            <input
              type="text"
              inputMode="numeric"
              value={adCfg.formSidebarSlotId || ''}
              onChange={(e) =>
                setAdCfg((prev) => ({
                  ...prev,
                  formSidebarSlotId: e.target.value.replace(/\D/g, ''),
                }))
              }
              placeholder="5544332211"
              className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 font-mono tabular-nums text-slate-900"
            />
          </div>
        </div>

        {isValidPub && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>/ads.txt:</strong>{' '}
              <span className="font-mono">
                google.com, {cleanPub.replace(/^ca-/i, '')}, DIRECT, f08c47fec0942fa0
              </span>
            </span>
            <span className="text-[11px] font-semibold text-emerald-700">
              {lang === 'hi' ? 'ads.txt सक्रिय' : 'Active at /ads.txt'}
            </span>
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="button"
            disabled={saving}
            onClick={() =>
              void persistAdSettings(
                adCfg,
                lang === 'hi'
                  ? 'AdSense व विज्ञापन सेटिंग सेव हो गई!'
                  : 'AdSense & ad placement settings saved!'
              )
            }
            className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            <span>{lang === 'hi' ? 'AdSense सेटिंग सेव करें' : 'Save AdSense Settings'}</span>
          </button>
        </div>
      </div>

      {/* Card 2: Manual Custom Ads Manager */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              {lang === 'hi'
                ? 'मैन्युअल / कस्टम विज्ञापन (Shop / Custom Banner & Promo Cards)'
                : 'Manual Custom Ads & Shop Banners'}
            </h3>
            <p className="text-xs text-slate-500">
              {lang === 'hi'
                ? 'बिना AdSense अप्रूवल के भी अपने खुद के ऑफ़र, बैनर इमेज, स्पॉन्सर कार्ड या HTML ऐड दिखाएं।'
                : 'Display your own promo banners, sponsored cards, or custom snippets across portal placements with click/view stats.'}
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(adCfg.manualAdsEnabled)}
              onChange={(e) => {
                const next = { ...adCfg, manualAdsEnabled: e.target.checked };
                setAdCfg(next);
                void persistAdSettings(
                  next,
                  e.target.checked
                    ? lang === 'hi'
                      ? 'मैन्युअल विज्ञापन चालू हो गए।'
                      : 'Manual Ads enabled.'
                    : lang === 'hi'
                    ? 'मैन्युअल विज्ञापन बंद हो गए।'
                    : 'Manual Ads disabled.'
                );
              }}
            />
            <span>{lang === 'hi' ? 'मैन्युअल विज्ञापन चालू करें' : 'Enable Manual Ads'}</span>
          </label>
        </div>

        <form onSubmit={(e) => void handleSaveManualAd(e)} className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                {lang === 'hi' ? 'ऐड का नाम (Internal Title) *' : 'Ad Label / Title *'}
              </label>
              <input
                type="text"
                required
                value={adTitle}
                onChange={(e) => setAdTitle(e.target.value)}
                placeholder="e.g. Summer PVC Card Offer"
                className="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-slate-900"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                {lang === 'hi' ? 'कहाँ दिखाएं (Placement)' : 'Placement'}
              </label>
              <select
                value={adPlacement}
                onChange={(e) => setAdPlacement(e.target.value as AdPlacementType)}
                className="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-slate-900"
              >
                <option value="top">{lang === 'hi' ? 'सबसे ऊपर (Top Banner)' : 'Top Banner'}</option>
                <option value="post_inline">{lang === 'hi' ? 'पोस्ट के बीच में (Post Inline)' : 'Post Feed Inline'}</option>
                <option value="form_sidebar">{lang === 'hi' ? 'फॉर्म के पास (Form Sidebar)' : 'Form Sidebar'}</option>
                <option value="bottom">{lang === 'hi' ? 'सबसे नीचे (Bottom Banner)' : 'Bottom Banner'}</option>
              </select>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                {lang === 'hi' ? 'विज्ञापन प्रकार (Type)' : 'Ad Format Type'}
              </label>
              <select
                value={adType}
                onChange={(e) => setAdType(e.target.value as ManualAdType)}
                className="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-slate-900"
              >
                <option value="custom_card">
                  {lang === 'hi' ? 'कस्टम ऑफ़र कार्ड (Card + CTA)' : 'Promo Card + CTA'}
                </option>
                <option value="banner_image">
                  {lang === 'hi' ? 'बैनर इमेज (Image Banner)' : 'Image Banner'}
                </option>
                <option value="html_snippet">
                  {lang === 'hi' ? 'कस्टम HTML कोड' : 'Custom HTML Snippet'}
                </option>
              </select>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                {lang === 'hi' ? 'क्लिक करने पर लिंक (URL)' : 'Target Link URL'}
              </label>
              <input
                type="text"
                value={adTargetUrl}
                onChange={(e) => setAdTargetUrl(e.target.value)}
                placeholder="https://... or /support"
                className="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-slate-900"
              />
            </div>
          </div>

          {adType !== 'html_snippet' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  {lang === 'hi' ? 'इमेज URL / अपलोड' : 'Image URL / Upload'}
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={adImageUrl}
                    onChange={(e) => setAdImageUrl(e.target.value)}
                    placeholder="https://... or upload"
                    className="flex-1 min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-slate-900"
                  />
                  <label className="min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 font-medium text-slate-700 cursor-pointer hover:bg-slate-100 whitespace-nowrap shrink-0">
                    <ImageIcon className="w-3.5 h-3.5 text-blue-600" />
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => handleAdImageUpload(e.target.files?.[0])}
                    />
                  </label>
                </div>
              </div>

              {adType === 'custom_card' && (
                <>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      {lang === 'hi' ? 'हेडलाइन' : 'Headline'}
                    </label>
                    <input
                      type="text"
                      value={adHeadline}
                      onChange={(e) => setAdHeadline(e.target.value)}
                      placeholder="e.g. PVC Smart Card Print ₹30 Only"
                      className="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      {lang === 'hi' ? 'विवरण (Description)' : 'Description'}
                    </label>
                    <input
                      type="text"
                      value={adDescription}
                      onChange={(e) => setAdDescription(e.target.value)}
                      placeholder="Instant waterproof card printing..."
                      className="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      {lang === 'hi' ? 'बटन टेक्स्ट (CTA)' : 'Button Label'}
                    </label>
                    <input
                      type="text"
                      value={adCtaText}
                      onChange={(e) => setAdCtaText(e.target.value)}
                      placeholder="Order Now"
                      className="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-slate-900"
                    />
                  </div>
                </>
              )}
            </div>
          ) : (
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                {lang === 'hi' ? 'कस्टम HTML स्निपेट (बिना script टैग के)' : 'Custom HTML Snippet (scripts stripped)'}
              </label>
              <textarea
                rows={3}
                value={adHtmlCode}
                onChange={(e) => setAdHtmlCode(e.target.value)}
                placeholder='<div style="padding:12px;text-align:center">...</div>'
                className="w-full rounded-lg border border-slate-300 bg-white p-2.5 font-mono text-slate-900"
              />
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <label className="inline-flex items-center gap-1.5 font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={adActive}
                onChange={(e) => setAdActive(e.target.checked)}
              />
              <span>{lang === 'hi' ? 'विज्ञापन सक्रिय (Active)' : 'Active'}</span>
            </label>
            <div className="flex items-center gap-2">
              {editingAdId && (
                <button
                  type="button"
                  onClick={resetManualAdForm}
                  className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-3 font-semibold text-slate-700 cursor-pointer"
                >
                  {lang === 'hi' ? 'रद्द करें' : 'Cancel'}
                </button>
              )}
              <button
                type="submit"
                disabled={saving}
                className="min-h-[36px] inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 font-semibold text-white hover:bg-blue-700 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>
                  {editingAdId
                    ? lang === 'hi'
                      ? 'ऐड अपडेट करें'
                      : 'Update Ad'
                    : lang === 'hi'
                    ? 'कस्टम ऐड जोड़ें'
                    : 'Add Manual Ad'}
                </span>
              </button>
            </div>
          </div>
        </form>

        {/* Saved Manual Ads List */}
        {(adCfg.manualAds || []).length === 0 ? (
          <p className="py-4 text-center text-xs text-slate-500">
            {lang === 'hi'
              ? 'अभी कोई मैन्युअल विज्ञापन नहीं जोड़ा गया है।'
              : 'No manual custom ads created yet.'}
          </p>
        ) : (
          <div className="divide-y divide-slate-200 border-t border-slate-200">
            {(adCfg.manualAds || []).map((ad) => (
              <div key={ad.id} className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                    {ad.placement.toUpperCase()} · {ad.adType} · Views: {ad.views || 0} · Clicks: {ad.clicks || 0}
                  </p>
                  <p className="font-bold text-slate-900 mt-0.5">
                    {ad.title} {ad.headline ? `— ${ad.headline}` : ''}
                  </p>
                  {ad.targetUrl && (
                    <a
                      href={ad.targetUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] text-blue-700 hover:underline mt-0.5"
                    >
                      <span className="truncate max-w-xs">{ad.targetUrl}</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleToggleManualAd(ad)}
                    className={`min-h-[30px] rounded-lg border px-2.5 font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                      ad.active
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                        : 'border-slate-300 bg-slate-100 text-slate-600'
                    }`}
                  >
                    {ad.active ? (lang === 'hi' ? 'सक्रिय' : 'Active') : (lang === 'hi' ? 'रुका हुआ' : 'Paused')}
                  </button>
                  <button
                    type="button"
                    onClick={() => startEditManualAd(ad)}
                    className="min-h-[30px] inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5 text-blue-600" />
                    <span>{lang === 'hi' ? 'एडिट' : 'Edit'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteManualAd(ad.id)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
