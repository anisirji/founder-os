import * as React from 'react';
import { cn } from '../../lib/utils';

/** `pointer-coarse:text-base`: 16px text on touch screens, so iOS Safari does not zoom the page on focus. */
export const inputClass =
  'flex h-9 w-full min-w-0 rounded-md border border-input bg-surface px-3 text-sm text-foreground placeholder:text-faint-foreground transition-colors outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none disabled:opacity-50 aria-[invalid=true]:border-danger pointer-coarse:text-base';

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => <input ref={ref} className={cn(inputClass, className)} {...props} />,
);
Input.displayName = 'Input';

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <textarea
    ref={ref}
    className={cn(inputClass, 'h-auto min-h-16 py-2 leading-relaxed', className)}
    {...props}
  />
));
Textarea.displayName = 'Textarea';
