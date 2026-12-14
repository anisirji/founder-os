/**
 * Résumé PDF renderer port (CONVENTIONS §10 "ports pattern"). The Electron side
 * (`electron/services/resume-pdf.service.ts`) installs a renderer that prints HTML in a hidden BrowserWindow
 * (`webContents.printToPDF`); tests install a fake.
 */
import { CommandError } from '../bus/types';

export type ResumePdfRenderer = (html: string) => Promise<Uint8Array>;

let renderer: ResumePdfRenderer | null = null;

export function setResumePdfRenderer(r: ResumePdfRenderer | null): void {
  renderer = r;
}

export function getResumePdfRenderer(): ResumePdfRenderer {
  if (!renderer) throw new CommandError('unavailable', 'PDF rendering is only available in the running app');
  return renderer;
}
