import { toast } from '../components/toast';
import { runResult } from '../lib/ani';

/** ⌘Z: undo the latest change batch through the `undo` command. */
export async function undoLast(): Promise<void> {
  const res = await runResult('undo', {});
  if (res.ok) toast(`Undone: ${res.data.command.replace(/_/g, ' ')}`, 'success');
  else if (res.error.code === 'nothing_to_undo') toast('Nothing to undo');
  else toast(res.error.message, 'error');
}
