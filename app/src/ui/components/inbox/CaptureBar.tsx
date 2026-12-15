import { useRef, useState } from 'react';
import { ArrowUp, ImagePlus, Mic, Paperclip } from 'lucide-react';
import { Button } from '../ui/button';
import { Kbd } from '../ui/kbd';
import { cn } from '../../lib/utils';
import { VoiceRecorder } from './VoiceRecorder';

export const ACCEPTED_FILES =
  'audio/mp4,audio/x-m4a,audio/mpeg,audio/wav,audio/webm,image/png,image/jpeg,image/heic,.m4a,.heic,.pdf,.txt,.md';

export interface CaptureBarProps {
  onSubmitText: (text: string) => void;
  /** Files from the picker, drag & drop or a pasted image. */
  onAddFiles: (files: File[]) => void;
  onRecorded: (blob: Blob, durationSec: number) => void;
  /** Render the recorder open (controlled by hotkey). */
  recording?: boolean;
  onRecordingChange?: (recording: boolean) => void;
  className?: string;
}

/** Big capture input at the top of Inbox: type/paste, record, add file, drop or paste an image. */
export function CaptureBar({
  onSubmitText,
  onAddFiles,
  onRecorded,
  recording: recordingProp,
  onRecordingChange,
  className,
}: CaptureBarProps) {
  const [text, setText] = useState('');
  const [dragging, setDragging] = useState(false);
  const [recordingState, setRecordingState] = useState(false);
  const recording = recordingProp ?? recordingState;
  const setRecording = (v: boolean) => {
    setRecordingState(v);
    onRecordingChange?.(v);
  };
  const fileInput = useRef<HTMLInputElement>(null);

  const submit = () => {
    const t = text.trim();
    if (!t) return;
    onSubmitText(t);
    setText('');
  };

  return (
    <div
      className={cn(
        'relative rounded-xl border border-border bg-surface shadow-card transition-colors focus-within:border-border-strong',
        dragging && 'border-dashed border-ring bg-ring/5',
        className,
      )}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        const files = [...e.dataTransfer.files];
        if (files.length) onAddFiles(files);
      }}
    >
      <label htmlFor="ani-capture" className="sr-only">
        Capture to inbox
      </label>
      <textarea
        id="ani-capture"
        data-testid="inbox-input"
        rows={2}
        value={text}
        placeholder="Type or paste… tasks, ideas, a messy brain dump. Drop or paste a screenshot."
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            submit();
          }
        }}
        onPaste={(e) => {
          const images = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'));
          if (images.length) {
            e.preventDefault();
            onAddFiles(images);
          }
        }}
        className="block w-full resize-none bg-transparent px-4 pt-3.5 pb-1 text-[15px] leading-relaxed outline-none placeholder:text-faint-foreground pointer-coarse:text-base"
      />
      {recording ? (
        <div className="px-3 pb-3">
          <VoiceRecorder
            autoStart
            onComplete={(blob, d) => {
              onRecorded(blob, d);
              setRecording(false);
            }}
            onCancel={() => setRecording(false)}
          />
        </div>
      ) : (
        <div className="flex items-center gap-1.5 px-3 pb-2.5">
          <Button
            size="sm"
            variant="ghost"
            data-testid="inbox-record"
            onClick={() => setRecording(true)}
            aria-keyshortcuts="Alt+Meta+R"
          >
            <Mic /> Record
          </Button>
          <Button
            size="sm"
            variant="ghost"
            data-testid="inbox-add-file"
            onClick={() => fileInput.current?.click()}
          >
            <Paperclip /> Add file
          </Button>
          <span className="ml-1 hidden items-center gap-1 text-xs text-faint-foreground sm:flex">
            <ImagePlus className="size-3.5" aria-hidden /> or drop / paste an image
          </span>
          <div className="ml-auto flex items-center gap-2">
            <Kbd keys={['⌘', '↩']} className="hidden sm:inline-flex" />
            <Button
              size="icon-sm"
              aria-label="Add to inbox"
              data-testid="inbox-submit"
              disabled={!text.trim()}
              onClick={submit}
            >
              <ArrowUp />
            </Button>
          </div>
        </div>
      )}
      <input
        ref={fileInput}
        data-testid="inbox-file-input"
        type="file"
        multiple
        accept={ACCEPTED_FILES}
        className="hidden"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          if (files.length) onAddFiles(files);
          e.target.value = '';
        }}
      />
      {dragging && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-xl text-sm font-medium text-foreground">
          Drop to add to inbox
        </div>
      )}
    </div>
  );
}
