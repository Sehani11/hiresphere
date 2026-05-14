import * as React from 'react';
import { cn } from '@/lib/utils';

interface AlertProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: 'default' | 'destructive' | 'success' | 'info';
}

const variantClasses = {
  default: 'bg-slate-50 border-slate-300 text-slate-700',
  destructive: 'bg-red-50 border-red-500 text-red-700',
  success: 'bg-emerald-50 border-emerald-500 text-emerald-700',
  info: 'bg-blue-50 border-blue-500 text-blue-700',
};

function Alert({ className, variant = 'default', children, ...props }: AlertProps) {
  return (
    <div
      className={cn(
        'flex items-start gap-2 rounded-lg border-l-4 px-4 py-3 text-sm mb-4',
        variantClasses[variant],
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}

const AlertDescription = React.forwardRef<HTMLParagraphElement, React.HTMLAttributes<HTMLParagraphElement>>(
  ({ className, ...props }, ref) => (
    <p ref={ref} className={cn('text-sm', className)} {...props} />
  )
);
AlertDescription.displayName = 'AlertDescription';

export { Alert, AlertDescription };
