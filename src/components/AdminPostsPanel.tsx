import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Edit3,
  ExternalLink,
  FilePlus2,
  Globe,
  Image as ImageIcon,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  DigitalServiceItem,
  Language,
  PortalPostDateItem,
  PortalPostItem,
  PortalPostLanguage,
  PortalPostLinkItem,
  ServiceFormField,
  ShopConfig,
} from '../types';
import { apiUrl, getAppBasePath, normalizeShareSlug } from '../utils/api';

interface AdminPostsPanelProps {
  lang: Language;
  token: string;
  isSuperAdmin: boolean;
  shops: ShopConfig[];
  selectedShopId: string;
  effectiveShopId: string;
  services: DigitalServiceItem[];
  onPublicDataChanged: () => void;
  onServicesChanged: () => void;
}

const POST_CATEGORIES = [
  'Govt Jobs',
  'Scheme / Yojana',
  'Admission',
  'Result',
  'Admit Card',
  'Notice',
  'Blog / Guide',
  'General',
];

export const AdminPostsPanel: React.FC<AdminPostsPanelProps> = ({
  lang,
  token,
  isSuperAdmin,
  selectedShopId,
  effectiveShopId,
  services,
  onPublicDataChanged,
  onServicesChanged,
}) => {
  const [posts, setPosts] = useState<PortalPostItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [noticeMsg, setNoticeMsg] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [filterCat, setFilterCat] = useState('ALL');

  // AI Generator state
  const [aiSourceUrl, setAiSourceUrl] = useState('');
  const [aiTopic, setAiTopic] = useState('');
  const [aiCategory, setAiCategory] = useState('Scheme / Yojana');
  const [aiLanguage, setAiLanguage] = useState<PortalPostLanguage>('hi');
  const [aiIncludeForm, setAiIncludeForm] = useState(true);
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiSuggestedFields, setAiSuggestedFields] = useState<ServiceFormField[]>([]);
  const [autoCreateLinkedForm, setAutoCreateLinkedForm] = useState(true);

  // Manual / Draft Editor state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [titleHi, setTitleHi] = useState('');
  const [category, setCategory] = useState('Scheme / Yojana');
  const [postLanguage, setPostLanguage] = useState<PortalPostLanguage>('hi');
  const [scope, setScope] = useState<'global' | 'shop'>(isSuperAdmin ? 'global' : 'shop');
  const [summary, setSummary] = useState('');
  const [content, setContent] = useState('');
  const [highlightsText, setHighlightsText] = useState('');
  const [dates, setDates] = useState<PortalPostDateItem[]>([]);
  const [links, setLinks] = useState<PortalPostLinkItem[]>([]);
  const [tagsText, setTagsText] = useState('');
  const [coverImageUrl, setCoverImageUrl] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [linkedServiceId, setLinkedServiceId] = useState('');
  const [ctaLabel, setCtaLabel] = useState('');
  const [ctaUrl, setCtaUrl] = useState('');
  const [featured, setFeatured] = useState(false);
  const [published, setPublished] = useState(true);
  const [postSlug, setPostSlug] = useState('');
  const [postUnlisted, setPostUnlisted] = useState(false);
  const [copiedPostId, setCopiedPostId] = useState<string | null>(null);
  const [aiGeneratedFlag, setAiGeneratedFlag] = useState(false);
  const [saving, setSaving] = useState(false);

  const loadPosts = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const q = selectedShopId ? `?shopId=${encodeURIComponent(selectedShopId)}` : '';
      const res = await fetch(apiUrl(`/api/admin/posts${q}`), {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const d = (await res.json()) as { posts?: PortalPostItem[] };
        setPosts(Array.isArray(d.posts) ? d.posts : []);
      }
    } catch {
      setErrorMsg(lang === 'hi' ? 'पोस्ट लोड नहीं हो सकीं।' : 'Unable to load posts.');
    } finally {
      setLoading(false);
    }
  }, [token, selectedShopId, lang]);

  useEffect(() => {
    void loadPosts();
  }, [loadPosts]);

  function resetDraftForm() {
    setEditingPostId(null);
    setTitle('');
    setTitleHi('');
    setCategory('Scheme / Yojana');
    setPostLanguage('hi');
    setScope(isSuperAdmin ? 'global' : 'shop');
    setSummary('');
    setContent('');
    setHighlightsText('');
    setDates([]);
    setLinks([]);
    setTagsText('');
    setCoverImageUrl('');
    setSourceUrl('');
    setLinkedServiceId('');
    setCtaLabel('');
    setCtaUrl('');
    setFeatured(false);
    setPublished(true);
    setPostSlug('');
    setPostUnlisted(false);
    setAiGeneratedFlag(false);
    setAiSuggestedFields([]);
    setAutoCreateLinkedForm(true);
  }

  function startNewPost() {
    resetDraftForm();
    setEditorOpen(true);
    setErrorMsg('');
    setNoticeMsg('');
  }

  function startEditPost(p: PortalPostItem) {
    setEditingPostId(p.id);
    setTitle(p.title);
    setTitleHi(p.titleHi || '');
    setCategory(p.category || 'General');
    setPostLanguage(p.language || 'hi');
    setScope(p.scope === 'global' ? 'global' : 'shop');
    setSummary(p.summary || '');
    setContent(p.content || '');
    setHighlightsText((p.highlights || []).join('\n'));
    setDates(p.importantDates ? [...p.importantDates] : []);
    setLinks(p.importantLinks ? [...p.importantLinks] : []);
    setTagsText((p.tags || []).join(', '));
    setCoverImageUrl(p.coverImageUrl || '');
    setSourceUrl(p.sourceUrl || '');
    setLinkedServiceId(p.linkedServiceId || '');
    setCtaLabel(p.ctaLabel || '');
    setCtaUrl(p.ctaUrl || '');
    setFeatured(Boolean(p.featured));
    setPublished(p.published);
    setPostSlug(p.slug || '');
    setPostUnlisted(Boolean(p.unlisted));
    setAiGeneratedFlag(Boolean(p.aiGenerated));
    setAiSuggestedFields([]);
    setAutoCreateLinkedForm(false);
    setEditorOpen(true);
    setErrorMsg('');
  }

  async function handleGenerateAiPost(e: React.FormEvent) {
    e.preventDefault();
    if (!aiTopic.trim() && !aiSourceUrl.trim()) {
      setErrorMsg(
        lang === 'hi'
          ? 'कृपया कोई लिंक (URL) या विषय (Topic) दर्ज करें।'
          : 'Enter either a public reference link (URL) or a topic/prompt.'
      );
      return;
    }
    setAiGenerating(true);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const res = await fetch(apiUrl('/api/admin/posts/ai-generate'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          sourceUrl: aiSourceUrl.trim(),
          topic: aiTopic.trim(),
          category: aiCategory,
          language: aiLanguage,
          includeLinkedForm: aiIncludeForm,
        }),
      });
      const data = (await res.json()) as {
        draft?: {
          title: string;
          titleHi?: string;
          category: string;
          language: PortalPostLanguage;
          summary: string;
          content: string;
          highlights?: string[];
          importantDates?: PortalPostDateItem[];
          importantLinks?: PortalPostLinkItem[];
          tags?: string[];
          ctaLabel?: string;
          sourceUrl?: string;
          suggestedFormFields?: ServiceFormField[];
        };
        error?: string;
      };
      if (!res.ok || !data.draft) {
        setErrorMsg(data.error || 'AI could not generate the post.');
        return;
      }

      const d = data.draft;
      setEditingPostId(null);
      setTitle(d.title || '');
      setTitleHi(d.titleHi || '');
      setCategory(d.category || aiCategory);
      setPostLanguage(d.language || aiLanguage);
      setSummary(d.summary || '');
      setContent(d.content || '');
      setHighlightsText((d.highlights || []).join('\n'));
      setDates(d.importantDates || []);
      setLinks(d.importantLinks || []);
      setTagsText((d.tags || []).join(', '));
      setCtaLabel(d.ctaLabel || (lang === 'hi' ? 'ऑनलाइन आवेदन करें' : 'Apply Online'));
      setSourceUrl(d.sourceUrl || aiSourceUrl.trim());
      setAiSuggestedFields(Array.isArray(d.suggestedFormFields) ? d.suggestedFormFields : []);
      setAutoCreateLinkedForm(
        Boolean(aiIncludeForm && d.suggestedFormFields && d.suggestedFormFields.length > 0)
      );
      setAiGeneratedFlag(true);
      setPublished(true);
      if (!postSlug.trim() && d.title) {
        setPostSlug(normalizeShareSlug(d.title));
      }
      setEditorOpen(true);
      setNoticeMsg(
        lang === 'hi'
          ? 'AI ने पूरा पोस्ट तैयार कर दिया है! समीक्षा करें और पब्लिश करें।'
          : 'AI draft ready! Review details below and click Publish Post.'
      );
    } catch {
      setErrorMsg('Network error during AI generation.');
    } finally {
      setAiGenerating(false);
    }
  }

  async function handleSavePost(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() && !titleHi.trim()) {
      setErrorMsg(lang === 'hi' ? 'पोस्ट का शीर्षक आवश्यक है।' : 'Post title is required.');
      return;
    }
    setSaving(true);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      let resolvedLinkedServiceId = linkedServiceId.trim();

      // Auto-create linked form if AI generated suggested fields and none selected yet
      if (
        !resolvedLinkedServiceId &&
        autoCreateLinkedForm &&
        aiSuggestedFields.length > 0 &&
        effectiveShopId
      ) {
        const svcRes = await fetch(apiUrl('/api/admin/services'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            shopId: effectiveShopId,
            title: (title || titleHi).trim().slice(0, 75) + ' Form',
            titleHi: titleHi ? `${titleHi.trim().slice(0, 65)} फॉर्म` : undefined,
            category: category || 'Portal Form',
            description: summary.slice(0, 220),
            pricingMode: 'quote_later',
            basePrice: 0,
            allowGuestSubmit: true,
            aiGenerated: true,
            sourceUrl: sourceUrl || undefined,
            active: true,
            fields: aiSuggestedFields,
          }),
        });
        if (svcRes.ok) {
          const svcData = (await svcRes.json()) as { service?: DigitalServiceItem };
          if (svcData.service?.id) {
            resolvedLinkedServiceId = svcData.service.id;
            onServicesChanged();
          }
        }
      }

      const payload = {
        shopId: isSuperAdmin && scope === 'global' ? 'global' : effectiveShopId,
        scope: isSuperAdmin ? scope : 'shop',
        title: (title || titleHi).trim(),
        titleHi: titleHi.trim() || undefined,
        category: category.trim() || 'General',
        language: postLanguage,
        summary: summary.trim(),
        content: content.trim(),
        highlights: highlightsText
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean),
        importantDates: dates.filter((d) => d.label.trim() && d.value.trim()),
        importantLinks: links.filter((l) => l.label.trim() && l.url.trim()),
        tags: tagsText
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        coverImageUrl: coverImageUrl.trim() || undefined,
        sourceUrl: sourceUrl.trim() || undefined,
        linkedServiceId: resolvedLinkedServiceId || undefined,
        ctaLabel: ctaLabel.trim() || undefined,
        ctaUrl: ctaUrl.trim() || undefined,
        slug: normalizeShareSlug(postSlug) || undefined,
        unlisted: postUnlisted,
        featured,
        published,
        aiGenerated: aiGeneratedFlag,
      };

      const url = editingPostId ? `/api/admin/posts/${editingPostId}` : '/api/admin/posts';
      const method = editingPostId ? 'PUT' : 'POST';
      const res = await fetch(apiUrl(url), {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setErrorMsg(data.error || 'Could not save post.');
        return;
      }

      setEditorOpen(false);
      resetDraftForm();
      setNoticeMsg(
        lang === 'hi'
          ? 'पोस्ट सफलतापूर्वक सेव व अपडेट हो गई!'
          : 'Post saved and published to portal feed!'
      );
      onPublicDataChanged();
      await loadPosts();
    } finally {
      setSaving(false);
    }
  }

  async function handleTogglePublish(post: PortalPostItem) {
    const res = await fetch(apiUrl(`/api/admin/posts/${post.id}`), {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ published: !post.published }),
    });
    if (res.ok) {
      onPublicDataChanged();
      await loadPosts();
    } else {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      setErrorMsg(d.error || 'Permission denied.');
    }
  }

  async function handleDeletePost(id: string) {
    const res = await fetch(apiUrl(`/api/admin/posts/${id}`), {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      onPublicDataChanged();
      await loadPosts();
    } else {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      setErrorMsg(d.error || 'Could not delete post.');
    }
  }

  function handleCoverImageUpload(file: File | undefined) {
    if (!file) return;
    if (file.size > 380 * 1024) {
      setErrorMsg(lang === 'hi' ? 'कवर इमेज 380 KB से कम रखें।' : 'Keep uploaded image under 380 KB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCoverImageUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  }

  function getPostSharePath(p: PortalPostItem): string {
    const slug = (p.slug || p.id).toLowerCase().replace(/[^a-z0-9-]+/g, '-');
    return `${getAppBasePath()}/${slug}`;
  }

  async function handleCopyPostLink(p: PortalPostItem) {
    const fullUrl =
      typeof window !== 'undefined'
        ? `${window.location.origin}${getPostSharePath(p)}`
        : getPostSharePath(p);
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedPostId(p.id);
      window.setTimeout(() => setCopiedPostId((prev) => (prev === p.id ? null : prev)), 2000);
      setNoticeMsg(
        lang === 'hi'
          ? `डायरेक्ट पोस्ट लिंक कॉपी हो गया: ${fullUrl}`
          : `Direct post link copied: ${fullUrl}`
      );
    } catch {
      setNoticeMsg(fullUrl);
    }
  }

  const filteredPosts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return posts.filter((p) => {
      if (filterCat !== 'ALL' && p.category !== filterCat) return false;
      if (
        q &&
        !`${p.title} ${p.titleHi || ''} ${p.summary} ${p.category}`.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [posts, filterCat, searchQuery]);

  return (
    <div className="space-y-5">
      {/* AI Post Generator (URL Link / Topic -> Full Post in Hindi or English) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-blue-600" />
              <span>
                {lang === 'hi'
                  ? 'AI पोस्ट जनरेटर (लिंक या टॉपिक से स्वतः हिन्दी/अंग्रेज़ी पोस्ट बनाएं)'
                  : 'AI Post Writer (Auto-Create Post from Link or Topic in Hindi / English)'}
              </span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {lang === 'hi'
                ? 'सरकारी योजना, जॉब, एडमिशन, रिजल्ट या किसी भी वेबसाइट का लिंक/टॉपिक डालें — AI स्वतः पूरा पोस्ट व आवेदन फॉर्म बना देगा।'
                : 'Paste a public webpage URL or enter a topic — AI writes a structured post with key dates, links, and an optional attached form.'}
            </p>
          </div>
          <button
            type="button"
            onClick={startNewPost}
            className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{lang === 'hi' ? 'मैन्युअल पोस्ट लिखें' : 'Write Manual Post'}</span>
          </button>
        </div>

        <form onSubmit={(e) => void handleGenerateAiPost(e)} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end text-xs">
          <div className="sm:col-span-5">
            <label className="block font-medium text-slate-700 mb-1">
              {lang === 'hi' ? 'संदर्भ वेबसाइट लिंक URL (वैकल्पिक)' : 'Reference Webpage URL (Optional)'}
            </label>
            <input
              type="url"
              value={aiSourceUrl}
              onChange={(e) => setAiSourceUrl(e.target.value)}
              placeholder="https://example.gov.in/scheme-notification"
              className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-slate-900"
            />
          </div>

          <div className="sm:col-span-3">
            <label className="block font-medium text-slate-700 mb-1">
              {lang === 'hi' ? 'पोस्ट कैटेगरी' : 'Category'}
            </label>
            <select
              value={aiCategory}
              onChange={(e) => setAiCategory(e.target.value)}
              className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 text-slate-900"
            >
              {POST_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2">
            <label className="block font-medium text-slate-700 mb-1">
              {lang === 'hi' ? 'भाषा (Language)' : 'Post Language'}
            </label>
            <select
              value={aiLanguage}
              onChange={(e) => setAiLanguage(e.target.value as PortalPostLanguage)}
              className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 text-slate-900"
            >
              <option value="hi">Hindi (हिन्दी)</option>
              <option value="bilingual">Hindi + English</option>
              <option value="en">English</option>
            </select>
          </div>

          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={aiGenerating}
              className="w-full min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              {aiGenerating ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>{lang === 'hi' ? 'AI पोस्ट बनाएं' : 'Generate Post'}</span>
            </button>
          </div>

          <div className="sm:col-span-8">
            <label className="block font-medium text-slate-700 mb-1">
              {lang === 'hi'
                ? 'टॉपिक / विवरण (जैसे: यूपी छात्रवृत्ति ऑनलाइन फॉर्म पात्रता व जरूरी दस्तावेज)'
                : 'Topic / Instructions (e.g. PM Surya Ghar Muft Bijli Yojana eligibility & apply steps)'}
            </label>
            <input
              type="text"
              value={aiTopic}
              onChange={(e) => setAiTopic(e.target.value)}
              placeholder={
                lang === 'hi'
                  ? 'विषय लिखें या ऊपर केवल लिंक पेस्ट करें...'
                  : 'Describe topic or paste reference URL above...'
              }
              className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-slate-900"
            />
          </div>

          <div className="sm:col-span-4 pb-2 flex items-center">
            <label className="inline-flex items-center gap-2 text-slate-700 font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={aiIncludeForm}
                onChange={(e) => setAiIncludeForm(e.target.checked)}
              />
              <span>
                {lang === 'hi'
                  ? 'पोस्ट के साथ ऑनलाइन फॉर्म भी स्वतः बनाएं'
                  : 'Also generate customer application form'}
              </span>
            </label>
          </div>
        </form>
      </div>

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

      {/* Manual / AI Draft Post Editor */}
      {editorOpen && (
        <form
          onSubmit={(e) => void handleSavePost(e)}
          className="rounded-2xl border border-blue-200 bg-white p-5 sm:p-6 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <h3 className="text-sm font-bold text-slate-900">
              {editingPostId
                ? lang === 'hi'
                  ? 'पोस्ट एडिट करें'
                  : 'Edit Portal Post'
                : lang === 'hi'
                ? 'नई पोस्ट बनाएं / पब्लिश करें'
                : 'Create & Publish Portal Post'}
            </h3>
            <button
              type="button"
              onClick={() => {
                setEditorOpen(false);
                resetDraftForm();
              }}
              className="text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              {lang === 'hi' ? 'बंद करें' : 'Close'}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="lg:col-span-2">
              <label className="block font-medium text-slate-700 mb-1">
                {lang === 'hi' ? 'शीर्षक (English / URL) *' : 'Post Title *'}
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. SSC GD Constable Online Form 2026"
                className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-slate-900"
              />
            </div>

            <div className="lg:col-span-2">
              <label className="block font-medium text-slate-700 mb-1">
                {lang === 'hi' ? 'शीर्षक (हिन्दी - पोर्टल पर दिखेगा)' : 'Hindi Title (Optional)'}
              </label>
              <input
                type="text"
                value={titleHi}
                onChange={(e) => setTitleHi(e.target.value)}
                placeholder="जैसे: एसएससी जीडी भर्ती ऑनलाइन आवेदन"
                className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-slate-900"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                {lang === 'hi' ? 'कैटेगरी' : 'Category'}
              </label>
              <input
                type="text"
                list="post-cat-list"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-slate-900"
              />
              <datalist id="post-cat-list">
                {POST_CATEGORIES.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                {lang === 'hi' ? 'भाषा' : 'Language'}
              </label>
              <select
                value={postLanguage}
                onChange={(e) => setPostLanguage(e.target.value as PortalPostLanguage)}
                className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-slate-900"
              >
                <option value="hi">Hindi (हिन्दी)</option>
                <option value="bilingual">Hindi + English</option>
                <option value="en">English</option>
              </select>
            </div>

            {isSuperAdmin && (
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  {lang === 'hi' ? 'दृश्यता (Scope)' : 'Visibility'}
                </label>
                <select
                  value={scope}
                  onChange={(e) => setScope(e.target.value as 'global' | 'shop')}
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-slate-900"
                >
                  <option value="global">{lang === 'hi' ? 'सभी शॉप्स (Global)' : 'All Shops (Global)'}</option>
                  <option value="shop">{lang === 'hi' ? 'केवल चुनी शॉप' : 'Selected Shop'}</option>
                </select>
              </div>
            )}

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                {lang === 'hi' ? 'पोस्ट में फॉर्म जोड़ें (Link Form)' : 'Attach Form Inside Post'}
              </label>
              <select
                value={linkedServiceId}
                onChange={(e) => setLinkedServiceId(e.target.value)}
                className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-slate-900"
              >
                <option value="">
                  {lang === 'hi' ? '-- कोई फॉर्म लिंक नहीं --' : '-- No Attached Form --'}
                </option>
                {services.map((sv) => (
                  <option key={sv.id} value={sv.id}>
                    {sv.title} ({sv.code})
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2 lg:col-span-4">
              <label className="block font-medium text-slate-700 mb-1">
                {lang === 'hi' ? 'संक्षिप्त सारांश (Summary)' : 'Short Summary'}
              </label>
              <input
                type="text"
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                placeholder={lang === 'hi' ? 'पोस्ट कार्ड पर दिखने वाला 1-2 लाइन का परिचय...' : '1-2 line summary shown on feed card...'}
                className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-slate-900"
              />
            </div>

            <div className="sm:col-span-2 lg:col-span-4">
              <label className="block font-medium text-slate-700 mb-1">
                {lang === 'hi' ? 'पूरा विवरण / आर्टिकल (Content)' : 'Full Post Content'}
              </label>
              <textarea
                rows={6}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder={
                  lang === 'hi'
                    ? 'योजना/भर्ती की पूरी जानकारी, पात्रता, आवश्यक दस्तावेज व आवेदन प्रक्रिया लिखें...'
                    : 'Full post body, eligibility criteria, steps, required documents...'
                }
                className="w-full rounded-lg border border-slate-300 p-3 text-slate-900"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block font-medium text-slate-700 mb-1">
                {lang === 'hi' ? 'मुख्य बिंदु (हर लाइन एक पॉइंट)' : 'Key Highlights (One per line)'}
              </label>
              <textarea
                rows={4}
                value={highlightsText}
                onChange={(e) => setHighlightsText(e.target.value)}
                placeholder={lang === 'hi' ? 'पात्रता: 10वीं पास\nआयु सीमा: 18-25 वर्ष' : 'Eligibility: 10th Pass\nAge Limit: 18-25 years'}
                className="w-full rounded-lg border border-slate-300 p-2.5 text-slate-900"
              />
            </div>

            <div className="sm:col-span-2 space-y-2">
              <div className="flex items-center justify-between">
                <label className="font-medium text-slate-700">
                  {lang === 'hi' ? 'महत्वपूर्ण तिथियाँ (Dates)' : 'Important Dates'}
                </label>
                <button
                  type="button"
                  onClick={() => setDates((prev) => [...prev, { label: '', value: '' }])}
                  className="text-blue-700 font-semibold hover:underline cursor-pointer"
                >
                  + {lang === 'hi' ? 'तिथि जोड़ें' : 'Add Date'}
                </button>
              </div>
              {dates.map((d, i) => (
                <div key={i} className="grid grid-cols-11 gap-1.5">
                  <input
                    type="text"
                    value={d.label}
                    onChange={(e) =>
                      setDates((prev) => prev.map((x, idx) => (idx === i ? { ...x, label: e.target.value } : x)))
                    }
                    placeholder="Last Date"
                    className="col-span-5 min-h-[32px] rounded border border-slate-300 px-2"
                  />
                  <input
                    type="text"
                    value={d.value}
                    onChange={(e) =>
                      setDates((prev) => prev.map((x, idx) => (idx === i ? { ...x, value: e.target.value } : x)))
                    }
                    placeholder="30 May 2026"
                    className="col-span-5 min-h-[32px] rounded border border-slate-300 px-2"
                  />
                  <button
                    type="button"
                    onClick={() => setDates((prev) => prev.filter((_, idx) => idx !== i))}
                    className="col-span-1 text-red-500 hover:text-red-700 cursor-pointer"
                  >
                    ×
                  </button>
                </div>
              ))}

              <div className="flex items-center justify-between pt-1">
                <label className="font-medium text-slate-700">
                  {lang === 'hi' ? 'जरूरी लिंक (Links)' : 'Important Links'}
                </label>
                <button
                  type="button"
                  onClick={() => setLinks((prev) => [...prev, { label: '', url: '' }])}
                  className="text-blue-700 font-semibold hover:underline cursor-pointer"
                >
                  + {lang === 'hi' ? 'लिंक जोड़ें' : 'Add Link'}
                </button>
              </div>
              {links.map((l, i) => (
                <div key={i} className="grid grid-cols-11 gap-1.5">
                  <input
                    type="text"
                    value={l.label}
                    onChange={(e) =>
                      setLinks((prev) => prev.map((x, idx) => (idx === i ? { ...x, label: e.target.value } : x)))
                    }
                    placeholder="Official Notice"
                    className="col-span-4 min-h-[32px] rounded border border-slate-300 px-2"
                  />
                  <input
                    type="url"
                    value={l.url}
                    onChange={(e) =>
                      setLinks((prev) => prev.map((x, idx) => (idx === i ? { ...x, url: e.target.value } : x)))
                    }
                    placeholder="https://..."
                    className="col-span-6 min-h-[32px] rounded border border-slate-300 px-2"
                  />
                  <button
                    type="button"
                    onClick={() => setLinks((prev) => prev.filter((_, idx) => idx !== i))}
                    className="col-span-1 text-red-500 hover:text-red-700 cursor-pointer"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>

            <div className="sm:col-span-2">
              <label className="block font-medium text-slate-700 mb-1">
                {lang === 'hi' ? 'कवर इमेज URL या अपलोड' : 'Cover Image URL / Upload'}
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={coverImageUrl}
                  onChange={(e) => setCoverImageUrl(e.target.value)}
                  placeholder="https://... or upload"
                  className="flex-1 min-h-[36px] rounded-lg border border-slate-300 px-2.5 text-slate-900"
                />
                <label className="min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-2.5 font-medium text-slate-700 cursor-pointer hover:bg-slate-100 whitespace-nowrap shrink-0">
                  <ImageIcon className="w-3.5 h-3.5 text-blue-600" />
                  <span>{lang === 'hi' ? 'अपलोड' : 'Upload'}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => handleCoverImageUpload(e.target.files?.[0])}
                  />
                </label>
              </div>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                {lang === 'hi' ? 'टैग्स (कॉमा से अलग करें)' : 'Tags (Comma separated)'}
              </label>
              <input
                type="text"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="Yojana, Online Form, 2026"
                className="w-full min-h-[36px] rounded-lg border border-slate-300 px-2.5 text-slate-900"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                {lang === 'hi' ? 'CTA बटन नाम' : 'Action Button Label'}
              </label>
              <input
                type="text"
                value={ctaLabel}
                onChange={(e) => setCtaLabel(e.target.value)}
                placeholder={lang === 'hi' ? 'अभी आवेदन भरें' : 'Apply via Shop'}
                className="w-full min-h-[36px] rounded-lg border border-slate-300 px-2.5 text-slate-900"
              />
            </div>

            <div className="sm:col-span-2 lg:col-span-4 rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                <div className="sm:col-span-6">
                  <label className="block font-medium text-slate-700 mb-1">
                    {lang === 'hi' ? 'कस्टम शेयर लिंक (URL Slug)' : 'Custom Share URL Slug'}
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={postSlug}
                      onChange={(e) => setPostSlug(e.target.value)}
                      onBlur={() => setPostSlug((v) => normalizeShareSlug(v))}
                      placeholder="e.g. cm-kamal-yojana-notice"
                      className="w-full min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => setPostSlug(normalizeShareSlug(title || 'post-link'))}
                      className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap cursor-pointer"
                    >
                      Auto
                    </button>
                  </div>
                </div>
                <div className="sm:col-span-6 pt-4">
                  <label className="inline-flex items-center gap-1.5 font-semibold text-amber-900 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={postUnlisted}
                      onChange={(e) => setPostUnlisted(e.target.checked)}
                    />
                    <span>
                      {lang === 'hi'
                        ? 'पूरी वेबसाइट पर न दिखाएं (केवल डायरेक्ट लिंक से खुले)'
                        : 'Hide from Main Website (Direct Share Link Only)'}
                    </span>
                  </label>
                </div>
              </div>
              <p className="text-[11px] font-mono text-slate-500 truncate">
                {typeof window !== 'undefined' ? window.location.origin : 'https://yourdomain.com'}
                {getAppBasePath()}/
                <strong className="text-blue-700">
                  {normalizeShareSlug(postSlug) || normalizeShareSlug(title) || editingPostId || 'post-link'}
                </strong>
              </p>
            </div>
          </div>

          {!linkedServiceId && aiSuggestedFields.length > 0 && (
            <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-3 text-xs space-y-2">
              <label className="inline-flex items-center gap-2 font-semibold text-blue-900 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoCreateLinkedForm}
                  onChange={(e) => setAutoCreateLinkedForm(e.target.checked)}
                />
                <FilePlus2 className="w-4 h-4 text-blue-700" />
                <span>
                  {lang === 'hi'
                    ? `AI द्वारा बनाए गए ${aiSuggestedFields.length} फ़ील्ड्स का ऑनलाइन फॉर्म भी साथ सेव करें (${aiSuggestedFields.map((f) => f.label).slice(0, 4).join(', ')}...)`
                    : `Auto-create & attach AI form (${aiSuggestedFields.length} fields: ${aiSuggestedFields.map((f) => f.label).slice(0, 4).join(', ')}...)`}
                </span>
              </label>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 text-xs">
            <div className="flex flex-wrap items-center gap-4">
              <label className="inline-flex items-center gap-1.5 font-medium text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={published}
                  onChange={(e) => setPublished(e.target.checked)}
                />
                <span>{lang === 'hi' ? 'पोस्ट सक्रिय / पब्लिश रखें' : 'Published / Active'}</span>
              </label>
              <label className="inline-flex items-center gap-1.5 font-medium text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={featured}
                  onChange={(e) => setFeatured(e.target.checked)}
                />
                <span>{lang === 'hi' ? 'प्रमुख (Featured) पिन करें' : 'Pin as Featured'}</span>
              </label>
            </div>

            <button
              type="submit"
              disabled={saving}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              <span>
                {editingPostId
                  ? lang === 'hi'
                    ? 'पोस्ट अपडेट करें'
                    : 'Update Post'
                  : lang === 'hi'
                  ? 'पोस्ट पब्लिश करें'
                  : 'Publish Post'}
              </span>
            </button>
          </div>
        </form>
      )}

      {/* Existing Posts List */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              {lang === 'hi' ? `प्रकाशित पोस्ट व ड्राफ्ट (${posts.length})` : `Portal Posts (${posts.length})`}
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={lang === 'hi' ? 'पोस्ट खोजें...' : 'Search posts...'}
              className="min-h-[34px] rounded-lg border border-slate-300 px-2.5 text-slate-900"
            />
            <select
              value={filterCat}
              onChange={(e) => setFilterCat(e.target.value)}
              className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-2.5 text-slate-900"
            >
              <option value="ALL">{lang === 'hi' ? 'सभी कैटेगरी' : 'All Categories'}</option>
              {POST_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void loadPosts()}
              disabled={loading}
              className="min-h-[34px] inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {filteredPosts.length === 0 ? (
          <p className="py-8 text-center text-xs text-slate-500">
            {lang === 'hi'
              ? 'अभी कोई पोस्ट नहीं है। ऊपर AI या मैन्युअल पोस्ट बटन से नई पोस्ट जोड़ें।'
              : 'No posts yet. Generate one with AI or click Write Manual Post above.'}
          </p>
        ) : (
          <div className="divide-y divide-slate-200">
            {filteredPosts.map((p) => {
              const linkedSvc = p.linkedServiceId
                ? services.find((s) => s.id === p.linkedServiceId)
                : null;
              const canModify = isSuperAdmin || p.scope !== 'global';
              return (
                <div key={p.id} className="py-3.5 flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-[11px] font-mono text-slate-500">
                      {p.category} · {p.language.toUpperCase()} ·{' '}
                      {p.scope === 'global' ? 'GLOBAL' : 'SHOP'}
                      {p.aiGenerated ? ' · AI' : ''}
                      {p.featured ? ' · FEATURED' : ''}
                      {p.unlisted ? ' · DIRECT LINK ONLY (HIDDEN)' : ''}
                      {linkedSvc ? ` · Form: ${linkedSvc.title}` : ''}
                    </p>
                    <h4 className="text-sm font-bold text-slate-900">
                      {p.titleHi && lang === 'hi' ? p.titleHi : p.title}
                    </h4>
                    {p.titleHi && p.title !== p.titleHi && (
                      <p className="text-xs text-slate-600">
                        {lang === 'hi' ? p.title : p.titleHi}
                      </p>
                    )}
                    {p.summary && (
                      <p className="text-xs text-slate-500 line-clamp-2 max-w-3xl">{p.summary}</p>
                    )}
                    <p className="text-[11px] font-mono text-blue-700 truncate max-w-xl">
                      {typeof window !== 'undefined' ? window.location.origin : ''}
                      {getPostSharePath(p)}
                    </p>
                    {p.sourceUrl && (
                      <a
                        href={p.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] text-blue-700 hover:underline"
                      >
                        <Globe className="w-3 h-3" />
                        <span className="truncate max-w-xs">{p.sourceUrl}</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>

                  {canModify && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleCopyPostLink(p)}
                        className="min-h-[32px] inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 text-xs font-semibold text-blue-800 hover:bg-blue-100 whitespace-nowrap shrink-0 cursor-pointer"
                        title={lang === 'hi' ? 'डायरेक्ट पोस्ट लिंक कॉपी करें' : 'Copy direct shareable post link'}
                      >
                        <Link2 className="w-3.5 h-3.5" />
                        <span>
                          {copiedPostId === p.id
                            ? lang === 'hi'
                              ? 'कॉपी हुआ'
                              : 'Copied'
                            : lang === 'hi'
                            ? 'लिंक कॉपी'
                            : 'Share Link'}
                        </span>
                      </button>
                      <a
                        href={getPostSharePath(p)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[32px] inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        title={lang === 'hi' ? 'डायरेक्ट लिंक खोलें' : 'Open direct post page'}
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                      <button
                        type="button"
                        onClick={() => void handleTogglePublish(p)}
                        className={`min-h-[32px] rounded-lg border px-2.5 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                          p.published
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                            : 'border-slate-300 bg-slate-100 text-slate-600'
                        }`}
                      >
                        {p.published
                          ? lang === 'hi'
                            ? 'लाइव'
                            : 'Published'
                          : lang === 'hi'
                          ? 'ड्राफ्ट'
                          : 'Draft'}
                      </button>
                      <button
                        type="button"
                        onClick={() => startEditPost(p)}
                        className="min-h-[32px] inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5 text-blue-600" />
                        <span>{lang === 'hi' ? 'एडिट' : 'Edit'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeletePost(p.id)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                        title="Delete post"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
