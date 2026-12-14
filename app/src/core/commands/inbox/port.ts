import { CommandError } from '../../bus/types';
import { getCapturePort, type CapturePort } from '../../capture/port';

export function requirePort(): CapturePort {
  const p = getCapturePort();
  if (!p) throw new CommandError('unavailable', 'Capture hotkeys and windows are not running');
  return p;
}
