import { Command } from 'cmdk';
import * as Dialog from '@radix-ui/react-dialog';
import { useState } from 'react';
import {
  ArrowRight,
  CalendarRange,
  CheckSquare,
  Flag,
  Inbox,
  Play,
  Search,
  Settings,
  Sparkles,
  Undo2,
  Wand2,
} from 'lucide-react';
import { Kbd } from '../ui/kbd';
import { ProjectDot } from '../common/ProjectChip';
import { cn } from '../../lib/utils';
import type { PaletteItem, PalettePreview, ProjectRef } from '../../types';

const ICONS: Record<NonNullable<PaletteItem['icon']>, typeof Play> = {
  task: CheckSquare,
  start: Play,
  plan: Wand2,
  inbox: Inbox,
  goal: Flag,
  timeline: CalendarRange,
  settings: Settings,
  undo: Undo2,
  ai: Sparkles,
};

export interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: PaletteItem[];
  projects: ProjectRef[];
  onSelect: (item: PaletteItem) => void;
  /** Local parse of free text ("add task draft the proposal 90m Client work"). Return null when it doesn't parse. */
  parse?: (query: string) => PalettePreview | null;
  onRunParsed?: (query: string, preview: PalettePreview) => void;
  /** Fallback: send the text to the AI. */
  onAskAI: (query: string) => void;
  /** Render inline instead of a modal (gallery / tests). */
  inline?: boolean;
}

const itemClass =
  'flex cursor-default items-center gap-2.5 rounded-md px-2.5 py-2 text-sm text-foreground outline-none select-none data-[selected=true]:bg-accent [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground';

function Body({
  items,
  projects,
  onSelect,
  parse,
  onRunParsed,
  onAskAI,
  close,
}: Omit<CommandPaletteProps, 'open' | 'onOpenChange' | 'inline'> & { close: () => void }) {
  const [query, setQuery] = useState('');
  const preview = query.trim() && parse ? parse(query.trim()) : null;
  const groups = [...new Set(items.map((i) => i.group))];
  const previewProject = preview?.projectId ? projects.find((p) => p.id === preview.projectId) : undefined;
  return (
    <Command label="Command palette" loop className="flex flex-col overflow-hidden">
      <div className="flex items-center gap-2.5 border-b border-border px-4">
        <Search className="size-4 shrink-0 text-faint-foreground" aria-hidden />
        <Command.Input
          value={query}
          onValueChange={setQuery}
          placeholder="Type a command, a task, or ask anything…"
          className="h-12 flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint-foreground"
        />
        <Kbd keys={['esc']} />
      </div>
      <Command.List className="max-h-[22rem] overflow-y-auto overscroll-contain p-1.5">
        {preview && (
          <Command.Group heading="Understood" className="ani-cmdk-group">
            <Command.Item
              value={`__parsed ${query}`}
              onSelect={() => {
                onRunParsed?.(query.trim(), preview);
                close();
              }}
              className={itemClass}
            >
              <ArrowRight />
              <span className="font-medium">{preview.action}</span>
              <span className="flex min-w-0 flex-wrap items-center gap-1">
                {preview.parts.map((part, i) => (
                  <span
                    key={i}
                    className="rounded border border-border bg-surface-2 px-1.5 py-px text-xs text-muted-foreground"
                  >
                    {part}
                  </span>
                ))}
                {previewProject && (
                  <span className="flex items-center gap-1 rounded border border-border bg-surface-2 px-1.5 py-px text-xs text-muted-foreground">
                    <ProjectDot colorKey={previewProject.colorKey} /> {previewProject.name}
                  </span>
                )}
              </span>
              <Kbd keys={['↩']} className="ml-auto" />
            </Command.Item>
          </Command.Group>
        )}
        {groups.map((g) => (
          <Command.Group key={g} heading={g} className="ani-cmdk-group">
            {items
              .filter((i) => i.group === g)
              .map((i) => {
                const Icon = i.icon ? ICONS[i.icon] : ArrowRight;
                return (
                  <Command.Item
                    key={i.id}
                    value={`${i.label} ${i.id}`}
                    keywords={i.keywords}
                    onSelect={() => {
                      onSelect(i);
                      close();
                    }}
                    className={itemClass}
                  >
                    <Icon />
                    <span className="truncate">{i.label}</span>
                    {i.hint ? <span className="truncate text-xs text-faint-foreground">{i.hint}</span> : null}
                    {i.shortcut ? <Kbd keys={i.shortcut} className="ml-auto" /> : null}
                  </Command.Item>
                );
              })}
          </Command.Group>
        ))}
        {query.trim() && (
          <Command.Group heading="AI" className="ani-cmdk-group" forceMount>
            <Command.Item
              value={`__ask ${query}`}
              forceMount
              onSelect={() => {
                onAskAI(query.trim());
                close();
              }}
              className={itemClass}
            >
              <Sparkles className="!text-ai" />
              <span className="truncate">
                Ask AI: <span className="text-muted-foreground">“{query.trim()}”</span>
              </span>
              <Kbd keys={['⌘', '↩']} className="ml-auto" />
            </Command.Item>
          </Command.Group>
        )}
        <Command.Empty className="px-3 py-6 text-center text-sm text-muted-foreground">
          No matching command.
        </Command.Empty>
      </Command.List>
      <div className="flex items-center gap-3 border-t border-border px-3 py-2 text-[11px] text-faint-foreground">
        <span className="flex items-center gap-1">
          <Kbd keys={['↑', '↓']} /> move
        </span>
        <span className="flex items-center gap-1">
          <Kbd keys={['↩']} /> run
        </span>
        <span className="ml-auto">Parsed locally first, AI only when needed</span>
      </div>
    </Command>
  );
}

const panelClass =
  'w-full max-w-xl overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-pop';

/** ⌘K palette (cmdk). The app owns the ⌘K listener and passes `open`. */
export function CommandPalette({ open, onOpenChange, inline, ...rest }: CommandPaletteProps) {
  const close = () => onOpenChange(false);
  if (inline) return <div className={panelClass}>{<Body {...rest} close={close} />}</div>;
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <Dialog.Content
          className={cn(
            panelClass,
            'fixed top-[18%] left-1/2 z-50 -translate-x-1/2 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-98',
          )}
          aria-describedby={undefined}
        >
          <Dialog.Title className="sr-only">Command palette</Dialog.Title>
          <Body {...rest} close={close} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
