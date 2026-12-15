import React, { useState } from 'react';
import {
  ArrowLeft,
  Check,
  Clock,
  Copy,
  FileKey2,
  HelpCircle,
  Mail,
  MessageCircle,
  Phone,
  Printer,
  ShieldCheck,
} from 'lucide-react';
import type { Language, PublicConfig } from '../types';

interface SupportPageProps {
  lang: Language;
  config: PublicConfig | null;
  onBackToPrint: () => void;
}

const SUPPORT_PHONE = '7905519804';
const SUPPORT_EMAIL = 'anujkaithwar001@gmail.com';

export const SupportPage: React.FC<SupportPageProps> = ({ lang, config, onBackToPrint }) => {
  const [copiedKey, setCopiedKey] = useState<'phone' | 'email' | null>(null);

  const handleCopy = (key: 'phone' | 'email', text: string) => {
    try {
      void navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Clipboard blocked in non-HTTPS iframe
    }
  };

  const brandName = (config?.platformPublic?.websiteBrandName || '').trim() || 'PrintFlow';
  const whatsappHelpUrl = `https://wa.me/91${SUPPORT_PHONE}?text=${encodeURIComponent(
    lang === 'hi'
      ? `नमस्ते, मुझे ${config?.shopName || brandName} प्रिंट ऑर्डर में सहायता चाहिए।`
      : `Hello, I need support with my ${config?.shopName || brandName} print order.`
  )}`;

  const faqs =
    lang === 'hi'
      ? [
          {
            icon: Printer,
            title: 'पेमेंट के बाद प्रिंट कतार (Queue) में दिख रहा है?',
            body: 'आपका ऑर्डर शॉप काउंटर पर सुरक्षित पहुँच चुका है। यदि प्रिंटर व्यस्त है तो शॉप ओनर या एडमिन प्रिंट पूरा करके स्टेटस अपडेट करेंगे। जल्दी जांच के लिए अपना जॉब कोड (जैसे PF-1234) साथ रखें।',
          },
          {
            icon: ShieldCheck,
            title: 'UPI पेमेंट कट गया लेकिन ऑर्डर अपडेट नहीं हुआ?',
            body: 'कृपया अपने UPI ऐप का 12-अंकों वाला UTR / रेफरेंस नंबर और जॉब कोड ऊपर दिए गए WhatsApp नंबर 7905519804 या ईमेल पर भेजें, तुरंत वेरिफाई कर दिया जाएगा।',
          },
          {
            icon: FileKey2,
            title: 'पासवर्ड वाली PDF (जैसे e-Aadhaar) कैसे प्रिंट करें?',
            body: 'Print Studio में लॉक्ड PDF चुनते ही ब्राउज़र में पासवर्ड बॉक्स खुलेगा (e-Aadhaar के लिए नाम के पहले 4 CAPITAL अक्षर + जन्म वर्ष डालें)। पासवर्ड सिर्फ आपके फोन/PC में रहता है।',
          },
          {
            icon: Clock,
            title: 'प्रिंट करते समय मोबाइल नंबर क्यों ज़रूरी है?',
            body: '10 अंकों का मोबाइल नंबर डालने से आपका जॉब नंबर, प्रिंट स्टेटस, रसीद और लॉयल्टी पॉइंट्स सुरक्षित रहते हैं—ताकि आप बाद में Customer Login से अपने पुराने ऑर्डर भी देख सकें।',
          },
        ]
      : [
          {
            icon: Printer,
            title: 'My paid document is waiting in the Print Queue',
            body: 'Your document has been received at the shop counter. If the printer is busy, the shop owner will complete your print and update the status shortly. Keep your Job Code (e.g. PF-1234) handy.',
          },
          {
            icon: ShieldCheck,
            title: 'UPI payment completed but print status is still pending?',
            body: 'Send your Job Code and 12-digit UPI UTR / Reference number on WhatsApp (7905519804) or email anujkaithwar001@gmail.com for quick manual verification.',
          },
          {
            icon: FileKey2,
            title: 'How to print password-protected PDFs (e.g. e-Aadhaar)?',
            body: 'Select your PDF in Print Studio and enter the password in the local unlock prompt (for e-Aadhaar: first 4 CAPITAL letters of your name + birth year). Your password never leaves your device.',
          },
          {
            icon: Clock,
            title: 'Why is a 10-digit mobile number required?',
            body: 'Your mobile number links your print receipts, live status lookup, and loyalty points, and lets you sign in anytime via Regular Customer Login.',
          },
        ];

  return (
    <div className="max-w-4xl mx-auto space-y-6 pb-8">
      {/* Top Header + Back to Print Studio */}
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs font-medium text-blue-700 mb-1">
            {config ? `${config.shopName} · ${config.shopAddress}` : `${brandName} Customer Support`}
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            {lang === 'hi' ? 'ग्राहक सहायता केंद्र (Support)' : 'Customer Help & Support'}
          </h1>
          <p className="mt-1.5 text-sm text-slate-600">
            {lang === 'hi'
              ? 'प्रिंट, UPI पेमेंट या ऑर्डर से जुड़ी किसी भी मदद के लिए सीधे कॉल, WhatsApp या ईमेल करें।'
              : 'Need help with printing, UPI payments, or order pickup? Reach us directly by phone, WhatsApp, or email.'}
          </p>
        </div>

        <button
          type="button"
          onClick={onBackToPrint}
          className="min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs sm:text-sm font-semibold text-slate-800 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <ArrowLeft className="w-4 h-4 text-blue-600" />
          <span>{lang === 'hi' ? 'Print Studio पर वापस जाएं' : 'Back to Print Studio'}</span>
        </button>
      </section>

      {/* Primary Contact Channels */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Phone Call Card */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-2">
            <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center">
              <Phone className="w-5 h-5" />
            </div>
            <h2 className="text-sm font-semibold text-slate-900">
              {lang === 'hi' ? 'कॉल सपोर्ट (Mobile)' : 'Phone Support'}
            </h2>
            <p className="text-lg font-bold font-mono tabular-nums text-slate-900">
              +91 {SUPPORT_PHONE}
            </p>
            <p className="text-xs text-slate-500">
              {lang === 'hi' ? 'तुरंत कॉल सहायता के लिए' : 'Direct phone assistance for print orders'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <a
              href={`tel:+91${SUPPORT_PHONE}`}
              className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 transition-colors whitespace-nowrap"
            >
              <Phone className="w-3.5 h-3.5" />
              <span>{lang === 'hi' ? 'कॉल करें' : 'Call Now'}</span>
            </a>
            <button
              type="button"
              onClick={() => handleCopy('phone', SUPPORT_PHONE)}
              className="min-h-[40px] inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              title="Copy Phone Number"
            >
              {copiedKey === 'phone' ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>

        {/* WhatsApp Card */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-2">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
              <MessageCircle className="w-5 h-5" />
            </div>
            <h2 className="text-sm font-semibold text-slate-900">
              {lang === 'hi' ? 'WhatsApp सहायता' : 'WhatsApp Support'}
            </h2>
            <p className="text-lg font-bold font-mono tabular-nums text-slate-900">
              {SUPPORT_PHONE}
            </p>
            <p className="text-xs text-slate-500">
              {lang === 'hi'
                ? 'पेमेंट स्क्रीनशॉट या जॉब कोड भेजें'
                : 'Share payment UTR screenshot or Job Code'}
            </p>
          </div>
          <a
            href={whatsappHelpUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-800 transition-colors whitespace-nowrap"
          >
            <MessageCircle className="w-3.5 h-3.5" />
            <span>{lang === 'hi' ? 'WhatsApp पर चैट करें' : 'Chat on WhatsApp'}</span>
          </a>
        </div>

        {/* Email Card */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-2">
            <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center">
              <Mail className="w-5 h-5" />
            </div>
            <h2 className="text-sm font-semibold text-slate-900">
              {lang === 'hi' ? 'ईमेल सपोर्ट (Email)' : 'Email Support'}
            </h2>
            <p className="text-sm font-bold font-mono text-slate-900 break-all">
              {SUPPORT_EMAIL}
            </p>
            <p className="text-xs text-slate-500">
              {lang === 'hi'
                ? 'रसीद, रिफंड या तकनीकी सहायता हेतु लिखें'
                : 'Write to us for receipts, billing or technical help'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <a
              href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(`${brandName} Customer Support`)}`}
              className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              <Mail className="w-3.5 h-3.5" />
              <span>{lang === 'hi' ? 'ईमेल भेजें' : 'Send Email'}</span>
            </a>
            <button
              type="button"
              onClick={() => handleCopy('email', SUPPORT_EMAIL)}
              className="min-h-[40px] inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              title="Copy Email Address"
            >
              {copiedKey === 'email' ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>
      </section>

      {/* Common Customer Help & FAQs */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-2">
          <HelpCircle className="w-5 h-5 text-blue-600 shrink-0" />
          <h2 className="text-base font-semibold text-slate-900">
            {lang === 'hi' ? 'सामान्य सवाल व तुरंत समाधान' : 'Quick Help & Common Questions'}
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {faqs.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-1.5"
              >
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                  <Icon className="w-4 h-4 text-blue-600 shrink-0" />
                  <span>{item.title}</span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">{item.body}</p>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
