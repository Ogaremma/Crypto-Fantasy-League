'use client';

import { useFormStatus } from 'react-dom';
import { cn } from '@/lib/utils';

export function SubmitButton({
  children,
  pendingLabel,
  className,
  variant = 'primary',
  disabled,
}: {
  children: React.ReactNode;
  pendingLabel?: string;
  className?: string;
  variant?: 'primary' | 'outline';
  disabled?: boolean;
}) {
  const { pending } = useFormStatus();

  return (
    <button
      type="submit"
      className={cn(variant === 'primary' ? 'btn-primary' : 'btn-outline', 'w-full', className)}
      disabled={pending || disabled}
    >
      {pending ? pendingLabel ?? 'Please wait…' : children}
    </button>
  );
}
