import { clipboard, shell } from 'electron';
import { defineService } from '@core/services';
import { setConnectPorts } from '@core/importexport/runtimePort';

/** Clipboard / Finder / browser for the connect domain (MCP client config, export reveal, OAuth). */
export default defineService({
  id: 'connect-ports',
  order: 2,
  start() {
    setConnectPorts({
      copyText: (text) => clipboard.writeText(text),
      revealPath: (p) => shell.showItemInFolder(p),
      openExternal: (url) => shell.openExternal(url),
    });
  },
});
