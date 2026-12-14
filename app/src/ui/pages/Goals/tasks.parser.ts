import { ListPlus, TrendingUp } from 'lucide-react';
import { defineParser, type PaletteAction } from '../../palette/define';

const ADD_TASK = /^(?:(?:add|new|create)\s+(?:a\s+)?task|task:|todo:)\s*:?\s*\S/i;
const LOG = /^log\s+\d/i;

/**
 * ⌘K free text for tasks and goals, parsed locally by `parse_palette` (no AI):
 *   "add task draft the proposal 90m Client work" → create_task · "log 3 applications" → log_goal_progress.
 * Anything it cannot parse is left to the AI fallback parser.
 */
export default defineParser({
  id: 'tasks.parse',
  parse(text): PaletteAction[] {
    const t = text.trim();
    const isTask = ADD_TASK.test(t);
    if (!isTask && !LOG.test(t)) return [];
    return [
      {
        id: isTask ? 'tasks.parsed_add' : 'goals.parsed_log',
        title: isTask
          ? `Add task: ${t.replace(/^(add|new|create)\s+(a\s+)?task:?\s*|^(task|todo):\s*/i, '')}`
          : `Log: ${t.slice(4)}`,
        section: isTask ? 'Tasks' : 'Goals',
        icon: isTask ? ListPlus : TrendingUp,
        keywords: [t],
        order: 0,
        async run(ctx) {
          const r = await ctx.run('parse_palette', { text: t });
          if (r.kind === 'command' && r.command === 'create_task' && r.input) {
            const task = await ctx.run('create_task', r.input as never);
            ctx.toast(`Added: ${task.title}`, 'success');
          } else if (r.kind === 'command' && r.command === 'log_goal_progress' && r.input) {
            await ctx.run('log_goal_progress', r.input as never);
            ctx.toast('Progress logged', 'success');
          } else {
            ctx.toast('Could not read that: try the AI panel (⌘J) or quick add (⌘N).', 'error');
          }
        },
      },
    ];
  },
});
