import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  ExternalLink,
  FileText,
  Link2,
  Newspaper,
  Search,
  Tag,
} from 'lucide-react';
import type {
  CustomerProfile,
  DigitalServiceItem,
  Language,
  PortalPostItem,
  PublicConfig,
} from '../types';
import { sanitizeAnnouncementLinkUrl } from '../utils/api';
import { ServiceFormRunner } from './DigitalServicesPortal';
import { PortalAdBanner } from './PortalAdBanner';

interface PublicPostsPortalProps {
  lang: Language;
  config: PublicConfig;
  posts: PortalPostItem[];
  services: DigitalServiceItem[];
  customerToken: string;
  customerProfile: CustomerProfile | null;
  onRequireLogin: () => void;
  onOpenServicesTab: () => void;
}

export const PublicPostsPortal: React.FC<PublicPostsPortalProps> = ({
  lang,
  config,
  posts,
  services,
  customerToken,
  customerProfile,
  onRequireLogin,
  onOpenServicesTab,
}) => {
  const [selectedPostId, setSelectedPostId] = useState<string | null>(null);
  const [activeCategory, setActiveCategory] = useState<string>('All');
  const [searchText, setSearchText] = useState('');
  const [lastSubmittedCode, setLastSubmittedCode] = useState('');

  const categories = useMemo(() => {
    const set = new Set<string>(['All']);
    for (const p of posts) {
      if (p.category) set.add(p.category);
    }
    return Array.from(set);
  }, [posts]);

  const sortedAndFiltered = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return [...posts]
      .filter((p) => {
        if (activeCategory !== 'All' && p.category !== activeCategory) return false;
        if (!q) return true;
        return (
          p.title.toLowerCase().includes(q) ||
          (p.titleHi || '').toLowerCase().includes(q) ||
          p.summary.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q) ||
          (p.tags || []).some((t) => t.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => {
        if (Boolean(a.featured) !== Boolean(b.featured)) return a.featured ? -1 : 1;
        return (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt);
      });
  }, [posts, activeCategory, searchText]);

  const selectedPost = useMemo(
    () => posts.find((p) => p.id === selectedPostId) || null,
    [posts, selectedPostId]
  );

  if (selectedPost) {
    const linkedService = selectedPost.linkedServiceId
      ? services.find((s) => s.id === selectedPost.linkedServiceId) || null
      : null;
    const safeCta = selectedPost.ctaUrl
      ? sanitizeAnnouncementLinkUrl(selectedPost.ctaUrl)
      : { valid: false, value: '' };

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              setSelectedPostId(null);
              setLastSubmittedCode('');
            }}
            className="min-h-[38px] inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-xs sm:text-sm font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{lang === 'hi' ? 'सभी पोस्ट पर वापस जाएं' : 'Back to All Posts'}</span>
          </button>

          <span className="text-xs font-mono text-slate-500">
            {selectedPost.category} · {selectedPost.createdAt.slice(0, 10)}
          </span>
        </div>

        <article className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
          {selectedPost.coverImageUrl && (
            <img
              src={selectedPost.coverImageUrl}
              alt={selectedPost.title}
              className="w-full max-h-80 object-cover border-b border-slate-200"
            />
          )}

          <div className="p-5 sm:p-8 space-y-6">
            <div className="space-y-2 border-b border-slate-100 pb-4">
              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
                <span className="font-semibold text-blue-700">{selectedPost.category}</span>
                {selectedPost.featured && (
                  <span className="font-semibold text-amber-700">
                    {lang === 'hi' ? 'मुख्य पोस्ट (Featured)' : 'Featured'}
                  </span>
                )}
                {selectedPost.createdByRole && (
                  <span>
                    By {selectedPost.createdByRole === 'super_admin' ? 'Portal Admin' : 'Shop Owner'}
                  </span>
                )}
              </div>

              <h1 className="text-xl sm:text-2xl font-bold text-slate-900">
                {lang === 'hi' && selectedPost.titleHi ? selectedPost.titleHi : selectedPost.title}
              </h1>
              {selectedPost.titleHi && selectedPost.title !== selectedPost.titleHi && (
                <p className="text-sm text-slate-600">
                  {lang === 'hi' ? selectedPost.title : selectedPost.titleHi}
                </p>
              )}
              {selectedPost.summary && (
                <p className="text-sm text-slate-700 pt-1">{selectedPost.summary}</p>
              )}
            </div>

            {/* Post Body Content */}
            {selectedPost.content && (
              <div className="space-y-3 text-sm leading-relaxed text-slate-800 whitespace-pre-line">
                {selectedPost.content}
              </div>
            )}

            {/* Highlights */}
            {(selectedPost.highlights || []).length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  {lang === 'hi' ? 'मुख्य बिंदु (Highlights)' : 'Key Highlights'}
                </h3>
                <ul className="space-y-1.5 text-xs sm:text-sm text-slate-800">
                  {(selectedPost.highlights || []).map((item, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Important Dates & Important Links */}
            {((selectedPost.importantDates || []).length > 0 ||
              (selectedPost.importantLinks || []).length > 0) && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {(selectedPost.importantDates || []).length > 0 && (
                  <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                    <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center gap-2 text-xs font-bold text-slate-800">
                      <Calendar className="w-3.5 h-3.5 text-blue-600" />
                      <span>{lang === 'hi' ? 'महत्वपूर्ण तिथियां' : 'Important Dates'}</span>
                    </div>
                    <div className="divide-y divide-slate-100 text-xs">
                      {(selectedPost.importantDates || []).map((d, i) => (
                        <div key={i} className="px-4 py-2.5 flex items-center justify-between gap-2">
                          <span className="text-slate-600">{d.label}</span>
                          <span className="font-mono font-semibold text-slate-900">{d.value}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {(selectedPost.importantLinks || []).length > 0 && (
                  <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                    <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center gap-2 text-xs font-bold text-slate-800">
                      <Link2 className="w-3.5 h-3.5 text-blue-600" />
                      <span>{lang === 'hi' ? 'महत्वपूर्ण लिंक' : 'Important Links'}</span>
                    </div>
                    <div className="divide-y divide-slate-100 text-xs">
                      {(selectedPost.importantLinks || []).map((lk, i) => {
                        const checked = sanitizeAnnouncementLinkUrl(lk.url);
                        if (!checked.valid || !checked.value) return null;
                        return (
                          <a
                            key={i}
                            href={checked.value}
                            target={checked.value.startsWith('http') ? '_blank' : undefined}
                            rel={checked.value.startsWith('http') ? 'noopener noreferrer' : undefined}
                            className="px-4 py-2.5 flex items-center justify-between gap-2 text-blue-700 font-semibold hover:bg-slate-50"
                          >
                            <span>{lk.label}</span>
                            <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                          </a>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Primary CTA + Tags */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
              {(selectedPost.tags || []).length > 0 ? (
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <Tag className="w-3.5 h-3.5" />
                  <span>{(selectedPost.tags || []).join(' · ')}</span>
                </div>
              ) : (
                <span />
              )}
              {safeCta.valid && safeCta.value && (
                <a
                  href={safeCta.value}
                  target={safeCta.value.startsWith('http') ? '_blank' : undefined}
                  rel={safeCta.value.startsWith('http') ? 'noopener noreferrer' : undefined}
                  className="min-h-[38px] inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <span>
                    {selectedPost.ctaLabel || (lang === 'hi' ? 'आधिकारिक लिंक खोलें' : 'Open Official Link')}
                  </span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          </div>
        </article>

        <PortalAdBanner
          shopId={config.shopId}
          adsense={config.adsense}
          placement="post_inline"
          lang={lang}
        />

        {/* Embedded Customer Application Form inside this Post */}
        {linkedService && (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
            {lastSubmittedCode && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs text-emerald-900">
                <div>
                  <span className="font-bold">
                    {lang === 'hi'
                      ? `आवेदन कोड ${lastSubmittedCode} सुरक्षित किया गया।`
                      : `Submission Code ${lastSubmittedCode} saved.`}
                  </span>{' '}
                  {lang === 'hi'
                    ? 'शुल्क जांचने या ऑनलाइन पेमेंट करने के लिए सेवा टैब खोलें।'
                    : 'Open the Services & Forms tab to check fee quote or pay online.'}
                </div>
                <button
                  type="button"
                  onClick={onOpenServicesTab}
                  className="min-h-[32px] rounded-lg bg-emerald-700 px-3 font-semibold text-white hover:bg-emerald-800 cursor-pointer whitespace-nowrap shrink-0"
                >
                  {lang === 'hi' ? 'स्टेटस / पेमेंट देखें →' : 'View Status & Pay →'}
                </button>
              </div>
            )}

            <ServiceFormRunner
              lang={lang}
              service={linkedService}
              shopId={config.shopId}
              sourcePostId={selectedPost.id}
              customerToken={customerToken}
              customerProfile={customerProfile}
              onRequireLogin={onRequireLogin}
              onSubmitted={(reqItem) => setLastSubmittedCode(reqItem.requestCode)}
            />
          </section>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header & Filters */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Newspaper className="w-5 h-5 text-blue-600 shrink-0" />
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900">
                {lang === 'hi'
                  ? 'सरकारी योजनाएं, नौकरियां, रिजल्ट व ताज़ा अपडेट'
                  : 'Schemes, Govt Jobs, Admissions, Results & Shop Updates'}
              </h2>
              <p className="text-xs text-slate-500">
                {lang === 'hi'
                  ? 'पूरी जानकारी पढ़ें और किसी भी पोस्ट के अंदर मौजूद फॉर्म को सीधे ऑनलाइन भरें।'
                  : 'Read detailed notices & guides and fill embedded application forms directly.'}
              </p>
            </div>
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder={lang === 'hi' ? 'पोस्ट, योजना या टैग खोजें...' : 'Search posts, schemes, tags...'}
              className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-xs text-slate-900"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setActiveCategory(cat)}
              className={`min-h-[32px] rounded-lg px-3 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                activeCategory === cat
                  ? 'bg-slate-900 text-white'
                  : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {/* Posts Grid + Inline Ad */}
      {sortedAndFiltered.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white py-12 text-center text-sm text-slate-500">
          {lang === 'hi'
            ? 'इस श्रेणी में अभी कोई पोस्ट प्रकाशित नहीं है।'
            : 'No published posts in this category yet.'}
        </div>
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {sortedAndFiltered.slice(0, 2).map((post) => {
              const hasForm = Boolean(
                post.linkedServiceId && services.some((s) => s.id === post.linkedServiceId)
              );
              return (
                <article
                  key={post.id}
                  onClick={() => setSelectedPostId(post.id)}
                  className="rounded-2xl border border-slate-200 bg-white overflow-hidden hover:border-blue-400 transition-colors cursor-pointer flex flex-col justify-between"
                >
                  <div>
                    {post.coverImageUrl && (
                      <img
                        src={post.coverImageUrl}
                        alt={post.title}
                        className="w-full h-44 object-cover border-b border-slate-100"
                      />
                    )}
                    <div className="p-5 space-y-2.5">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-semibold text-blue-700">
                          {post.category}
                          {post.featured ? ' · Featured' : ''}
                        </span>
                        <span className="font-mono text-slate-400">{post.createdAt.slice(0, 10)}</span>
                      </div>
                      <h3 className="text-base font-bold text-slate-900">
                        {lang === 'hi' && post.titleHi ? post.titleHi : post.title}
                      </h3>
                      {post.summary && (
                        <p className="text-xs text-slate-600 line-clamp-3">{post.summary}</p>
                      )}
                    </div>
                  </div>
                  <div className="px-5 py-3 bg-slate-50 border-t border-slate-100 flex items-center justify-between text-xs font-semibold">
                    <span className="text-blue-700">
                      {lang === 'hi' ? 'पूरा पढ़ें →' : 'Read Details →'}
                    </span>
                    {hasForm && (
                      <span className="inline-flex items-center gap-1 text-emerald-700">
                        <FileText className="w-3.5 h-3.5" />
                        <span>{lang === 'hi' ? 'फॉर्म उपलब्ध' : 'Apply Online'}</span>
                      </span>
                    )}
                  </div>
                </article>
              );
            })}
          </div>

          <PortalAdBanner
            shopId={config.shopId}
            adsense={config.adsense}
            placement="post_inline"
            lang={lang}
          />

          {sortedAndFiltered.length > 2 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {sortedAndFiltered.slice(2).map((post) => {
                const hasForm = Boolean(
                  post.linkedServiceId && services.some((s) => s.id === post.linkedServiceId)
                );
                return (
                  <article
                    key={post.id}
                    onClick={() => setSelectedPostId(post.id)}
                    className="rounded-2xl border border-slate-200 bg-white overflow-hidden hover:border-blue-400 transition-colors cursor-pointer flex flex-col justify-between"
                  >
                    <div>
                      {post.coverImageUrl && (
                        <img
                          src={post.coverImageUrl}
                          alt={post.title}
                          className="w-full h-44 object-cover border-b border-slate-100"
                        />
                      )}
                      <div className="p-5 space-y-2.5">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-semibold text-blue-700">
                            {post.category}
                            {post.featured ? ' · Featured' : ''}
                          </span>
                          <span className="font-mono text-slate-400">{post.createdAt.slice(0, 10)}</span>
                        </div>
                        <h3 className="text-base font-bold text-slate-900">
                          {lang === 'hi' && post.titleHi ? post.titleHi : post.title}
                        </h3>
                        {post.summary && (
                          <p className="text-xs text-slate-600 line-clamp-3">{post.summary}</p>
                        )}
                      </div>
                    </div>
                    <div className="px-5 py-3 bg-slate-50 border-t border-slate-100 flex items-center justify-between text-xs font-semibold">
                      <span className="text-blue-700">
                        {lang === 'hi' ? 'पूरा पढ़ें →' : 'Read Details →'}
                      </span>
                      {hasForm && (
                        <span className="inline-flex items-center gap-1 text-emerald-700">
                          <FileText className="w-3.5 h-3.5" />
                          <span>{lang === 'hi' ? 'फॉर्म उपलब्ध' : 'Apply Online'}</span>
                        </span>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
