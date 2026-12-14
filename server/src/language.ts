// Brand / post language → narration voice + caption mode.
// Brand-level setting: brand.brain.language ("en" | "ur" | "ur-roman"); per-post override: spec.language.
//  - "ur":       Urdu-script voiceoverText, Urdu-script headlines + Lateef captions
//  - "ur-roman": Urdu-script voiceoverText for the voice, Roman Urdu (Latin) headlines; captions use
//                scene.captionText (Roman Urdu) when present
//  - "ar":       Arabic (Modern Standard Arabic): Arabic-script narration read as Arabic, Arabic headlines,
//                Naskh captions (renderer loads Noto Naskh Arabic for spec.language "ar")
//  - "en":       English
// Every narration is voiced by Google AI Studio (Gemini TTS); there is no other voice and no fallback (owner, 14 Dec 2026).
import type { Brand, ReelSpec } from "../../shared/types.ts";

export type BrandLanguage = "en" | "ur" | "ur-roman" | "ar";
export const DEFAULT_VOICE = "gemini:Algenib"; // approved Azkaar voice (Google AI Studio)
export const isGeminiVoice = (id?: string) => !!id && id.startsWith("gemini:");

const ARABIC_SCRIPT = /[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/;
export const hasUrduScript = (t: string | undefined) => ARABIC_SCRIPT.test(t ?? "");

/** Normalise free-form language values ("urdu", "ur-PK", "Roman Urdu", "ur-Latn"...) to our three modes. */
export function normalizeLanguage(v: unknown): BrandLanguage {
  const s = String(v ?? "").trim().toLowerCase();
  if (!s) return "en";
  if (/^ar\b|arabic|عربي|العربية/.test(s)) return "ar";
  if (/roman|latn|ur[-_ ]?en/.test(s)) return "ur-roman";
  if (/^ur\b|urdu|اردو/.test(s)) return "ur";
  return "en";
}

export function brandLanguage(brand: Brand | undefined): BrandLanguage {
  return normalizeLanguage(brand?.brain?.language);
}

export function specLanguage(spec: { language?: string } | undefined, brand: Brand | undefined): BrandLanguage {
  return spec?.language ? normalizeLanguage(spec.language) : brandLanguage(brand);
}

/** Voice + language for a reel's narration: always a Google AI Studio voice (post > brand > settings > Algenib). */
export function narrationFor(spec: ReelSpec, brand: Brand | undefined, settingsVoice?: string): { lang: "en" | "ur" | "ar"; voice: string } {
  const urdu = spec.scenes.some((sc) => hasUrduScript(sc.voiceoverText));
  const voice = [spec.voice, brand?.brain?.voiceId, settingsVoice].find(isGeminiVoice) ?? DEFAULT_VOICE;
  if (urdu && specLanguage(spec, brand) === "ar") return { lang: "ar", voice };
  return { lang: urdu ? "ur" : "en", voice };
}

/** Prompt guidance appended to LLM prompts (planner / change requests) for Urdu brands. */
export function languageGuide(lang: BrandLanguage): string {
  return languageGuideBase(lang);
}

function languageGuideBase(lang: BrandLanguage): string {
  if (lang === "ur")
    return `LANGUAGE: Urdu. Write every "voiceoverText" in Urdu script (Arabic letters, e.g. "آج ہم سیکھیں گے"), never Roman Urdu or English letters — write English terms phonetically in Urdu script (AI → "اے آئی", video → "ویڈیو", Instagram → "انسٹاگرام"). Write on-screen "headline", "subtext", "bullets" and carousel slide text in Urdu script too (short). Captions and hashtags may mix Urdu and English. Use natural spoken Pakistani Urdu, end sentences with "۔". The CTA keyword stays one UPPERCASE Latin word (e.g. LEARN).`;
  if (lang === "ur-roman")
    return `LANGUAGE: Roman Urdu on screen, Urdu voice. Write every "voiceoverText" in Urdu script (Arabic letters, e.g. "آج ہم سیکھیں گے"; English terms phonetically: AI → "اے آئی") — it is read by an Urdu text-to-speech voice that cannot read Latin letters. For each scene also give "captionText": the same sentence in Roman Urdu (Latin letters, e.g. "Aaj hum seekhein ge"). Write "headline", "subtext", "bullets", slide text and the Instagram caption in Roman Urdu. The CTA keyword stays one UPPERCASE Latin word.`;
  if (lang === "ar")
    return `LANGUAGE: Arabic. Write every "voiceoverText" in Modern Standard Arabic (فصحى) in Arabic script, short natural sentences, never transliterated Latin letters — write brand/app names in Arabic letters for the voice (e.g. Azkaar → "أذكار"). Write on-screen "headline", "subtext", "bullets" and carousel slide text in Arabic too (short), plus the Instagram caption. Hashtags may mix Arabic and English. The CTA keyword stays one UPPERCASE Latin word (e.g. APP).`;
  return "";
}
