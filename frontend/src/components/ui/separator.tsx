import * as React from 'react';
import { cn } from '@/lib/utils';

function Separator({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('h-px bg-slate-200 my-5', className)} {...props} />;
}

export { Separator };
