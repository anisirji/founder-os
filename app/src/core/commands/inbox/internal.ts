import { CommandError, type Ctx } from '../../bus/types';

/** Internal inbox commands (InboxPort for the worker) only run as actor `system`. */
export function requireSystem(ctx: Ctx): void {
  if (ctx.actor !== 'system')
    throw new CommandError('forbidden', `${ctx.command} is internal (actor system only)`);
}
