import { CommandError } from '../../bus/types';
import { getWebController, type WebController } from '../../web/controller';

/** The running web controller (owned by the web service). */
export function webController(): WebController {
  const ctl = getWebController();
  if (!ctl) throw new CommandError('unavailable', 'The web service is not running');
  return ctl;
}
