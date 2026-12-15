import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../lib/utils';

export const buttonVariants = cva(
  'inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md text-sm font-medium transition-[color,background-color,border-color,box-shadow,opacity] outline-none select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none disabled:pointer-events-none disabled:opacity-45 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*="size-"])]:size-4',
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:bg-primary/88 shadow-card',
        secondary: 'bg-secondary text-secondary-foreground hover:bg-surface-3 border border-border',
        outline: 'border border-border-strong/70 bg-transparent text-foreground hover:bg-accent',
        ghost: 'text-muted-foreground hover:bg-accent hover:text-foreground',
        destructive: 'bg-danger/12 text-danger hover:bg-danger/20 border border-danger/25',
        ai: 'bg-ai-soft text-ai hover:bg-ai/18 border border-ai/25',
        link: 'text-foreground underline-offset-4 hover:underline px-0 h-auto',
      },
      size: {
        default: 'h-9 px-3.5',
        // Touch screens (the web version on a phone) get taller hit areas for the small sizes.
        sm: 'h-8 px-2.5 text-[13px] pointer-coarse:h-9',
        xs: 'h-6 rounded-sm px-2 text-xs gap-1 [&_svg:not([class*="size-"])]:size-3.5 pointer-coarse:h-8 pointer-coarse:px-2.5',
        lg: 'h-10 px-5',
        icon: 'size-9',
        'icon-sm': 'size-8 pointer-coarse:size-9',
        'icon-xs': 'size-6 rounded-sm [&_svg:not([class*="size-"])]:size-3.5 pointer-coarse:size-8',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, type, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp
        ref={ref}
        type={asChild ? undefined : (type ?? 'button')}
        className={cn(buttonVariants({ variant, size }), className)}
        {...props}
      />
    );
  },
);
Button.displayName = 'Button';
