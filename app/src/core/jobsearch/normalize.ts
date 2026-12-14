/**
 * Dedupe keys for job opportunities (brief §4C "Check for duplicates"): the same opening found on two boards must
 * link to one record. Keys: the employer's job id (scoped by company) and the canonical listing URL.
 */

const COMPANY_SUFFIXES =
  /\b(inc|incorporated|ltd|limited|llc|llp|plc|pvt|private|corp|corporation|co|company|gmbh|ag|sa|bv|technologies|technology|labs)\b/g;

/** "Acme Technologies Pvt. Ltd." → "acme" */
export function companyKey(name: string): string {
  const base = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ');
  const stripped = base.replace(COMPANY_SUFFIXES, ' ').replace(/\s+/g, ' ').trim();
  return stripped || base.replace(/\s+/g, ' ').trim();
}

const TRACKING_PARAMS = new Set([
  'ref',
  'refid',
  'referrer',
  'source',
  'src',
  'trk',
  'trackingid',
  'gh_src',
  'lever-source',
  'lever-origin',
  'fbclid',
  'gclid',
  'mc_cid',
  'mc_eid',
  'utm',
  'origin',
  'from',
  'position',
  'pagenum',
  'ebp',
  'eid',
  'sid',
]);

function parse(url: string): URL | null {
  const trimmed = url.trim();
  if (!trimmed) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u;
  } catch {
    return null;
  }
}

/**
 * Normalised listing URL: https, lower-case host without `www.`, no fragment, no tracking parameters, sorted
 * remaining parameters, no trailing slash. LinkedIn job links collapse to `linkedin.com/jobs/view/<id>`.
 */
export function canonicalUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const u = parse(url);
  if (!u) return null;
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  if (host.endsWith('linkedin.com')) {
    const id = u.pathname.match(/\/jobs\/view\/(?:[^/]*?-)?(\d+)/)?.[1] ?? u.searchParams.get('currentJobId');
    if (id && /^\d+$/.test(id)) return `https://linkedin.com/jobs/view/${id}`;
  }
  const params = [...u.searchParams.entries()]
    .filter(([k]) => !k.toLowerCase().startsWith('utm_') && !TRACKING_PARAMS.has(k.toLowerCase()))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const path = u.pathname.replace(/\/+$/, '') || '';
  const query = params.length ? `?${new URLSearchParams(params).toString()}` : '';
  return `https://${host}${path}${query}`;
}

/** Employer (ATS) job id from well-known applicant tracking system URLs, when the URL carries one. */
export function employerJobIdFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const u = parse(url);
  if (!u) return null;
  const host = u.hostname.toLowerCase();
  const gh = u.searchParams.get('gh_jid');
  if (gh && /^\d+$/.test(gh)) return gh;
  if (host.includes('greenhouse.io')) return u.pathname.match(/\/jobs\/(\d+)/)?.[1] ?? null;
  if (host === 'jobs.lever.co' || host === 'jobs.eu.lever.co' || host === 'jobs.ashbyhq.com')
    return u.pathname.match(/^\/[^/]+\/([0-9a-f-]{36})/i)?.[1]?.toLowerCase() ?? null;
  if (host.endsWith('workable.com')) return u.pathname.match(/\/j\/([A-Z0-9]+)/i)?.[1]?.toUpperCase() ?? null;
  return null;
}

export function employerJobKey(company: string, employerJobId: string | null | undefined): string | null {
  const jid = employerJobId?.trim();
  if (!jid) return null;
  return `${companyKey(company)}:${jid.toLowerCase()}`;
}

/** Question text → key for the answer bank and open profile questions ("What's your notice period?" → "whats your notice period"). */
export function questionKey(q: string): string {
  return q
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Does `company` match one of the excluded employers (same company key, or the key as a whole word)? */
export function isExcludedEmployer(company: string, excluded: readonly string[]): string | null {
  const key = companyKey(company);
  for (const ex of excluded) {
    const k = companyKey(ex);
    if (!k) continue;
    if (k === key || new RegExp(`(^| )${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( |$)`).test(key)) return ex;
  }
  return null;
}
