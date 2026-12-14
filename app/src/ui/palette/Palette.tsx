import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from '@ui/components/ui/command';
import { toast } from '../components/toast';
import { AniError, run } from '../lib/ani';
import { useUi } from '../app/store';
import type { PaletteAction, PaletteCtx } from './define';
import { paletteActions, paletteParsers } from './registry';
import { rankPalette } from './rank';

/** ⌘K command palette. Content comes entirely from *.action.ts / *.parser.ts files. */
export function Palette() {
  const open = useUi((s) => s.paletteOpen);
  const setOpen = useUi((s) => s.setPaletteOpen);
  const navigate = useNavigate();
  const [query, setQuery] = useState('');

  const dynamic = useMemo(
    () => (query.trim() ? paletteParsers.flatMap((p) => safeParse(p.parse.bind(p), query)) : []),
    [query],
  );
  // We filter and order ourselves so the best match is first (and selected); cmdk keeps DOM order.
  const groups = useMemo(() => rankPalette(dynamic, paletteActions, query), [dynamic, query]);

  const exec = async (action: PaletteAction) => {
    const ctx: PaletteCtx = { navigate, run, toast, query, close: () => setOpen(false) };
    setOpen(false);
    setQuery('');
    try {
      await action.run(ctx);
    } catch (err) {
      toast(err instanceof AniError || err instanceof Error ? err.message : String(err), 'error');
    }
  };

  return (
    <CommandDialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setQuery('');
      }}
      title="Command palette"
      description="Type a command or search"
      shouldFilter={false}
    >
      <CommandInput placeholder="Type a command…" value={query} onValueChange={setQuery} />
      <CommandList>
        <CommandEmpty>No matching actions.</CommandEmpty>
        {groups.map(({ section, actions }) => (
          <CommandGroup key={section} heading={section}>
            {actions.map((a) => (
              <CommandItem key={a.id} value={a.id} onSelect={() => void exec(a)}>
                {a.icon ? <a.icon /> : null}
                <span>{a.title}</span>
                {a.shortcut ? <CommandShortcut>{a.shortcut}</CommandShortcut> : null}
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
      </CommandList>
    </CommandDialog>
  );
}

function safeParse(fn: (t: string) => PaletteAction[], text: string): PaletteAction[] {
  try {
    return fn(text);
  } catch (err) {
    console.error('[palette] parser failed', err);
    return [];
  }
}
