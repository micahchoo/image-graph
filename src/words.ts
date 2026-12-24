/**
 * How two pieces of text are compared, and what a value measures.
 *
 * There are two strengths. `keyOf` decides whether two values are the same one: capitals and the
 * way a letter was encoded do not count, and accents do, because “Durer” and “Dürer” can be two
 * people. `plain` is for what a person types to look for something: accents do not count either.
 */

/** Six Malayalam letters that older text writes as a consonant, a virama and a joiner. */
const CHILLU: Record<string, string> = {ണ: 'ൺ', ന: 'ൻ', ര: 'ർ', ല: 'ൽ', ള: 'ൾ', ക: 'ൿ'};
/** Joiners, direction marks and soft hyphens: nobody sees them, and two keyboards disagree about them. */
const UNSEEN = /[\u00AD\u061C\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g;
const joined = (text: string): string => /[\u0D15-\u0D33]\u0D4D\u200D/.test(text) ? text.replace(/([ണനരലളക])\u0D4D\u200D/g, (_all, letter: string) => CHILLU[letter]) : text;

const ASCII = /^[ -~]*$/;
export function keyOf(text: string): string {
 if (ASCII.test(text)) { const key = text.toLowerCase().trim(); return key.includes('  ') ? key.replace(/ +/g, ' ') : key; }
 return joined(text.normalize('NFKC')).replace(UNSEEN, '').toLowerCase().normalize('NFC').replace(/\s+/g, ' ').trim();
}
export function plain(text: string): string {
 const key = keyOf(text);
 if (ASCII.test(key)) return key;
 // Only Latin and Greek accents and the Arabic vowel and hamza marks. In Hindi or Malayalam a mark is a vowel.
 return key.normalize('NFD').replace(/([\p{Script=Latin}\p{Script=Greek}])[\u0300-\u036F]+/gu, '$1').replace(/[\u064B-\u065F\u0670\u0640]/g, '').normalize('NFC');
}
/** The words of a search. Each has to be there, in any order. */
export const wordsOf = (text: string): string[] => [...new Set(plain(text).split(' ').filter(Boolean))];

/** Every script has its ten digits in a row, from its zero. */
const ZEROS = [0x660, 0x6F0, 0x7C0, 0x966, 0x9E6, 0xA66, 0xAE6, 0xB66, 0xBE6, 0xC66, 0xCE6, 0xD66, 0xDE6, 0xE50, 0xED0, 0xF20, 0x1040, 0x17E0, 0x1810, 0xFF10];
const digits = (text: string): string => ASCII.test(text) ? text : text.replace(/\p{Nd}/gu, digit => {
 const code = digit.codePointAt(0)!, zero = ZEROS.find(at => code >= at && code <= at + 9);
 return zero === undefined ? digit : String(code - zero);
});

/** What a value measures: a number, a stretch of time, or for a year both. Times are as written, without a time zone. */
export interface Measure {number?: number; from?: number; to?: number}
const DAY = 86_400_000;
const at = (year: number, month = 1, day = 1): number => { const date = new Date(0); date.setUTCFullYear(year, month - 1, day); return date.getTime(); };
const DATE = /^([+-]?\d{4,6})-(\d\d)(?:-(\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d)(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)?)?)?$/;

/** Nothing for text that is not wholly a number or a date, such as “c. 1905”: a guess would put it on one side of a limit. */
export function measureOf(value: string | number): Measure | null {
 const text = typeof value === 'number' ? '' : digits(value.replace(UNSEEN, '').trim()).replace(/^\u2212/, '-'), number = typeof value === 'number' ? value : /^[+-]?(\d+\.?\d*|\.\d+)$/.test(text) ? Number(text) : Number.NaN;
 if (Number.isFinite(number)) return Number.isInteger(number) && Math.abs(number) <= 9999 ? {number, from: at(number), to: at(number + 1)} : {number};
 const match = text.match(DATE);
 if (!match) return null;
 const [year, month, day, hour, minute, second] = match.slice(1).map(part => part === undefined ? undefined : Number(part)) as [number, number, ...Array<number | undefined>];
 if (month < 1 || month > 12) return null;
 if (day === undefined) return {from: at(year, month), to: at(month === 12 ? year + 1 : year, month === 12 ? 1 : month + 1)};
 const start = at(year, month, day);
 if (day < 1 || new Date(start).getUTCDate() !== day || (hour ?? 0) > 23 || (minute ?? 0) > 59 || (second ?? 0) > 59) return null;
 if (hour === undefined) return {from: start, to: start + DAY};
 const moment = start + hour * 3_600_000 + minute! * 60_000 + (second ?? 0) * 1000;
 return {from: moment, to: moment + (second === undefined ? 60_000 : 1000)};
}
/** Below, above, or 0 when the two share a part of their time. Null when one is a number and the other a date, which nothing orders. */
export function order(a: Measure, b: Measure): number | null {
 if (a.number !== undefined && b.number !== undefined) return Math.sign(a.number - b.number);
 if (a.from === undefined || b.from === undefined) return null;
 return a.to! <= b.from ? -1 : a.from >= b.to! ? 1 : 0;
}

const UNITS: Record<string, number> = {'': 1e6, b: 1, kb: 1e3, mb: 1e6, gb: 1e9};
/** A file size as a person writes it. A number alone is in megabytes. */
export function bytesOf(text: string): number | null {
 const match = digits(text.trim()).toLowerCase().match(/^(\d+\.?\d*|\.\d+)\s*(b|kb|mb|gb)?$/);
 return match ? Math.round(Number(match[1]) * UNITS[match[2] ?? '']) : null;
}

/** The day in the time zone of this device, which is what a file list shows. */
export function dayText(ms: number): string {
 const date = new Date(ms), two = (value: number) => String(value).padStart(2, '0');
 return `${String(date.getFullYear()).padStart(4, '0')}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** Whether two words differ by at most `most` typing mistakes. A swap of two letters is one. */
export function nearly(a: string, b: string, most: number): boolean {
 const left = [...a], right = [...b];
 if (Math.abs(left.length - right.length) > most) return false;
 let before: number[] = [], last = Array.from({length: right.length + 1}, (_, n) => n);
 for (let i = 1; i <= left.length; i++) {
  const row = [i];
  for (let j = 1; j <= right.length; j++) {
   row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + Number(left[i - 1] !== right[j - 1]));
   if (i > 1 && j > 1 && left[i - 1] === right[j - 2] && left[i - 2] === right[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
  }
  if (Math.min(...row) > most) return false;
  before = last; last = row;
 }
 return last[right.length] <= most;
}
