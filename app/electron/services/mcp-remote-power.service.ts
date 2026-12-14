import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, powerMonitor } from 'electron';
import { defineService } from '@core/services';
import { getMcpController } from '@core/mcp/controller';

/**
 * Remote MCP tunnel lifecycle glue (DECISIONS §32):
 * - after sleep / screen unlock, ask the controller to check the tunnel and reconnect if it did not recover;
 * - on quit, kill cloudflared synchronously (the async service stop is not awaited by the quit path), so the public
 *   URL never outlives the app. A leftover process from a crash is also cleaned up on the next start (pid file).
 */
export default defineService({
  id: 'mcp-remote-power',
  order: 61,
  start({ platform }) {
    const pidFile = join(platform.paths.userData, 'cloudflared.pid');
    const resume = () => void getMcpController()?.onResume();
    const killTunnel = () => {
      try {
        const pid = Number(readFileSync(pidFile, 'utf8').trim());
        if (pid > 0) process.kill(pid, 'SIGTERM');
      } catch {
        /* not running */
      }
    };
    powerMonitor.on('resume', resume);
    powerMonitor.on('unlock-screen', resume);
    app.on('will-quit', killTunnel);
    process.on('exit', killTunnel);
    return () => {
      powerMonitor.off('resume', resume);
      powerMonitor.off('unlock-screen', resume);
      app.off('will-quit', killTunnel);
      process.off('exit', killTunnel);
    };
  },
});
