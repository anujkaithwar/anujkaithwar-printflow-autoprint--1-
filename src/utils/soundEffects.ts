import type { MessageToneId } from '../types';

export const MESSAGE_TONE_OPTIONS: Array<{ id: MessageToneId; labelHi: string; labelEn: string }> = [
  { id: 'chime', labelHi: 'चाइम (Chime)', labelEn: 'Chime' },
  { id: 'bell', labelHi: 'बेल (Bell)', labelEn: 'Bell' },
  { id: 'soft', labelHi: 'सॉफ्ट पॉप (Soft)', labelEn: 'Soft Pop' },
  { id: 'mute', labelHi: 'म्यूट (Mute)', labelEn: 'Mute' },
];

const TONE_STORAGE_KEY = 'pf_message_tone_v1';

let sharedAudioCtx: AudioContext | null = null;
let ringAudioEl: HTMLAudioElement | null = null;
let ringAudioDataUrl: string | null = null;
let unlockAttached = false;

function buildRingtoneWavDataUrl(): string {
  if (ringAudioDataUrl) return ringAudioDataUrl;
  // Synthesize a clean 1.6s 8kHz mono PCM WAV telephone ring (two bursts + pause)
  const sampleRate = 8000;
  const durationSec = 1.6;
  const numSamples = Math.floor(sampleRate * durationSec);
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) {
      view.setUint8(offset + i, s.charCodeAt(i));
    }
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const inBurst1 = t >= 0.0 && t <= 0.35;
    const inBurst2 = t >= 0.48 && t <= 0.88;
    let sample = 0;
    if (inBurst1 || inBurst2) {
      const f1 = inBurst1 ? 660 : 880;
      const f2 = inBurst1 ? 880 : 1100;
      sample = (Math.sin(2 * Math.PI * f1 * t) + Math.sin(2 * Math.PI * f2 * t)) * 0.28;
    }
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(44 + i * 2, clamped * 32767, true);
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  ringAudioDataUrl = `data:audio/wav;base64,${btoa(binary)}`;
  return ringAudioDataUrl;
}

function getRingAudioElement(): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
  if (!ringAudioEl) {
    try {
      const audio = new Audio(buildRingtoneWavDataUrl());
      audio.loop = true;
      audio.volume = 0.85;
      ringAudioEl = audio;
    } catch {
      return null;
    }
  }
  return ringAudioEl;
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    try {
      sharedAudioCtx = new Ctx();
    } catch {
      return null;
    }
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

export function ensureAudioUnlocked(): void {
  const ctx = getAudioContext();
  if (ctx && ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
  // Pre-warm audio element under user gesture so background ringtone plays reliably
  const el = getRingAudioElement();
  if (el && el.paused && el.currentTime === 0) {
    try {
      el.muted = true;
      const p = el.play();
      if (p && typeof p.then === 'function') {
        void p
          .then(() => {
            el.pause();
            el.currentTime = 0;
            el.muted = false;
          })
          .catch(() => {
            el.muted = false;
          });
      } else {
        el.muted = false;
      }
    } catch {
      el.muted = false;
    }
  }
}

export function attachGlobalAudioUnlock(): void {
  if (typeof window === 'undefined' || unlockAttached) return;
  unlockAttached = true;
  const handler = () => {
    ensureAudioUnlocked();
  };
  window.addEventListener('pointerdown', handler, { passive: true });
  window.addEventListener('keydown', handler, { passive: true });
  window.addEventListener('touchstart', handler, { passive: true });
}

if (typeof window !== 'undefined') {
  attachGlobalAudioUnlock();
}

export function isAudioPlaybackReady(): boolean {
  return Boolean(sharedAudioCtx && sharedAudioCtx.state === 'running');
}

export function getSavedMessageTone(): MessageToneId {
  if (typeof window === 'undefined') return 'chime';
  try {
    const val = window.localStorage.getItem(TONE_STORAGE_KEY);
    if (val === 'chime' || val === 'bell' || val === 'soft' || val === 'mute') {
      return val;
    }
  } catch {
    // ignore
  }
  return 'chime';
}

export function saveMessageTone(tone: MessageToneId): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(TONE_STORAGE_KEY, tone);
  } catch {
    // ignore
  }
}

