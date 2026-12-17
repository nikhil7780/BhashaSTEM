'use client';

/**
 * Free text-to-speech using the browser's built-in voices (Web Speech API).
 * No API key, no quota, no cost. Voice quality depends on the device:
 * Chrome (desktop) and Android ship Google voices for Hindi, Tamil, Telugu,
 * Bengali, Kannada and more; other browsers may fall back to a generic voice.
 */

export type TtsMode = 'browser' | 'cloud';

/** "browser" (free, default) or "cloud" (Google Cloud Text-to-Speech, needs billing). */
export const TTS_MODE: TtsMode = process.env.NEXT_PUBLIC_TTS_MODE === 'cloud' ? 'cloud' : 'browser';

const LANG_CODES: Record<string, string> = {
  hindi: 'hi-IN',
  tamil: 'ta-IN',
  telugu: 'te-IN',
  bengali: 'bn-IN',
  bangla: 'bn-IN',
  kannada: 'kn-IN',
  malayalam: 'ml-IN',
  marathi: 'mr-IN',
  gujarati: 'gu-IN',
  english: 'en-IN',
};

export function langCodeFor(language?: string): string {
  if (!language) return 'en-IN';
  const key = language.toLowerCase().trim();
  if (LANG_CODES[key]) return LANG_CODES[key];
  if (/^[a-z]{2}(-[A-Z]{2})?$/.test(language)) return language;
  return 'en-IN';
}

export function isBrowserTtsSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
}

/** Voices load asynchronously in Chrome; resolves once they are available (or after 1.5s). */
export function loadVoices(): Promise<SpeechSynthesisVoice[]> {
  if (!isBrowserTtsSupported()) return Promise.resolve([]);
  const existing = window.speechSynthesis.getVoices();
  if (existing.length) return Promise.resolve(existing);
  return new Promise(resolve => {
    const done = () => resolve(window.speechSynthesis.getVoices());
    window.speechSynthesis.addEventListener('voiceschanged', done, { once: true });
    setTimeout(done, 1500);
  });
}

/** Best voice for a language: exact locale, then same language, preferring Google/natural voices. */
export function pickVoice(voices: SpeechSynthesisVoice[], lang: string): SpeechSynthesisVoice | undefined {
  const base = lang.split('-')[0].toLowerCase();
  const score = (v: SpeechSynthesisVoice) =>
    (v.lang.toLowerCase() === lang.toLowerCase() ? 4 : 0) +
    (v.lang.toLowerCase().startsWith(base) ? 2 : 0) +
    (/google|natural|neural/i.test(v.name) ? 1 : 0);
  const candidates = voices.filter(v => v.lang.toLowerCase().startsWith(base));
  return candidates.sort((a, b) => score(b) - score(a))[0];
}

// Languages sharing a script with a commonly installed voice (Marathi is written in Devanagari).
const SCRIPT_FALLBACK: Record<string, string> = { 'mr-IN': 'hi-IN' };

function voiceFor(voices: SpeechSynthesisVoice[], lang: string) {
  return pickVoice(voices, lang) || (SCRIPT_FALLBACK[lang] ? pickVoice(voices, SCRIPT_FALLBACK[lang]) : undefined);
}

export async function hasVoiceFor(language: string): Promise<boolean> {
  const voices = await loadVoices();
  return !!voiceFor(voices, langCodeFor(language));
}

/** Text as it should be spoken: drop bracketed English glosses like "(protons)" or "[force]". */
export function spokenText(text: string): string {
  return text.replace(/\s*[\[(][^\])]{1,60}[\])]/g, '').replace(/\s{2,}/g, ' ').trim();
}

// Rough natural speaking speed (characters per second at rate 1.0).
const CHARS_PER_SECOND = 14;

/**
 * Speaks one segment, sped up (max 1.6×) so it fits in `slotSeconds`,
 * cancelling whatever was speaking before.
 */
export async function speakSegment(text: string, language: string, slotSeconds?: number): Promise<void> {
  if (!isBrowserTtsSupported() || !text.trim()) return;
  const synth = window.speechSynthesis;
  synth.cancel();
  const lang = langCodeFor(language);
  const voice = voiceFor(await loadVoices(), lang);
  const spoken = spokenText(text);
  const u = new SpeechSynthesisUtterance(spoken);
  u.lang = voice?.lang || lang;
  if (voice) u.voice = voice;
  let rate = 1;
  if (slotSeconds && slotSeconds > 0) {
    const natural = spoken.length / CHARS_PER_SECOND;
    rate = Math.min(1.6, Math.max(0.9, natural / slotSeconds));
  }
  u.rate = rate;
  synth.speak(u);
}

export function stopSpeaking() {
  if (isBrowserTtsSupported()) window.speechSynthesis.cancel();
}
