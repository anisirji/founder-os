/**
 * DECISIONS §31 / brief §5: one-time codes are used for the current login only and are never persisted or logged.
 * Every free-text field the jobs commands store from agents or external content (notes, activity, handoffs,
 * connection steps, message summaries and excerpts, Needs You items) passes through `scrubOtp`.
 */

export const OTP_PLACEHOLDER = '[code removed]';

/** Words that make "code" mean something other than a login code ("pin code" is an Indian postal code). */
const NOT_OTP_BEFORE =
  /\b(postal|zip|pin|area|country|dial|dialling|dialing|promo|promotional|referral|coupon|discount|job|reference|ref|source|tax|ifsc|swift|sort|dress|zone|station)\s*$/i;

const KEYWORDS =
  '(?:otp|one[\\s-]?time[\\s-]?(?:pass(?:word|code)?|code|pin)|verification\\s+code|verify\\s+code|security\\s+code|login\\s+code|log[\\s-]?in\\s+code|sign[\\s-]?in\\s+code|auth(?:entication)?\\s+code|access\\s+code|confirmation\\s+code|passcode|2fa(?:\\s+code)?|mfa(?:\\s+code)?|two[\\s-]factor\\s+code|code)';

/** keyword … token: "Your OTP is 482913", "verification code: 48-29-13", "code 4829 13" */
const AFTER_KEYWORD = new RegExp(
  `\\b(${KEYWORDS})(\\s*(?:is|was|:|=|-|—|–)?\\s*(?:is\\s*)?[:"'“]?\\s*)((?:G-)?[A-Z0-9]{2,10}(?:[\\s-]\\d{2,6}){0,2})`,
  'gi',
);
/** token … "is your … code": "482913 is your Google verification code" */
const BEFORE_KEYWORD = new RegExp(
  `\\b((?:G-)?\\d{4,10}|\\d{3}[\\s-]\\d{3})(?=\\s+(?:is|was)\\s+(?:your|the)\\b[^.\\n]{0,40}?\\b${KEYWORDS}\\b)`,
  'gi',
);
/** Google-style "G-123456" anywhere */
const GOOGLE_CODE = /\bG-\d{4,8}\b/g;

const hasDigit = (s: string) => /\d/.test(s);

export function scrubOtp(text: string): string;
export function scrubOtp(text: string | null | undefined): string | null | undefined;
export function scrubOtp(text: string | null | undefined): string | null | undefined {
  if (!text) return text;
  let out = text.replace(AFTER_KEYWORD, (match, kw: string, sep: string, token: string, offset: number) => {
    if (!hasDigit(token)) return match;
    if (/^code$/i.test(kw) && NOT_OTP_BEFORE.test(text.slice(Math.max(0, offset - 30), offset))) return match;
    return `${kw}${sep}${OTP_PLACEHOLDER}`;
  });
  out = out.replace(BEFORE_KEYWORD, OTP_PLACEHOLDER);
  out = out.replace(GOOGLE_CODE, OTP_PLACEHOLDER);
  return out;
}

/** True when the text still looks like it carries a one-time code (used by tests and guards). */
export function looksLikeOtp(text: string): boolean {
  return scrubOtp(text) !== text;
}

/** Scrub every string value of a shallow object (in place on a copy). */
export function scrubFields<T extends Record<string, unknown>>(obj: T, keys: readonly (keyof T)[]): T {
  const copy = { ...obj };
  for (const k of keys) {
    const v = copy[k];
    if (typeof v === 'string') copy[k] = scrubOtp(v) as T[keyof T];
    else if (Array.isArray(v))
      copy[k] = v.map((x) => (typeof x === 'string' ? scrubOtp(x) : x)) as T[keyof T];
  }
  return copy;
}
