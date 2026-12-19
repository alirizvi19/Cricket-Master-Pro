import { Loader2 } from 'lucide-react';

export default function Loading({ label = 'Loading...' }: { label?: string }) {
  return (
    <div
      className="min-h-[40vh] flex flex-col items-center justify-center gap-3 px-4"
      role="status"
      aria-live="polite"
    >
      <Loader2 className="w-7 h-7 text-brand animate-spin" aria-hidden="true" />
      <span className="text-sm text-text-dim">{label}</span>
    </div>
  );
}
