/**
 * Where the demo keeps its data: one localStorage entry (gzip + base64 of the SQLite file). Only this browser
 * ever sees it. Kept free of heavy imports so the banner's "Reset demo" works even before the backend loads.
 */
export const DEMO_STORAGE_KEY = 'founder-os-demo:v1';

let resetting = false;

export interface StoredDemo {
  v: 1;
  /** local date (visitor's zone) the demo data was generated for */
  day: string;
  tz: string;
  savedAt: string;
  /** base64(gzip(sqlite file)) */
  db: string;
}

export function readStoredDemo(): StoredDemo | null {
  try {
    const raw = localStorage.getItem(DEMO_STORAGE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as StoredDemo;
    return v && v.v === 1 && typeof v.db === 'string' ? v : null;
  } catch {
    return null;
  }
}

export function writeStoredDemo(v: StoredDemo): boolean {
  if (resetting) return false;
  try {
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(v));
    return true;
  } catch {
    return false; // private mode / quota: the demo still works, it just starts fresh next time
  }
}

export function clearStoredDemo(): void {
  try {
    localStorage.removeItem(DEMO_STORAGE_KEY);
  } catch {
    /* nothing stored */
  }
}

/** "Reset demo": forget everything and start again on Home with fresh data for today. */
export function resetDemo(
  reload: () => void = () => {
    window.location.hash = '#/';
    window.location.reload();
  },
): void {
  resetting = true;
  clearStoredDemo();
  reload();
}

export function isResetting(): boolean {
  return resetting;
}
