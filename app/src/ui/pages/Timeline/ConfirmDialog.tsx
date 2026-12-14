import { useCallback, useRef, useState, type ReactNode } from 'react';
import { Button } from '../../components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog';

interface Ask {
  title: string;
  body: ReactNode;
  ok?: string;
}

/** Promise-based confirmation dialog (`confirm-dialog`, `confirm-dialog-ok`, `confirm-dialog-cancel`). */
export function useConfirm(): [ReactNode, (ask: Ask) => Promise<boolean>] {
  const [ask, setAsk] = useState<Ask | null>(null);
  const resolver = useRef<((v: boolean) => void) | null>(null);
  const close = (v: boolean) => {
    resolver.current?.(v);
    resolver.current = null;
    setAsk(null);
  };
  const confirm = useCallback(
    (a: Ask) =>
      new Promise<boolean>((resolve) => {
        resolver.current = resolve;
        setAsk(a);
      }),
    [],
  );
  const node = (
    <Dialog open={!!ask} onOpenChange={(open) => !open && close(false)}>
      <DialogContent data-testid="confirm-dialog" showCloseButton={false} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{ask?.title}</DialogTitle>
          <DialogDescription>{ask?.body}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={() => close(false)} data-testid="confirm-dialog-cancel">
            Cancel
          </Button>
          <Button onClick={() => close(true)} data-testid="confirm-dialog-ok" autoFocus>
            {ask?.ok ?? 'Confirm'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
  return [node, confirm];
}
