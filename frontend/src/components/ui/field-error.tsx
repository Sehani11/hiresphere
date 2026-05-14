import { FieldError as RHFFieldError } from 'react-hook-form';

export function FieldError({ error }: { error?: RHFFieldError }) {
  if (!error?.message) return null;
  return <p className="text-xs text-red-500 mt-1">{error.message}</p>;
}
