// Gregorian → Hijri, ported unchanged from the Azkaar app (azkaar_app_vercel/src/lib/hijri.ts and the mobile app's
// src/lib/hijri.ts): the civil / "Kuwaiti" tabular calendar, epoch JDN 1948440. It is arithmetic, not moon sighting, so
// it can differ from a local announcement by a day; the app's admin offset (hijriOffsetDays from /api/daily-card) is
// applied the same way the mobile app does: jdnToHijri(jdn + offsetDays).

export const ISLAMIC_EPOCH = 1948440;

export interface HijriDate {
  year: number;
  month: number; // 1-12
  day: number; // 1-30
}

export function gregorianToJdn(year: number, month: number, day: number): number {
  const a = Math.floor((14 - month) / 12);
  const y = year + 4800 - a;
  const m = month + 12 * a - 3;
  return day + Math.floor((153 * m + 2) / 5) + 365 * y + Math.floor(y / 4) - Math.floor(y / 100) + Math.floor(y / 400) - 32045;
}

export function jdnToHijri(jdn: number): HijriDate {
  const l1 = jdn - ISLAMIC_EPOCH + 10632;
  const n = Math.floor((l1 - 1) / 10631);
  const l2 = l1 - 10631 * n + 354;
  const j = Math.floor((10985 - l2) / 5316) * Math.floor((50 * l2) / 17719) + Math.floor(l2 / 5670) * Math.floor((43 * l2) / 15238);
  const l3 = l2 - Math.floor((30 - j) / 15) * Math.floor((17719 * j) / 50) - Math.floor(j / 16) * Math.floor((15238 * j) / 43) + 29;
  const month = Math.floor((24 * l3) / 709);
  const day = l3 - Math.floor((709 * month) / 24);
  const year = 30 * n + j - 30;
  return { year, month, day };
}

/** A calendar date "YYYY-MM-DD" → Hijri date, with the app's offset. */
export function hijriOf(date: string, offsetDays = 0): HijriDate {
  const [y, m, d] = date.split("-").map(Number);
  return jdnToHijri(gregorianToJdn(y, m, d) + offsetDays);
}

export const HIJRI_MONTHS_EN = ["Muharram", "Safar", "Rabi al-Awwal", "Rabi al-Thani", "Jumada al-Ula", "Jumada al-Thaniya", "Rajab", "Shaban", "Ramadan", "Shawwal", "Dhu al-Qadah", "Dhu al-Hijjah"];

export interface Occasion {
  id: string;
  hijriMonth: number;
  hijriDay: number;
  durationDays?: number;
  type?: string;
  titleEn?: string;
  titleUr?: string;
}

/** Occasions that start on, or are running on, each of the next `days` dates (from the daily-card API's list). */
export function upcomingOccasions(fromDate: string, days: number, occasions: Occasion[], offsetDays = 0): { date: string; hijri: HijriDate; occasion: Occasion; dayOf: number }[] {
  const out: { date: string; hijri: HijriDate; occasion: Occasion; dayOf: number }[] = [];
  const [y, m, d] = fromDate.split("-").map(Number);
  for (let i = 0; i < days; i++) {
    const g = new Date(Date.UTC(y, m - 1, d + i));
    const date = g.toISOString().slice(0, 10);
    const h = hijriOf(date, offsetDays);
    for (const o of occasions) {
      const dur = Math.max(1, Number(o.durationDays) || 1);
      if (o.hijriMonth !== h.month) continue;
      const dayOf = h.day - o.hijriDay + 1;
      if (dayOf >= 1 && dayOf <= dur && (i === 0 || dayOf === 1)) out.push({ date, hijri: h, occasion: o, dayOf }); // first day, or already running today
    }
  }
  return out;
}
