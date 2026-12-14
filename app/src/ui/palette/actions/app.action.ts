import { MessageSquareDashed, Sparkles, Undo2 } from 'lucide-react';
import { useUi } from '../../app/store';
import { undoLast } from '../../app/undo';
import { defineAction } from '../define';

export default [
  defineAction({
    id: 'app.undo',
    title: 'Undo last change',
    section: 'App',
    icon: Undo2,
    shortcut: '⌘Z',
    run: () => undoLast(),
  }),
  defineAction({
    id: 'app.toggle_ai',
    title: 'Toggle AI panel',
    section: 'App',
    icon: Sparkles,
    shortcut: '⌘J',
    run: () => useUi.getState().toggleAiPanel(),
  }),
  defineAction({
    id: 'app.quick_checkin',
    title: 'Open Quick Check-in window',
    section: 'App',
    icon: MessageSquareDashed,
    run: (c) => void c.run('open_quick_checkin', {}),
  }),
];
