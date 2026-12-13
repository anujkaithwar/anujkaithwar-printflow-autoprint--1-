import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell,
  Download,
  FileText,
  Loader2,
  MessageSquare,
  Mic,
  MicOff,
  Paperclip,
  Phone,
  PhoneCall,
  PhoneIncoming,
  PhoneOff,
  Send,
  Shield,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import type {
  CallSignalEvent,
  ChatChannelType,
  ChatMessageItem,
  Language,
  MessageToneId,
} from '../types';
import { apiUrl, getOrCreateClientDeviceId } from '../utils/api';
import {
  ensureAudioUnlocked,
  getSavedMessageTone,
  MESSAGE_TONE_OPTIONS,
  playMessageTone,
  saveMessageTone,
  startLoopingCallRingtone,
} from '../utils/soundEffects';

const RTC_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

type VoiceCallPhase = 'idle' | 'calling' | 'ringing' | 'connected';

interface ChatThreadSummary {
  key: string;
  channel: ChatChannelType;
  shopId: string;
  shopName: string;
  deviceId?: string;
  label: string;
  lastMessage: string;
  lastAt: string;
  unreadCount: number;
}

function formatShortTime(iso?: string): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

// ---------------------------------------------------------------------------
// Customer <-> Shop Floating Drawer (Device-scoped)
// ---------------------------------------------------------------------------
interface CustomerChatCallDrawerProps {
  lang: Language;
  shopId: string;
  shopName: string;
  chatEnabled?: boolean;
  voiceCallEnabled?: boolean;
  customerName?: string;
  customerPhone?: string;
  isRegisteredCustomer?: boolean;
  customerToken?: string;
  liveChatMessage?: ChatMessageItem | null;
  liveCallSignal?: CallSignalEvent | null;
}