function playNotes(
  notes: Array<{ freq: number; start: number; duration: number; gain: number; type?: OscillatorType }>
): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  for (const n of notes) {
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = n.type || 'sine';
      osc.frequency.setValueAtTime(n.freq, now + n.start);
      gain.gain.setValueAtTime(0.0001, now + n.start);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.001, n.gain), now + n.start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + n.start + n.duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + n.start);
      osc.stop(now + n.start + n.duration + 0.02);
    } catch {
      // ignore audio context errors on background tabs
    }
  }
}

export function playMessageTone(tone?: MessageToneId): void {
  const selected = tone || getSavedMessageTone();
  if (selected === 'mute') return;
  if (selected === 'bell') {
    playNotes([
      { freq: 880, start: 0, duration: 0.2, gain: 0.14, type: 'triangle' },
      { freq: 1318.5, start: 0.09, duration: 0.28, gain: 0.12, type: 'sine' },
    ]);
    return;
  }
  if (selected === 'soft') {
    playNotes([
      { freq: 523.25, start: 0, duration: 0.11, gain: 0.1, type: 'sine' },
      { freq: 659.25, start: 0.07, duration: 0.15, gain: 0.09, type: 'sine' },
    ]);
    return;
  }
  // default: chime
  playNotes([
    { freq: 659.25, start: 0, duration: 0.13, gain: 0.12, type: 'sine' },
    { freq: 880, start: 0.08, duration: 0.16, gain: 0.12, type: 'sine' },
    { freq: 1046.5, start: 0.17, duration: 0.22, gain: 0.1, type: 'sine' },
  ]);
}

export function playBlankAlertTone(): void {
  const selected = getSavedMessageTone();
  if (selected === 'mute') return;
  playNotes([
    { freq: 740, start: 0, duration: 0.16, gain: 0.16, type: 'triangle' },
    { freq: 587.33, start: 0.18, duration: 0.16, gain: 0.16, type: 'triangle' },
    { freq: 740, start: 0.36, duration: 0.22, gain: 0.16, type: 'triangle' },
  ]);
}

export function playCallRingtonePulse(): void {
  const selected = getSavedMessageTone();
  if (selected === 'mute') return;
  playNotes([
    { freq: 659.25, start: 0, duration: 0.24, gain: 0.22, type: 'sine' },
    { freq: 880, start: 0.25, duration: 0.28, gain: 0.22, type: 'sine' },
    { freq: 659.25, start: 0.58, duration: 0.24, gain: 0.22, type: 'sine' },
    { freq: 880, start: 0.84, duration: 0.3, gain: 0.22, type: 'sine' },
  ]);
}

export function startLoopingCallRingtone(): () => void {
  const selected = getSavedMessageTone();
  if (selected === 'mute') {
    return () => {};
  }
  const el = getRingAudioElement();
  let wavPlaying = false;
  if (el) {
    try {
      el.muted = false;
      el.currentTime = 0;
      const p = el.play();
      if (p && typeof p.then === 'function') {
        void p
          .then(() => {
            wavPlaying = true;
          })
          .catch(() => {
            wavPlaying = false;
          });
      } else {
        wavPlaying = true;
      }
    } catch {
      wavPlaying = false;
    }
  }
  playCallRingtonePulse();
  const timer = window.setInterval(() => {
    if (!wavPlaying) {
      playCallRingtonePulse();
    }
  }, 1700);

  return () => {
    window.clearInterval(timer);
    if (el) {
      try {
        el.pause();
        el.currentTime = 0;
      } catch {
        // ignore
      }
    }
  };
}
