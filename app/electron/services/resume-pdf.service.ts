import { BrowserWindow } from 'electron';
import { defineService } from '@core/services';
import { setResumePdfRenderer } from '@core/jobsearch/pdfPort';

/**
 * Résumé / cover-letter PDF renderer (DECISIONS §30): prints the HTML from `renderResumeHtml` in a hidden,
 * sandboxed window with JavaScript off and every navigation / remote request blocked, then `printToPDF` (A4).
 * Renders run one at a time.
 */
let queue: Promise<unknown> = Promise.resolve();

function withTimeout<T>(p: Promise<T>, ms = 30_000): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('PDF rendering timed out')), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

async function renderOnce(html: string): Promise<Uint8Array> {
  const win = new BrowserWindow({
    show: false,
    width: 794,
    height: 1123,
    webPreferences: {
      // own in-memory session, so blocking requests here never touches the app's windows
      partition: 'resume-pdf',
      javascript: false,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  try {
    const wc = win.webContents;
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-navigate', (e) => e.preventDefault());
    wc.session.webRequest.onBeforeRequest(
      { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
      (_d, cb) => cb({ cancel: true }),
    );
    await withTimeout(win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`));
    const pdf = await withTimeout(
      wc.printToPDF({ pageSize: 'A4', printBackground: true, preferCSSPageSize: true }),
    );
    return new Uint8Array(pdf);
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}

export default defineService({
  id: 'resume-pdf',
  order: 5,
  start() {
    setResumePdfRenderer((html) => {
      const run = queue.then(() => renderOnce(html));
      queue = run.catch(() => undefined);
      return run;
    });
    return () => setResumePdfRenderer(null);
  },
});
