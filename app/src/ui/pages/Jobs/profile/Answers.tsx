import { useState } from 'react';
import { BadgeCheck, HelpCircle, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../components/ui/dialog';
import { Button } from '../../../components/ui/button';
import { Input, Textarea } from '../../../components/ui/input';
import { toast } from '../../../components/toast';
import { useCommandMutation } from '../../../lib/query';
import { useJobAnswers, useProfileQuestions } from '../../../hooks/jobs';
import { dateLabel, Empty, errorMessage, Field, NativeSelect, Section, useTimezone } from '../ui';

const CATEGORIES = [
  'notice_period',
  'availability',
  'work_authorization',
  'location',
  'relocation',
  'compensation',
  'portfolio',
  'other',
];
type Answer = NonNullable<ReturnType<typeof useJobAnswers>['data']>[number];
const onErr = (e: unknown) => toast(errorMessage(e), 'error');

function QuestionRow({ q }: { q: NonNullable<ReturnType<typeof useProfileQuestions>['data']>[number] }) {
  const resolve = useCommandMutation('resolve_profile_question');
  const [answer, setAnswer] = useState('');
  return (
    <div
      className="flex flex-col gap-2 border-b border-border/50 px-4 py-3 last:border-b-0"
      data-testid="profile-question"
    >
      <div className="flex items-start gap-2">
        <HelpCircle className="mt-0.5 size-4 shrink-0 text-warning" />
        <div className="min-w-0 flex-1">
          <p className="text-[13.5px] font-medium">{q.question}</p>
          <p className="text-xs text-muted-foreground">
            {[q.field, q.context, q.askedBy ? `asked by ${q.askedBy}` : null].filter(Boolean).join(' · ')}
          </p>
        </div>
      </div>
      <form
        className="flex gap-2 pl-6"
        onSubmit={(e) => {
          e.preventDefault();
          resolve.mutate(
            { id: q.id, answer: answer.trim(), source: 'owner (Profile & Rules)' },
            { onSuccess: () => toast('Answered and saved to the answer bank', 'success'), onError: onErr },
          );
        }}
      >
        <Input
          className="h-8"
          placeholder="Answer once; agents reuse it"
          value={answer}
          onChange={(e) => setAnswer(e.target.value)}
        />
        <Button size="sm" type="submit" disabled={!answer.trim()}>
          Save
        </Button>
        <Button
          size="sm"
          type="button"
          variant="ghost"
          onClick={() => resolve.mutate({ id: q.id, status: 'dismissed' }, { onError: onErr })}
        >
          Dismiss
        </Button>
      </form>
    </div>
  );
}

function AnswerForm({ a, onClose }: { a: Answer | null; onClose: () => void }) {
  const save = useCommandMutation('upsert_job_answer');
  const [question, setQuestion] = useState(a?.question ?? '');
  const [answer, setAnswer] = useState(a?.answer ?? '');
  const [category, setCategory] = useState(a?.category ?? 'other');
  const [source, setSource] = useState(a?.source ?? 'owner');
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(
          { ...(a ? { id: a.id } : {}), question, answer, category, source, confirmed: true },
          { onSuccess: () => onClose(), onError: onErr },
        );
      }}
    >
      <DialogHeader>
        <DialogTitle>{a ? 'Edit answer' : 'New answer'}</DialogTitle>
      </DialogHeader>
      <Field label="Question">
        <Input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          data-testid="answer-question"
          autoFocus
        />
      </Field>
      <Field label="Answer">
        <Textarea
          value={answer}
          onChange={(e) => setAnswer(e.target.value)}
          rows={3}
          data-testid="answer-text"
        />
      </Field>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Category">
          <NativeSelect className="h-9" value={category} onChange={(e) => setCategory(e.target.value)}>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c.replace(/_/g, ' ')}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Source" hint="Where the answer comes from">
          <Input value={source} onChange={(e) => setSource(e.target.value)} />
        </Field>
      </div>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={!question.trim() || !answer.trim() || !source.trim()}
          data-testid="answer-save"
        >
          Save (confirmed today)
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Missing-info questions + the answer bank with last-confirmed dates (brief §3). */
export function Answers() {
  const tz = useTimezone();
  const questions = useProfileQuestions();
  const answers = useJobAnswers();
  const confirm = useCommandMutation('confirm_job_answer');
  const remove = useCommandMutation('delete_job_answer');
  const [editing, setEditing] = useState<Answer | 'new' | null>(null);
  const [now] = useState(() => Date.now());
  const stale = (iso: string | null) => !iso || now - Date.parse(iso) > 90 * 86_400_000;
  return (
    <div className="flex flex-col gap-4">
      <Section
        title="Missing information"
        count={questions.data?.length ?? 0}
        tone="attention"
        testId="profile-questions"
      >
        {questions.data?.length ? (
          questions.data.map((q) => <QuestionRow key={q.id} q={q} />)
        ) : (
          <Empty>No open questions. Agents ask here when a fact or answer is missing.</Empty>
        )}
      </Section>
      <Section
        title="Answer bank"
        count={answers.data?.length ?? 0}
        testId="answer-bank"
        action={
          <Button size="xs" variant="secondary" onClick={() => setEditing('new')} data-testid="answer-new">
            <Plus /> Answer
          </Button>
        }
      >
        {answers.data?.length ? (
          <table className="w-full table-fixed text-left text-[13px] max-sm:block">
            <thead className="border-b text-xs text-muted-foreground max-sm:hidden">
              <tr>
                <th className="w-[32%] px-4 py-2 font-medium">Question</th>
                <th className="px-3 py-2 font-medium">Answer</th>
                <th className="w-40 px-3 py-2 font-medium">Last confirmed</th>
                <th className="w-24 px-3 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border max-sm:block">
              {answers.data.map((a) => (
                <tr
                  key={a.id}
                  data-testid="answer-row"
                  className="max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:gap-x-2 max-sm:gap-y-1.5 max-sm:px-4 max-sm:py-3"
                >
                  <td className="px-4 py-2 align-top max-sm:block max-sm:p-0 max-sm:font-medium">
                    <span className="block">{a.question}</span>
                    <span className="text-[11px] text-faint-foreground">{a.category.replace(/_/g, ' ')}</span>
                  </td>
                  <td className="px-3 py-2 align-top whitespace-pre-wrap max-sm:col-span-2 max-sm:row-start-2 max-sm:block max-sm:p-0">
                    {a.answer}
                    <span className="block text-[11px] text-faint-foreground">Source: {a.source}</span>
                  </td>
                  <td className="px-3 py-2 align-top max-sm:col-span-2 max-sm:row-start-3 max-sm:block max-sm:p-0 max-sm:text-xs">
                    <span className={stale(a.lastConfirmedAt) ? 'text-warning' : 'text-muted-foreground'}>
                      {a.lastConfirmedAt ? dateLabel(a.lastConfirmedAt, tz) : 'Never'}
                    </span>
                    <Button
                      size="xs"
                      variant="ghost"
                      className="ml-1"
                      onClick={() =>
                        confirm.mutate(
                          { id: a.id },
                          { onSuccess: () => toast('Confirmed today'), onError: onErr },
                        )
                      }
                    >
                      <BadgeCheck /> Still true
                    </Button>
                  </td>
                  <td className="px-2 py-2 align-top max-sm:col-start-2 max-sm:row-start-1 max-sm:block max-sm:p-0">
                    <div className="flex justify-end gap-1">
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        aria-label="Edit answer"
                        onClick={() => setEditing(a)}
                      >
                        <Pencil />
                      </Button>
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        aria-label="Delete answer"
                        onClick={() => remove.mutate({ id: a.id }, { onError: onErr })}
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty>
            Save recurring answers once: notice period, work authorization, relocation, expected pay…
          </Empty>
        )}
      </Section>
      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="sm:max-w-lg" data-testid="answer-form">
          {editing ? (
            <AnswerForm a={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
