import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg text-sm font-semibold transition-all disabled:opacity-55 disabled:pointer-events-none active:scale-[0.97]',
  {
    variants: {
      variant: {
        default:
          'bg-gradient-to-br from-indigo-500 to-indigo-600 text-white shadow-[0_2px_8px_rgba(99,102,241,0.3)] hover:shadow-[0_4px_16px_rgba(99,102,241,0.45)] hover:-translate-y-px',
        destructive:
          'bg-red-500 text-white shadow-[0_2px_8px_rgba(239,68,68,0.3)] hover:-translate-y-px',
        outline:
          'border-[1.5px] border-indigo-500 bg-transparent text-indigo-600 hover:bg-indigo-500 hover:text-white hover:-translate-y-px',
        secondary:
          'bg-slate-500 text-white hover:bg-slate-600 hover:-translate-y-px',
        ghost:
          'bg-slate-50 text-slate-500 border border-slate-200 hover:bg-slate-200 hover:text-slate-800',
        success:
          'bg-emerald-500 text-white shadow-[0_2px_8px_rgba(16,185,129,0.3)] hover:-translate-y-px',
        link: 'text-indigo-600 underline-offset-4 hover:underline',
      },
      size: {
        default: 'px-5 py-2.5',
        sm: 'px-3.5 py-1.5 text-xs',
        lg: 'px-7 py-3 text-base',
        icon: 'h-9 w-9 p-0',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />
    );
  }
);
Button.displayName = 'Button';

export { Button, buttonVariants };