export const CustomerChatCallDrawer: React.FC<CustomerChatCallDrawerProps> = ({
  lang,
  shopId,
  shopName,
  chatEnabled = true,
  voiceCallEnabled = true,
  customerName,
  customerPhone,
  isRegisteredCustomer = false,
  customerToken,
  liveChatMessage,
  liveCallSignal,
}) => {
  const [deviceId] = useState<string>(() => getOrCreateClientDeviceId());
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [textInput, setTextInput] = useState('');
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [tone, setTone] = useState<MessageToneId>(() => getSavedMessageTone());
  const [remoteCallEnabled, setRemoteCallEnabled] = useState<boolean>(voiceCallEnabled);

  // Voice Call State
  const [callPhase, setCallPhase] = useState<VoiceCallPhase>('idle');
  const [callPeerName, setCallPeerName] = useState(shopName);
  const [callError, setCallError] = useState('');
  const [micMuted, setMicMuted] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const lastSeenMsgIdRef = useRef<string>('');
  const seenSignalIdsRef = useRef<Set<string>>(new Set());
  const callSinceRef = useRef<string>('');

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeCallIdRef = useRef<string>('');
  const activeToRoleRef = useRef<CallSignalEvent['toRole']>('shop_owner');
  const incomingOfferRef = useRef<CallSignalEvent | null>(null);
  const pendingIceRef = useRef<Record<string, RTCIceCandidateInit[]>>({});

  const cleanupCall = useCallback(() => {
    if (pcRef.current) {
      try {
        pcRef.current.onicecandidate = null;
        pcRef.current.ontrack = null;
        pcRef.current.onconnectionstatechange = null;
        pcRef.current.close();
      } catch {
        // Ignore close errors
      }
      pcRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((tr) => tr.stop());
      localStreamRef.current = null;
    }
    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = null;
    }
    activeCallIdRef.current = '';
    activeToRoleRef.current = 'shop_owner';
    incomingOfferRef.current = null;
    pendingIceRef.current = {};
    setCallPhase('idle');
    setMicMuted(false);
  }, []);

  useEffect(() => {
    setRemoteCallEnabled(voiceCallEnabled);
  }, [voiceCallEnabled]);

  useEffect(() => {
    if (callPhase !== 'ringing') return;
    return startLoopingCallRingtone();
  }, [callPhase]);

  useEffect(() => {
    return () => {
      cleanupCall();
    };
  }, [cleanupCall]);

  useEffect(() => {
    if (open) {
      setUnreadCount(0);
      setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 60);
    }
  }, [open, messages.length]);

  const loadMessages = useCallback(
    async (notifyOnNew = false) => {
      if (!shopId || !chatEnabled) return;
      try {
        const res = await fetch(
          apiUrl(`/api/chat/messages?shopId=${encodeURIComponent(shopId)}&deviceId=${encodeURIComponent(deviceId)}`),
          { headers: { 'x-client-device-id': deviceId } }
        );
        if (!res.ok) return;
        const data = (await res.json()) as {
          disabled?: boolean;
          voiceCallEnabled?: boolean;
          messages?: ChatMessageItem[];
        };
        if (typeof data.voiceCallEnabled === 'boolean') {
          setRemoteCallEnabled(data.voiceCallEnabled);
        }
        const list = Array.isArray(data.messages) ? data.messages : [];
        if (list.length > 0) {
          const newest = list[list.length - 1];
          if (
            notifyOnNew &&
            lastSeenMsgIdRef.current &&
            newest.id !== lastSeenMsgIdRef.current &&
            newest.senderRole !== 'customer'
          ) {
            playMessageTone(getSavedMessageTone());
            if (!open) setUnreadCount((c) => c + 1);
          }
          lastSeenMsgIdRef.current = newest.id;
        }
        setMessages(list);
      } catch {
        // Silent retry next cycle
      }
    },
    [shopId, chatEnabled, deviceId, open]
  );

  useEffect(() => {
    if (!chatEnabled) return;
    void loadMessages(false);
    const interval = window.setInterval(() => {
      void loadMessages(true);
    }, open ? 4000 : 9000);
    return () => window.clearInterval(interval);
  }, [chatEnabled, open, loadMessages]);

  useEffect(() => {
    if (!liveChatMessage) return;
    if (
      liveChatMessage.channel === 'shop_customer' &&
      liveChatMessage.shopId === shopId &&
      liveChatMessage.deviceId === deviceId
    ) {
      setMessages((prev) => (prev.some((m) => m.id === liveChatMessage.id) ? prev : [...prev, liveChatMessage]));
      if (liveChatMessage.id !== lastSeenMsgIdRef.current && liveChatMessage.senderRole !== 'customer') {
        lastSeenMsgIdRef.current = liveChatMessage.id;
        playMessageTone(getSavedMessageTone());
        if (!open) setUnreadCount((c) => c + 1);
      }
    }
  }, [liveChatMessage, shopId, deviceId, open]);

  const sendSignal = useCallback(
    async (
      type: CallSignalEvent['type'],
      callId: string,
      payload: unknown = null,
      toRole: CallSignalEvent['toRole'] = 'shop_owner'
    ) => {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'x-client-device-id': deviceId,
      };
      if (customerToken) headers['x-customer-token'] = customerToken;
      const res = await fetch(apiUrl('/api/chat/call/signal'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          callId,
          channel: 'shop_customer',
          shopId,
          deviceId,
          fromName: customerName?.trim() || 'Customer',
          fromPhone: customerPhone?.trim() || '',
          isRegisteredCustomer: Boolean(isRegisteredCustomer),
          toRole,
          type,
          payload,
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Call signal failed');
      }
    },
    [deviceId, shopId, customerName, customerPhone, isRegisteredCustomer, customerToken]
  );

  const flushPendingIce = useCallback(async (callId: string, pc: RTCPeerConnection) => {
    const queued = pendingIceRef.current[callId];
    if (!queued || queued.length === 0) return;
    delete pendingIceRef.current[callId];
    for (const cand of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(cand));
      } catch {
        // Ignore stale ICE
      }
    }
  }, []);

  const handleIncomingSignal = useCallback(
    async (ev: CallSignalEvent) => {
      if (!ev || seenSignalIdsRef.current.has(ev.id)) return;
      seenSignalIdsRef.current.add(ev.id);
      if (ev.channel !== 'shop_customer' || ev.shopId !== shopId || ev.deviceId !== deviceId) return;
      if (ev.fromRole === 'customer') return;

      if (ev.type === 'offer') {
        incomingOfferRef.current = ev;
        activeCallIdRef.current = ev.callId;
        activeToRoleRef.current = ev.fromRole || 'shop_owner';
        setCallPeerName(ev.fromName || shopName);
        setCallError('');
        setCallPhase('ringing');
        setOpen(true);
        return;
      }

      if (ev.type === 'answer' && pcRef.current && ev.callId === activeCallIdRef.current) {
        try {
          activeToRoleRef.current = ev.fromRole || 'shop_owner';
          await pcRef.current.setRemoteDescription(new RTCSessionDescription(ev.payload as RTCSessionDescriptionInit));
          await flushPendingIce(ev.callId, pcRef.current);
          setCallPhase('connected');
        } catch {
          setCallError('Could not connect remote audio.');
        }
        return;
      }

      if (ev.type === 'ice' && ev.payload) {
        const cand = ev.payload as RTCIceCandidateInit;
        if (
          pcRef.current &&
          ev.callId === activeCallIdRef.current &&
          pcRef.current.remoteDescription &&
          pcRef.current.remoteDescription.type
        ) {
          try {
            await pcRef.current.addIceCandidate(new RTCIceCandidate(cand));
          } catch {
            // Ignore stale ICE
          }
        } else {
          const list = pendingIceRef.current[ev.callId] || [];
          if (list.length < 40) {
            pendingIceRef.current[ev.callId] = [...list, cand];
          }
        }
        return;
      }

      if ((ev.type === 'hangup' || ev.type === 'reject') && ev.callId === activeCallIdRef.current) {
        cleanupCall();
      }
    },
    [shopId, deviceId, shopName, cleanupCall, flushPendingIce]
  );

  useEffect(() => {
    if (liveCallSignal) {
      void handleIncomingSignal(liveCallSignal);
    }
  }, [liveCallSignal, handleIncomingSignal]);

  useEffect(() => {
    if (!chatEnabled) return;
    const pollCalls = async () => {
      try {
        const res = await fetch(
          apiUrl(
            `/api/chat/call/poll?deviceId=${encodeURIComponent(deviceId)}&since=${encodeURIComponent(
              callSinceRef.current
            )}`
          ),
          { headers: { 'x-client-device-id': deviceId } }
        );
        if (!res.ok) return;
        const data = (await res.json()) as {
          voiceCallEnabled?: boolean;
          signals?: CallSignalEvent[];
          serverTime?: string;
        };
        if (typeof data.voiceCallEnabled === 'boolean') {
          setRemoteCallEnabled(data.voiceCallEnabled && voiceCallEnabled);
        }
        if (data.serverTime) callSinceRef.current = data.serverTime;
        for (const sig of data.signals || []) {
          await handleIncomingSignal(sig);
        }
      } catch {
        // Silent retry
      }
    };
    void pollCalls();
    const interval = window.setInterval(pollCalls, callPhase !== 'idle' ? 1100 : 2500);
    return () => window.clearInterval(interval);
  }, [chatEnabled, deviceId, voiceCallEnabled, callPhase, handleIncomingSignal]);

  async function createPeerConnection(
    callId: string,
    toRole: CallSignalEvent['toRole']
  ): Promise<RTCPeerConnection> {
    ensureAudioUnlocked();
    const pc = new RTCPeerConnection({ iceServers: RTC_ICE_SERVERS });
    pcRef.current = pc;
    let stream: MediaStream | null = null;
    if (navigator.mediaDevices?.getUserMedia) {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch {
        setCallError(
          lang === 'hi'
            ? 'माइक नहीं मिला/बंद है — केवल दुकान की आवाज़ सुनाई देगी।'
            : 'Mic unavailable/blocked — receive-only audio mode.'
        );
      }
    } else {
      setCallError(
        lang === 'hi'
          ? 'माइक के लिए HTTPS ज़रूरी है — केवल सुनने के लिए कॉल जुड़ रही है।'
          : 'Mic requires HTTPS — connecting in listen-only mode.'
      );
    }
    if (stream) {
      localStreamRef.current = stream;
      stream.getTracks().forEach((tr) => pc.addTrack(tr, stream!));
    } else {
      try {
        pc.addTransceiver('audio', { direction: 'recvonly' });
      } catch {
        // Ignore transceiver fallback error
      }
    }
    pc.onicecandidate = (e) => {
      if (e.candidate) {
        void sendSignal('ice', callId, e.candidate.toJSON(), toRole).catch(() => {});
      }
    };
    pc.ontrack = (e) => {
      if (remoteAudioRef.current) {
        remoteAudioRef.current.srcObject = e.streams[0] || new MediaStream([e.track]);
        void remoteAudioRef.current.play().catch(() => {});
      }
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        setCallPhase('connected');
      } else if (pc.connectionState === 'failed') {
        setCallError(
          lang === 'hi'
            ? 'ऑडियो कनेक्शन जुड़ नहीं पाया — कृपया पुनः कॉल करें।'
            : 'Audio connection failed (network/firewall). Please try again.'
        );
      }
    };
    return pc;
  }

  async function startOutgoingCall() {
    ensureAudioUnlocked();
    if (!remoteCallEnabled) {
      setCallError(
        lang === 'hi'
          ? 'वॉइस कॉल अभी एडमिन द्वारा बंद है।'
          : 'Voice calling is currently turned off by Admin.'
      );
      return;
    }
    setCallError('');
    try {
      const callId = `call-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      activeCallIdRef.current = callId;
      activeToRoleRef.current = 'shop_owner';
      setCallPeerName(shopName);
      setCallPhase('calling');
      const pc = await createPeerConnection(callId, 'shop_owner');
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await sendSignal('offer', callId, offer, 'shop_owner');
    } catch (err) {
      cleanupCall();
      setCallError(err instanceof Error ? err.message : 'Unable to start voice call.');
    }
  }

  async function acceptIncomingCall() {
    ensureAudioUnlocked();
    const offerEv = incomingOfferRef.current;
    if (!offerEv) return;
    setCallError('');
    try {
      const toRole = offerEv.fromRole || 'shop_owner';
      activeToRoleRef.current = toRole;
      const pc = await createPeerConnection(offerEv.callId, toRole);
      await pc.setRemoteDescription(new RTCSessionDescription(offerEv.payload as RTCSessionDescriptionInit));
      await flushPendingIce(offerEv.callId, pc);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await sendSignal('answer', offerEv.callId, answer, toRole);
      setCallPhase('connected');
    } catch (err) {
      cleanupCall();
      setCallError(err instanceof Error ? err.message : 'Could not accept voice call.');
    }
  }

  async function hangupOrRejectCall() {
    const cid = activeCallIdRef.current;
    const toRole = activeToRoleRef.current || 'shop_owner';
    const type: CallSignalEvent['type'] = callPhase === 'ringing' ? 'reject' : 'hangup';
    cleanupCall();
    if (cid) {
      await sendSignal(type, cid, null, toRole).catch(() => {});
    }
  }

  function toggleMute() {
    if (!localStreamRef.current) return;
    const nextMuted = !micMuted;
    localStreamRef.current.getAudioTracks().forEach((tr) => {
      tr.enabled = !nextMuted;
    });
    setMicMuted(nextMuted);
  }

  async function handleSendMessage(e: React.FormEvent) {
    e.preventDefault();
    if ((!textInput.trim() && !pendingFile) || sending) return;
    setErrorMsg('');
    setSending(true);
    try {
      const form = new FormData();
      form.append('shopId', shopId);
      form.append('deviceId', deviceId);
      form.append('senderName', customerName?.trim() || 'Customer');
      if (customerPhone?.trim()) form.append('senderPhone', customerPhone.trim());
      form.append('text', textInput.trim());
      if (pendingFile) form.append('file', pendingFile);
      const msgHeaders: Record<string, string> = { 'x-client-device-id': deviceId };
      if (customerToken) msgHeaders['x-customer-token'] = customerToken;
      const res = await fetch(apiUrl('/api/chat/messages'), {
        method: 'POST',
        headers: msgHeaders,
        body: form,
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Could not send message.');
        return;
      }
      if (data.message) {
        setMessages((prev) =>
          prev.some((m) => m.id === data.message.id) ? prev : [...prev, data.message]
        );
        lastSeenMsgIdRef.current = data.message.id;
      }
      setTextInput('');
      setPendingFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch {
      setErrorMsg(lang === 'hi' ? 'मैसेज भेजने में समस्या आई।' : 'Unable to send message.');
    } finally {
      setSending(false);
    }
  }

  if (!chatEnabled) return null;

  return (
    <>
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      {/* Floating Toggle Button */}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="fixed bottom-4 right-4 z-40 inline-flex items-center gap-2 rounded-full bg-indigo-600 px-4 py-3 text-sm font-semibold text-white shadow-xl hover:bg-indigo-700 transition no-print"
      >
        <MessageSquare className="w-4 h-4" />
        <span>{lang === 'hi' ? 'शॉप चैट / कॉल' : 'Chat & Call Shop'}</span>
        {unreadCount > 0 && (
          <span className="inline-flex items-center justify-center rounded-full bg-rose-500 px-2 py-0.5 text-xs font-bold text-white">
            {unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="fixed bottom-20 right-4 z-50 w-[92vw] max-w-sm rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden flex flex-col max-h-[78vh] no-print">
          {/* Header */}
          <div className="bg-slate-900 text-white px-4 py-3 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-sm font-semibold truncate">{shopName}</p>
              <p className="text-[11px] text-slate-300 truncate">
                {customerName || customerPhone
                  ? `${isRegisteredCustomer ? '★ ' : ''}${customerName || 'Customer'}${
                      customerPhone ? ` · ${customerPhone}` : ''
                    }`
                  : lang === 'hi'
                  ? `डिवाइस ID: ${deviceId.slice(-6)}`
                  : `Device: ${deviceId.slice(-6)}`}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <select
                value={tone}
                onChange={(e) => {
                  const nextTone = e.target.value as MessageToneId;
                  setTone(nextTone);
                  saveMessageTone(nextTone);
                  playMessageTone(nextTone);
                }}
                title={lang === 'hi' ? 'मैसेज टोन चुनें' : 'Select Message Tone'}
                className="rounded-lg bg-slate-800 border border-slate-700 text-[11px] text-slate-100 px-2 py-1"
              >
                {MESSAGE_TONE_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {lang === 'hi' ? opt.labelHi : opt.labelEn}
                  </option>
                ))}
              </select>
              {remoteCallEnabled && (
                <button
                  type="button"
                  onClick={() => (callPhase === 'idle' ? void startOutgoingCall() : void hangupOrRejectCall())}
                  className={`p-2 rounded-lg transition ${
                    callPhase === 'idle'
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                      : 'bg-rose-600 hover:bg-rose-700 text-white'
                  }`}
                  title={lang === 'hi' ? 'शॉप को कॉल करें' : 'Voice Call Shop'}
                >
                  {callPhase === 'idle' ? <Phone className="w-4 h-4" /> : <PhoneOff className="w-4 h-4" />}
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Active / Incoming Call Banner */}
          {callPhase !== 'idle' && (
            <div
              className={`px-4 py-2.5 text-xs flex items-center justify-between gap-2 border-b ${
                callPhase === 'ringing'
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : callPhase === 'connected'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-indigo-50 border-indigo-200 text-indigo-900'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <PhoneIncoming className="w-4 h-4 shrink-0 animate-pulse" />
                <div className="min-w-0">
                  <p className="font-semibold truncate">{callPeerName}</p>
                  <p className="text-[11px]">
                    {callPhase === 'ringing'
                      ? lang === 'hi'
                        ? 'इनकमिंग वॉइस कॉल...'
                        : 'Incoming voice call...'
                      : callPhase === 'calling'
                      ? lang === 'hi'
                        ? 'कॉल जा रही है...'
                        : 'Calling shop...'
                      : lang === 'hi'
                      ? 'वॉइस कॉल कनेक्टेड'
                      : 'Voice call connected'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {callPhase === 'ringing' && (
                  <button
                    type="button"
                    onClick={() => void acceptIncomingCall()}
                    className="rounded-lg bg-emerald-600 text-white px-2.5 py-1 font-semibold hover:bg-emerald-700"
                  >
                    {lang === 'hi' ? 'उठाएँ' : 'Answer'}
                  </button>
                )}
                {callPhase === 'connected' && (
                  <button
                    type="button"
                    onClick={toggleMute}
                    className="rounded-lg bg-white border border-slate-300 px-2 py-1 text-slate-700"
                  >
                    {micMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void hangupOrRejectCall()}
                  className="rounded-lg bg-rose-600 text-white px-2.5 py-1 font-semibold hover:bg-rose-700"
                >
                  {lang === 'hi' ? 'काटें' : 'End'}
                </button>
              </div>
            </div>
          )}

          {callError && (
            <div className="px-3 py-1.5 bg-rose-50 text-rose-700 text-xs border-b border-rose-200">
              {callError}
            </div>
          )}

          {/* Messages Feed */}
          <div className="flex-1 overflow-y-auto p-3 space-y-2.5 bg-slate-50 min-h-[230px]">
            {messages.length === 0 ? (
              <div className="text-center text-xs text-slate-500 py-10">
                {lang === 'hi'
                  ? 'प्रिंट ऑर्डर, सुधार या किसी भी सहायता के लिए दुकानदार को मैसेज या फाइल भेजें।'
                  : 'Send a message or file directly to the print shop from this device.'}
              </div>
            ) : (
              messages.map((m) => {
                const isMine = m.senderRole === 'customer';
                return (
                  <div key={m.id} className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}>
                    <div
                      className={`max-w-[82%] rounded-2xl px-3 py-2 text-xs shadow-sm ${
                        isMine
                          ? 'bg-indigo-600 text-white rounded-br-sm'
                          : 'bg-white border border-slate-200 text-slate-800 rounded-bl-sm'
                      }`}
                    >
                      <p className={`text-[10px] font-semibold mb-0.5 ${isMine ? 'text-indigo-100' : 'text-slate-500'}`}>
                        {m.senderName} · {formatShortTime(m.createdAt)}
                      </p>
                      {m.text && <p className="whitespace-pre-wrap break-words leading-relaxed">{m.text}</p>}
                      {m.attachment && (
                        <a
                          href={apiUrl(
                            `/api/chat/attachments/${encodeURIComponent(m.attachment.id)}?deviceId=${encodeURIComponent(
                              deviceId
                            )}`
                          )}
                          download={m.attachment.originalFilename}
                          className={`mt-1.5 inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-medium ${
                            isMine
                              ? 'bg-indigo-700 text-white hover:bg-indigo-800'
                              : 'bg-slate-100 text-slate-800 hover:bg-slate-200'
                          }`}
                        >
                          <Download className="w-3 h-3 shrink-0" />
                          <span className="truncate max-w-[160px]">{m.attachment.originalFilename}</span>
                        </a>
                      )}
                    </div>
                  </div>
                );
              })
            )}
            <div ref={messagesEndRef} />
          </div>

          {errorMsg && (
            <div className="px-3 py-1.5 bg-rose-50 text-rose-700 text-xs border-t border-rose-200">
              {errorMsg}
            </div>
          )}

          {pendingFile && (
            <div className="px-3 py-1.5 bg-indigo-50 border-t border-indigo-200 flex items-center justify-between text-xs text-indigo-800">
              <span className="truncate">📎 {pendingFile.name}</span>
              <button
                type="button"
                onClick={() => {
                  setPendingFile(null);
                  if (fileInputRef.current) fileInputRef.current.value = '';
                }}
                className="text-indigo-700 hover:text-indigo-900 ml-2"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Composer */}
          <form onSubmit={handleSendMessage} className="p-2.5 bg-white border-t border-slate-200 flex items-center gap-1.5">
            <input
              ref={fileInputRef}
              type="file"
              onChange={(e) => setPendingFile(e.target.files?.[0] || null)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="p-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 shrink-0"
              title={lang === 'hi' ? 'फाइल अटैच करें' : 'Attach File'}
            >
              <Paperclip className="w-4 h-4" />
            </button>
            <input
              type="text"
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
              placeholder={lang === 'hi' ? 'यहाँ लिखें...' : 'Type message...'}
              className="flex-1 min-w-0 rounded-lg border border-slate-200 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <button
              type="submit"
              disabled={sending || (!textInput.trim() && !pendingFile)}
              className="p-2 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 shrink-0"
            >
              {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            </button>
          </form>
        </div>
      )}
    </>
  );
};

// ---------------------------------------------------------------------------
// Admin / Shop Owner Messages & Calling Workspace
// ---------------------------------------------------------------------------
interface AdminMessagesWorkspaceProps {
  lang: Language;
  role: 'super_admin' | 'shop_owner';
  authToken: string;
  shopId: string;
  voiceCallEnabledGlobal: boolean;
  shopVoiceCallAllowed?: boolean;
  onToggleGlobalVoiceCall?: (enabled: boolean) => Promise<void> | void;
  initialTarget?: { channel: ChatChannelType; shopId: string; deviceId?: string } | null;
  liveChatMessage?: ChatMessageItem | null;
  liveCallSignal?: CallSignalEvent | null;
  externalSignalManaged?: boolean;
  incomingCallSignals?: CallSignalEvent[];
  bufferedIceByCallId?: Record<string, RTCIceCandidateInit[]>;
  onIncomingCallResolved?: (callId: string) => void;
  autoAcceptOfferSignal?: CallSignalEvent | null;
  onAutoAcceptConsumed?: () => void;
}

export const AdminMessagesWorkspace: React.FC<AdminMessagesWorkspaceProps> = ({
  lang,
  role,
  authToken,
  shopId,
  voiceCallEnabledGlobal,
  shopVoiceCallAllowed = true,
  onToggleGlobalVoiceCall,
  initialTarget,
  liveChatMessage,
  liveCallSignal,
  externalSignalManaged = false,
  incomingCallSignals,
  bufferedIceByCallId,
  onIncomingCallResolved,
  autoAcceptOfferSignal,
  onAutoAcceptConsumed,
}) => {
  const [adminShopThreads, setAdminShopThreads] = useState<ChatThreadSummary[]>([]);
  const [customerThreads, setCustomerThreads] = useState<ChatThreadSummary[]>([]);
  const [selectedThread, setSelectedThread] = useState<ChatThreadSummary | null>(null);
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [textInput, setTextInput] = useState('');
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const [loadingThreads, setLoadingThreads] = useState(false);
  const [tone, setTone] = useState<MessageToneId>(() => getSavedMessageTone());
  const [errorMsg, setErrorMsg] = useState('');
  const [callEnabledState, setCallEnabledState] = useState(voiceCallEnabledGlobal);
  const [togglingCall, setTogglingCall] = useState(false);

  // Voice Call State
  const [callPhase, setCallPhase] = useState<VoiceCallPhase>('idle');
  const [callPeerName, setCallPeerName] = useState('');
  const [callPeerPhone, setCallPeerPhone] = useState('');
  const [callPeerRegistered, setCallPeerRegistered] = useState(false);
  const [callError, setCallError] = useState('');
  const [micMuted, setMicMuted] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const lastMsgIdRef = useRef<string>('');
  const seenSigIdsRef = useRef<Set<string>>(new Set());
  const callSinceRef = useRef<string>('');

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeCallIdRef = useRef<string>('');
  const activeCallPeerRef = useRef<{ channel: ChatChannelType; shopId: string; deviceId?: string; toRole: ChatMessageItem['senderRole'] } | null>(null);
  const incomingOfferRef = useRef<CallSignalEvent | null>(null);
  const pendingIceRef = useRef<Record<string, RTCIceCandidateInit[]>>({});
  const consumedAutoOfferIdRef = useRef<string>('');

  useEffect(() => {
    setCallEnabledState(voiceCallEnabledGlobal);
  }, [voiceCallEnabledGlobal]);

  const cleanupCall = useCallback(() => {
    if (pcRef.current) {
      try {
        pcRef.current.onicecandidate = null;
        pcRef.current.ontrack = null;
        pcRef.current.onconnectionstatechange = null;
        pcRef.current.close();
      } catch {
        // Ignore
      }
      pcRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = null;
    }
    activeCallIdRef.current = '';
    activeCallPeerRef.current = null;
    incomingOfferRef.current = null;
    pendingIceRef.current = {};
    setCallPhase('idle');
    setCallPeerPhone('');
    setCallPeerRegistered(false);
    setMicMuted(false);
  }, []);

  useEffect(() => {
    if (externalSignalManaged || callPhase !== 'ringing') return;
    return startLoopingCallRingtone();
  }, [externalSignalManaged, callPhase]);

  useEffect(() => {
    return () => {
      cleanupCall();
    };
  }, [cleanupCall]);

  const loadThreads = useCallback(async () => {
    if (!authToken) return;
    setLoadingThreads(true);
    try {
      const res = await fetch(apiUrl('/api/admin/chat/threads'), {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        voiceCallEnabled?: boolean;
        adminShopThreads?: ChatThreadSummary[];
        customerThreads?: ChatThreadSummary[];
      };
      if (typeof data.voiceCallEnabled === 'boolean') {
        setCallEnabledState(data.voiceCallEnabled);
      }
      const nextAdminShop = Array.isArray(data.adminShopThreads) ? data.adminShopThreads : [];
      const nextCust = Array.isArray(data.customerThreads) ? data.customerThreads : [];
      setAdminShopThreads(nextAdminShop);
      setCustomerThreads(nextCust);

      setSelectedThread((prev) => {
        if (initialTarget) {
          const all = [...nextAdminShop, ...nextCust];
          const match = all.find(
            (th) =>
              th.channel === initialTarget.channel &&
              th.shopId === initialTarget.shopId &&
              (initialTarget.channel !== 'shop_customer' || th.deviceId === initialTarget.deviceId)
          );
          if (match) return match;
          if (initialTarget.channel === 'shop_customer' && initialTarget.deviceId) {
            return {
              key: `shop_customer::${initialTarget.shopId}::${initialTarget.deviceId}`,
              channel: 'shop_customer',
              shopId: initialTarget.shopId,
              shopName: '',
              deviceId: initialTarget.deviceId,
              label: `Device ${initialTarget.deviceId.slice(-6)}`,
              lastMessage: '',
              lastAt: new Date().toISOString(),
              unreadCount: 0,
            };
          }
        }
        if (prev) {
          const still = [...nextAdminShop, ...nextCust].find((th) => th.key === prev.key);
          return still || prev;
        }
        return nextCust[0] || nextAdminShop[0] || null;
      });
    } catch {
      // Ignore transient
    } finally {
      setLoadingThreads(false);
    }
  }, [authToken, initialTarget]);

  const loadMessages = useCallback(
    async (thread: ChatThreadSummary | null) => {
      if (!authToken || !thread) {
        setMessages([]);
        return;
      }
      try {
        const qs = new URLSearchParams({
          channel: thread.channel,
          shopId: thread.shopId,
        });
        if (thread.channel === 'shop_customer' && thread.deviceId) {
          qs.set('deviceId', thread.deviceId);
        }
        const res = await fetch(apiUrl(`/api/admin/chat/messages?${qs.toString()}`), {
          headers: { Authorization: `Bearer ${authToken}` },
        });
        if (!res.ok) return;
        const data = (await res.json()) as { messages?: ChatMessageItem[] };
        const list = Array.isArray(data.messages) ? data.messages : [];
        if (list.length > 0) {
          const newest = list[list.length - 1];
          const mySenderRole = role === 'super_admin' ? 'super_admin' : 'shop_owner';
          if (
            lastMsgIdRef.current &&
            newest.id !== lastMsgIdRef.current &&
            newest.senderRole !== mySenderRole
          ) {
            playMessageTone(getSavedMessageTone());
          }
          lastMsgIdRef.current = newest.id;
        }
        setMessages(list);
      } catch {
        // Ignore transient
      }
    },
    [authToken, role]
  );

  useEffect(() => {
    void loadThreads();
    const timer = window.setInterval(() => void loadThreads(), 7000);
    return () => window.clearInterval(timer);
  }, [loadThreads]);

  useEffect(() => {
    lastMsgIdRef.current = '';
    void loadMessages(selectedThread);
    if (!selectedThread) return;
    const timer = window.setInterval(() => void loadMessages(selectedThread), 3500);
    return () => window.clearInterval(timer);
  }, [selectedThread, loadMessages]);

  useEffect(() => {
    setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 50);
  }, [messages.length, selectedThread?.key]);

  useEffect(() => {
    if (!liveChatMessage) return;
    const mySenderRole = role === 'super_admin' ? 'super_admin' : 'shop_owner';
    if (liveChatMessage.senderRole !== mySenderRole) {
      playMessageTone(getSavedMessageTone());
    }
    if (
      selectedThread &&
      liveChatMessage.channel === selectedThread.channel &&
      liveChatMessage.shopId === selectedThread.shopId &&
      (selectedThread.channel !== 'shop_customer' || liveChatMessage.deviceId === selectedThread.deviceId)
    ) {
      setMessages((prev) =>
        prev.some((m) => m.id === liveChatMessage.id) ? prev : [...prev, liveChatMessage]
      );
    }
    void loadThreads();
  }, [liveChatMessage, selectedThread, role, loadThreads]);

  const sendSignal = useCallback(
    async (
      type: CallSignalEvent['type'],
      callId: string,
      peer: { channel: ChatChannelType; shopId: string; deviceId?: string; toRole: ChatMessageItem['senderRole'] },
      payload: unknown = null
    ) => {
      const res = await fetch(apiUrl('/api/chat/call/signal'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          callId,
          channel: peer.channel,
          shopId: peer.shopId,
          deviceId: peer.deviceId,
          toRole: peer.toRole,
          type,
          payload,
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Signal failed');
      }
    },
    [authToken]
  );

  const flushPendingIce = useCallback(async (callId: string, pc: RTCPeerConnection) => {
    const queued = pendingIceRef.current[callId];
    if (!queued || queued.length === 0) return;
    delete pendingIceRef.current[callId];
    for (const cand of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(cand));
      } catch {
        // Ignore stale ICE
      }
    }
  }, []);

  const handleIncomingSignal = useCallback(
    async (ev: CallSignalEvent) => {
      if (!ev || seenSigIdsRef.current.has(ev.id)) return;
      seenSigIdsRef.current.add(ev.id);
      const mySenderRole = role === 'super_admin' ? 'super_admin' : 'shop_owner';
      if (ev.fromRole === mySenderRole) return;
      if (role === 'shop_owner' && ev.shopId !== shopId) return;

      if (ev.type === 'offer') {
        incomingOfferRef.current = ev;
        activeCallIdRef.current = ev.callId;
        activeCallPeerRef.current = {
          channel: ev.channel,
          shopId: ev.shopId,
          deviceId: ev.deviceId,
          toRole: ev.fromRole,
        };
        setCallPeerName(ev.fromName || (ev.channel === 'admin_shop' ? 'Shop / Admin' : 'Customer Device'));
        setCallPeerPhone(ev.fromPhone || '');
        setCallPeerRegistered(Boolean(ev.isRegisteredCustomer));
        setCallError('');
        setCallPhase('ringing');
        return;
      }

      if (ev.type === 'answer' && pcRef.current && ev.callId === activeCallIdRef.current) {
        try {
          await pcRef.current.setRemoteDescription(
            new RTCSessionDescription(ev.payload as RTCSessionDescriptionInit)
          );
          await flushPendingIce(ev.callId, pcRef.current);
          setCallPhase('connected');
        } catch {
          setCallError('Audio handshake error.');
        }
        return;
      }

      if (ev.type === 'ice' && ev.payload) {
        const cand = ev.payload as RTCIceCandidateInit;
        if (
          pcRef.current &&
          ev.callId === activeCallIdRef.current &&
          pcRef.current.remoteDescription &&
          pcRef.current.remoteDescription.type
        ) {
          try {
            await pcRef.current.addIceCandidate(new RTCIceCandidate(cand));
          } catch {
            // Ignore stale ICE
          }
        } else {
          const list = pendingIceRef.current[ev.callId] || [];
          if (list.length < 40) {
            pendingIceRef.current[ev.callId] = [...list, cand];
          }
        }
        return;
      }

      if ((ev.type === 'hangup' || ev.type === 'reject') && ev.callId === activeCallIdRef.current) {
        cleanupCall();
      }
    },
    [role, shopId, cleanupCall, flushPendingIce]
  );

  useEffect(() => {
    if (!externalSignalManaged && liveCallSignal) {
      void handleIncomingSignal(liveCallSignal);
    }
  }, [externalSignalManaged, liveCallSignal, handleIncomingSignal]);

  useEffect(() => {
    if (!incomingCallSignals || incomingCallSignals.length === 0) return;
    for (const sig of incomingCallSignals) {
      void handleIncomingSignal(sig);
    }
  }, [incomingCallSignals, handleIncomingSignal]);

  useEffect(() => {
    if (externalSignalManaged) return;
    const poll = async () => {
      try {
        const res = await fetch(
          apiUrl(`/api/chat/call/poll?since=${encodeURIComponent(callSinceRef.current)}`),
          { headers: { Authorization: `Bearer ${authToken}` } }
        );
        if (!res.ok) return;
        const data = (await res.json()) as {
          voiceCallEnabled?: boolean;
          signals?: CallSignalEvent[];
          serverTime?: string;
        };
        if (typeof data.voiceCallEnabled === 'boolean') setCallEnabledState(data.voiceCallEnabled);
        if (data.serverTime) callSinceRef.current = data.serverTime;
        for (const sig of data.signals || []) {
          await handleIncomingSignal(sig);
        }
      } catch {
        // Ignore
      }
    };
    void poll();
    const timer = window.setInterval(poll, callPhase !== 'idle' ? 1100 : 2500);
    return () => window.clearInterval(timer);
  }, [externalSignalManaged, authToken, callPhase, handleIncomingSignal]);

  const createPeerConnection = useCallback(
    async (
      callId: string,
      peer: { channel: ChatChannelType; shopId: string; deviceId?: string; toRole: ChatMessageItem['senderRole'] }
    ): Promise<RTCPeerConnection> => {
      ensureAudioUnlocked();
      const pc = new RTCPeerConnection({ iceServers: RTC_ICE_SERVERS });
      pcRef.current = pc;
      let stream: MediaStream | null = null;
      if (navigator.mediaDevices?.getUserMedia) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } catch {
          setCallError(
            lang === 'hi'
              ? 'माइक्रोफोन नहीं मिला/बंद है — केवल ग्राहक की आवाज़ सुनाई देगी।'
              : 'Microphone unavailable/blocked — listening in receive-only mode.'
          );
        }
      } else {
        setCallError(
          lang === 'hi'
            ? 'माइक के लिए HTTPS ज़रूरी है — सुनने के मोड में कॉल जुड़ी।'
            : 'Mic requires HTTPS — connected in listen-only mode.'
        );
      }
      if (stream) {
        localStreamRef.current = stream;
        stream.getTracks().forEach((t) => pc.addTrack(t, stream!));
      } else {
        try {
          pc.addTransceiver('audio', { direction: 'recvonly' });
        } catch {
          // Ignore transceiver fallback error
        }
      }
      pc.onicecandidate = (e) => {
        if (e.candidate) {
          void sendSignal('ice', callId, peer, e.candidate.toJSON()).catch(() => {});
        }
      };
      pc.ontrack = (e) => {
        if (remoteAudioRef.current) {
          remoteAudioRef.current.srcObject = e.streams[0] || new MediaStream([e.track]);
          void remoteAudioRef.current.play().catch(() => {});
        }
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected') {
          setCallPhase('connected');
        } else if (pc.connectionState === 'failed') {
          setCallError(
            lang === 'hi'
              ? 'ऑडियो कनेक्शन जुड़ नहीं पाया — कृपया पुनः कॉल करें।'
              : 'Audio connection failed (network/firewall). Please retry.'
          );
        }
      };
      return pc;
    },
    [lang, sendSignal]
  );

  async function startCallToSelectedThread() {
    if (!selectedThread) return;
    ensureAudioUnlocked();
    const effectiveAllowed = callEnabledState && (role === 'super_admin' || shopVoiceCallAllowed);
    if (!effectiveAllowed) {
      setCallError(
        lang === 'hi'
          ? 'वॉइस कॉल अभी Main Admin द्वारा बंद है।'
          : 'Voice calling is currently deactivated by Main Admin.'
      );
      return;
    }
    setCallError('');
    try {
      const toRole: ChatMessageItem['senderRole'] =
        selectedThread.channel === 'admin_shop'
          ? role === 'super_admin'
            ? 'shop_owner'
            : 'super_admin'
          : 'customer';
      const peer = {
        channel: selectedThread.channel,
        shopId: selectedThread.shopId,
        deviceId: selectedThread.deviceId,
        toRole,
      };
      const callId = `call-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      activeCallIdRef.current = callId;
      activeCallPeerRef.current = peer;
      setCallPeerName(selectedThread.label);
      setCallPeerPhone('');
      setCallPeerRegistered(false);
      setCallPhase('calling');
      const pc = await createPeerConnection(callId, peer);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await sendSignal('offer', callId, peer, offer);
    } catch (err) {
      cleanupCall();
      setCallError(err instanceof Error ? err.message : 'Unable to start call.');
    }
  }

  const acceptIncomingOffer = useCallback(
    async (
      offerEv: CallSignalEvent,
      peer: { channel: ChatChannelType; shopId: string; deviceId?: string; toRole: ChatMessageItem['senderRole'] }
    ) => {
      ensureAudioUnlocked();
      setCallError('');
      try {
        incomingOfferRef.current = offerEv;
        activeCallIdRef.current = offerEv.callId;
        activeCallPeerRef.current = peer;
        setCallPeerName(offerEv.fromName || (offerEv.channel === 'admin_shop' ? 'Shop / Admin' : 'Customer Device'));
        setCallPeerPhone(offerEv.fromPhone || '');
        setCallPeerRegistered(Boolean(offerEv.isRegisteredCustomer));
        const preBuffered = bufferedIceByCallId?.[offerEv.callId];
        if (preBuffered && preBuffered.length > 0) {
          const existing = pendingIceRef.current[offerEv.callId] || [];
          pendingIceRef.current[offerEv.callId] = [...existing, ...preBuffered].slice(-40);
        }
        onIncomingCallResolved?.(offerEv.callId);
        const pc = await createPeerConnection(offerEv.callId, peer);
        await pc.setRemoteDescription(new RTCSessionDescription(offerEv.payload as RTCSessionDescriptionInit));
        await flushPendingIce(offerEv.callId, pc);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        await sendSignal('answer', offerEv.callId, peer, answer);
        setCallPhase('connected');
      } catch (err) {
        cleanupCall();
        setCallError(err instanceof Error ? err.message : 'Could not accept call.');
      }
    },
    [bufferedIceByCallId, onIncomingCallResolved, createPeerConnection, flushPendingIce, sendSignal, cleanupCall]
  );

  async function acceptIncomingCall() {
    const offerEv = incomingOfferRef.current;
    const peer = activeCallPeerRef.current;
    if (!offerEv || !peer) return;
    await acceptIncomingOffer(offerEv, peer);
  }

  useEffect(() => {
    if (!autoAcceptOfferSignal || consumedAutoOfferIdRef.current === autoAcceptOfferSignal.id) return;
    consumedAutoOfferIdRef.current = autoAcceptOfferSignal.id;
    seenSigIdsRef.current.add(autoAcceptOfferSignal.id);
    const peer = {
      channel: autoAcceptOfferSignal.channel,
      shopId: autoAcceptOfferSignal.shopId,
      deviceId: autoAcceptOfferSignal.deviceId,
      toRole: autoAcceptOfferSignal.fromRole,
    };
    void acceptIncomingOffer(autoAcceptOfferSignal, peer).finally(() => {
      onAutoAcceptConsumed?.();
    });
  }, [autoAcceptOfferSignal, acceptIncomingOffer, onAutoAcceptConsumed]);

  async function hangupOrRejectCall() {
    const cid = activeCallIdRef.current;
    const peer = activeCallPeerRef.current;
    const type: CallSignalEvent['type'] = callPhase === 'ringing' ? 'reject' : 'hangup';
    if (cid) onIncomingCallResolved?.(cid);
    cleanupCall();
    if (cid && peer) {
      await sendSignal(type, cid, peer, null).catch(() => {});
    }
  }

  function toggleMute() {
    if (!localStreamRef.current) return;
    const nextMuted = !micMuted;
    localStreamRef.current.getAudioTracks().forEach((tr) => {
      tr.enabled = !nextMuted;
    });
    setMicMuted(nextMuted);
  }

  async function handleToggleGlobalCallSwitch() {
    if (role !== 'super_admin' || !onToggleGlobalVoiceCall) return;
    setTogglingCall(true);
    try {
      const next = !callEnabledState;
      await onToggleGlobalVoiceCall(next);
      setCallEnabledState(next);
    } finally {
      setTogglingCall(false);
    }
  }

  async function handleSendMessage(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedThread || (!textInput.trim() && !pendingFile) || sending) return;
    setErrorMsg('');
    setSending(true);
    try {
      const form = new FormData();
      form.append('channel', selectedThread.channel);
      form.append('shopId', selectedThread.shopId);
      if (selectedThread.deviceId) form.append('deviceId', selectedThread.deviceId);
      form.append('text', textInput.trim());
      if (pendingFile) form.append('file', pendingFile);
      const res = await fetch(apiUrl('/api/admin/chat/messages'), {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
        body: form,
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Could not send message.');
        return;
      }
      if (data.message) {
        setMessages((prev) =>
          prev.some((m) => m.id === data.message.id) ? prev : [...prev, data.message]
        );
        lastMsgIdRef.current = data.message.id;
      }
      setTextInput('');
      setPendingFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      void loadThreads();
    } catch {
      setErrorMsg(lang === 'hi' ? 'मैसेज भेजने में त्रुटि।' : 'Failed to send message.');
    } finally {
      setSending(false);
    }
  }

  const effectiveCanCall = callEnabledState && (role === 'super_admin' || shopVoiceCallAllowed);

  return (
    <div className="space-y-4">
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      {/* Top Controls Bar */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-indigo-600" />
            {lang === 'hi'
              ? 'लाइव चैट, फाइल शेयरिंग और वॉइस कॉल सेंटर'
              : 'Live Messaging, File Sharing & Voice Call Center'}
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            {role === 'super_admin'
              ? lang === 'hi'
                ? 'सभी शॉप ओनर्स और कस्टमर डिवाइस से सीधा संवाद व फाइल शेयर करें।'
                : 'Message or share files directly with any Shop Owner or Customer Device.'
              : lang === 'hi'
              ? 'Main Admin और कस्टमर डिवाइस से चैट व वॉइस कॉल करें।'
              : 'Chat, send files, or call Main Admin and your customer devices.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs">
            <Volume2 className="w-3.5 h-3.5 text-indigo-600" />
            <span className="text-slate-600 font-medium">{lang === 'hi' ? 'टोन:' : 'Tone:'}</span>
            <select
              value={tone}
              onChange={(e) => {
                const nt = e.target.value as MessageToneId;
                setTone(nt);
                saveMessageTone(nt);
                playMessageTone(nt);
              }}
              className="bg-transparent font-semibold text-slate-800 focus:outline-none"
            >
              {MESSAGE_TONE_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {lang === 'hi' ? opt.labelHi : opt.labelEn}
                </option>
              ))}
            </select>
          </div>

          {role === 'super_admin' && onToggleGlobalVoiceCall ? (
            <button
              type="button"
              disabled={togglingCall}
              onClick={() => void handleToggleGlobalCallSwitch()}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition border ${
                callEnabledState
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
                  : 'bg-rose-50 border-rose-200 text-rose-800 hover:bg-rose-100'
              }`}
            >
              {togglingCall ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : callEnabledState ? (
                <PhoneCall className="w-3.5 h-3.5" />
              ) : (
                <PhoneOff className="w-3.5 h-3.5" />
              )}
              <span>
                {callEnabledState
                  ? lang === 'hi'
                    ? 'वॉइस कॉल: ACTIVE (बंद करें)'
                    : 'Voice Calling: ACTIVE'
                  : lang === 'hi'
                  ? 'वॉइस कॉल: DEACTIVATED (चालू करें)'
                  : 'Voice Calling: DEACTIVATED'}
              </span>
            </button>
          ) : (
            <span
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium border ${
                effectiveCanCall
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  : 'bg-slate-100 border-slate-200 text-slate-600'
              }`}
            >
              {effectiveCanCall ? <Phone className="w-3.5 h-3.5" /> : <PhoneOff className="w-3.5 h-3.5" />}
              {effectiveCanCall
                ? lang === 'hi'
                  ? 'वॉइस कॉल चालू'
                  : 'Voice Call Ready'
                : lang === 'hi'
                ? 'एडमिन द्वारा कॉल बंद'
                : 'Calling Disabled by Admin'}
            </span>
          )}
        </div>
      </div>

      {/* Incoming / Active Call Banner */}
      {callPhase !== 'idle' && (
        <div
          className={`rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-3 shadow-sm ${
            callPhase === 'ringing'
              ? 'bg-amber-50 border-amber-300 text-amber-950'
              : callPhase === 'connected'
              ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
              : 'bg-indigo-50 border-indigo-200 text-indigo-950'
          }`}
        >
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-full bg-white shadow-sm">
              <PhoneIncoming className="w-5 h-5 text-indigo-600 animate-pulse" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-bold">{callPeerName}</p>
                {callPeerRegistered && (
                  <span className="rounded-md bg-emerald-600/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
                    {lang === 'hi' ? '★ रजिस्टर्ड ग्राहक' : '★ Registered'}
                  </span>
                )}
              </div>
              {callPeerPhone && (
                <p className="text-xs font-mono font-semibold text-indigo-800">📞 {callPeerPhone}</p>
              )}
              <p className="text-xs opacity-80">
                {callPhase === 'ringing'
                  ? lang === 'hi'
                    ? 'इनकमिंग वॉइस कॉल आ रही है...'
                    : 'Incoming voice call...'
                  : callPhase === 'calling'
                  ? lang === 'hi'
                    ? 'कनेक्ट किया जा रहा है...'
                    : 'Ringing recipient...'
                  : lang === 'hi'
                  ? 'वॉइस कॉल चालू है'
                  : 'Voice call in progress'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {callPhase === 'ringing' && (
              <button
                type="button"
                onClick={() => void acceptIncomingCall()}
                className="rounded-xl bg-emerald-600 text-white px-4 py-2 text-xs font-semibold hover:bg-emerald-700"
              >
                {lang === 'hi' ? 'कॉल उठाएँ' : 'Answer Call'}
              </button>
            )}
            {callPhase === 'connected' && (
              <button
                type="button"
                onClick={toggleMute}
                className="rounded-xl bg-white border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1"
              >
                {micMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                {micMuted ? 'Unmute' : 'Mute'}
              </button>
            )}
            <button
              type="button"
              onClick={() => void hangupOrRejectCall()}
              className="rounded-xl bg-rose-600 text-white px-4 py-2 text-xs font-semibold hover:bg-rose-700"
            >
              {lang === 'hi' ? 'कॉल काटें' : 'Hang Up'}
            </button>
          </div>
        </div>
      )}

      {callError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700">
          {callError}
        </div>
      )}

      {/* Split Workspace: Threads List + Conversation */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-4 rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-sm">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
              {lang === 'hi' ? 'चैट लिस्ट' : 'Conversations'}
            </span>
            {loadingThreads && <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400" />}
          </div>
          <div className="max-h-[500px] overflow-y-auto divide-y divide-slate-100">
            <div className="px-3 py-1.5 bg-slate-50 text-[11px] font-semibold text-slate-500 flex items-center gap-1.5">
              <Shield className="w-3.5 h-3.5 text-indigo-600" />
              {lang === 'hi' ? 'एडमिन <-> शॉप चैट' : 'Main Admin <-> Shop Owner'}
            </div>
            {adminShopThreads.map((th) => {
              const active = selectedThread?.key === th.key;
              return (
                <button
                  key={th.key}
                  type="button"
                  onClick={() => setSelectedThread(th)}
                  className={`w-full text-left px-3.5 py-2.5 transition flex items-start justify-between gap-2 ${
                    active ? 'bg-indigo-50 border-l-4 border-l-indigo-600' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 truncate">{th.label}</p>
                    <p className="text-[11px] text-slate-500 truncate mt-0.5">
                      {th.lastMessage || (lang === 'hi' ? 'बातचीत शुरू करें' : 'Start conversation')}
                    </p>
                  </div>
                  {th.unreadCount > 0 && (
                    <span className="rounded-full bg-rose-600 text-white text-[10px] font-bold px-1.5 py-0.5 shrink-0">
                      {th.unreadCount}
                    </span>
                  )}
                </button>
              );
            })}

            <div className="px-3 py-1.5 bg-slate-50 text-[11px] font-semibold text-slate-500 flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-emerald-600" />
              {lang === 'hi' ? 'कस्टमर प्रिंट डिवाइस' : 'Customer Print Devices'}
            </div>
            {customerThreads.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-slate-400">
                {lang === 'hi' ? 'अभी कोई कस्टमर डिवाइस थ्रेड नहीं।' : 'No customer device threads yet.'}
              </div>
            ) : (
              customerThreads.map((th) => {
                const active = selectedThread?.key === th.key;
                return (
                  <button
                    key={th.key}
                    type="button"
                    onClick={() => setSelectedThread(th)}
                    className={`w-full text-left px-3.5 py-2.5 transition flex items-start justify-between gap-2 ${
                      active ? 'bg-indigo-50 border-l-4 border-l-indigo-600' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 truncate">{th.label}</p>
                      <p className="text-[11px] text-slate-500 truncate mt-0.5">{th.lastMessage}</p>
                    </div>
                    {th.unreadCount > 0 && (
                      <span className="rounded-full bg-rose-600 text-white text-[10px] font-bold px-1.5 py-0.5 shrink-0">
                        {th.unreadCount}
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Active Conversation Pane */}
        <div className="lg:col-span-8 rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-sm flex flex-col min-h-[480px] max-h-[580px]">
          {selectedThread ? (
            <>
              <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-900 truncate">{selectedThread.label}</p>
                  <p className="text-[11px] text-slate-500 truncate">
                    {selectedThread.channel === 'admin_shop'
                      ? selectedThread.shopName
                      : `${selectedThread.shopName || ''} · Device ${selectedThread.deviceId || ''}`}
                  </p>
                </div>
                {effectiveCanCall && (
                  <button
                    type="button"
                    onClick={() =>
                      callPhase === 'idle' ? void startCallToSelectedThread() : void hangupOrRejectCall()
                    }
                    className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold text-white transition ${
                      callPhase === 'idle'
                        ? 'bg-emerald-600 hover:bg-emerald-700'
                        : 'bg-rose-600 hover:bg-rose-700'
                    }`}
                  >
                    {callPhase === 'idle' ? <Phone className="w-3.5 h-3.5" /> : <PhoneOff className="w-3.5 h-3.5" />}
                    <span>
                      {callPhase === 'idle'
                        ? lang === 'hi'
                          ? 'वॉइस कॉल करें'
                          : 'Voice Call'
                        : lang === 'hi'
                        ? 'कॉल काटें'
                        : 'End Call'}
                    </span>
                  </button>
                )}
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50/70">
                {messages.length === 0 ? (
                  <div className="text-center text-xs text-slate-400 py-14">
                    {lang === 'hi'
                      ? 'कोई मैसेज नहीं — नीचे मैसेज या कोई फाइल भेजें।'
                      : 'No messages yet — send a note or attach a file below.'}
                  </div>
                ) : (
                  messages.map((m) => {
                    const myRole = role === 'super_admin' ? 'super_admin' : 'shop_owner';
                    const isMine = m.senderRole === myRole;
                    return (
                      <div key={m.id} className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}>
                        <div
                          className={`max-w-[78%] rounded-2xl px-3.5 py-2.5 text-xs shadow-sm ${
                            isMine
                              ? 'bg-indigo-600 text-white rounded-br-sm'
                              : 'bg-white border border-slate-200 text-slate-800 rounded-bl-sm'
                          }`}
                        >
                          <p
                            className={`text-[10px] font-semibold mb-1 ${
                              isMine ? 'text-indigo-100' : 'text-slate-500'
                            }`}
                          >
                            {m.senderName} · {formatShortTime(m.createdAt)}
                          </p>
                          {m.text && <p className="whitespace-pre-wrap break-words leading-relaxed">{m.text}</p>}
                          {m.attachment && (
                            <a
                              href={apiUrl(
                                `/api/chat/attachments/${encodeURIComponent(
                                  m.attachment.id
                                )}?token=${encodeURIComponent(authToken)}`
                              )}
                              download={m.attachment.originalFilename}
                              className={`mt-2 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-medium ${
                                isMine
                                  ? 'bg-indigo-700 text-white hover:bg-indigo-800'
                                  : 'bg-slate-100 text-slate-800 hover:bg-slate-200'
                              }`}
                            >
                              <FileText className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate max-w-[200px]">{m.attachment.originalFilename}</span>
                              <span className="opacity-75">{formatFileSize(m.attachment.sizeBytes)}</span>
                            </a>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              {errorMsg && (
                <div className="px-4 py-2 bg-rose-50 border-t border-rose-200 text-xs text-rose-700">
                  {errorMsg}
                </div>
              )}

              {pendingFile && (
                <div className="px-4 py-2 bg-indigo-50 border-t border-indigo-200 flex items-center justify-between text-xs text-indigo-800">
                  <span className="truncate">📎 {pendingFile.name}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setPendingFile(null);
                      if (fileInputRef.current) fileInputRef.current.value = '';
                    }}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              <form onSubmit={handleSendMessage} className="p-3 bg-white border-t border-slate-200 flex items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  onChange={(e) => setPendingFile(e.target.files?.[0] || null)}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  <Paperclip className="w-4 h-4" />
                  <span className="hidden sm:inline">{lang === 'hi' ? 'फाइल' : 'File'}</span>
                </button>
                <input
                  type="text"
                  value={textInput}
                  onChange={(e) => setTextInput(e.target.value)}
                  placeholder={lang === 'hi' ? 'यहाँ मैसेज लिखें...' : 'Write a message...'}
                  className="flex-1 rounded-xl border border-slate-200 px-3.5 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <button
                  type="submit"
                  disabled={sending || (!textInput.trim() && !pendingFile)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  <span>{lang === 'hi' ? 'भेजें' : 'Send'}</span>
                </button>
              </form>
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-slate-400">
              <Bell className="w-8 h-8 mb-2 opacity-60" />
              <p className="text-sm font-medium text-slate-600">
                {lang === 'hi' ? 'बातचीत शुरू करने के लिए बाईं ओर से चैट चुनें' : 'Select a conversation on the left'}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
