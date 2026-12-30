import React, { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { RefreshCw, X } from 'lucide-react';

export default function PWAUpdateBar() {
  const location = useLocation();
  const [needRefresh, setNeedRefresh] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const updateSWRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null);

  useEffect(() => {
    if (!import.meta.env.PROD) return;

    let cancelled = false;
    import('virtual:pwa-register')
      .then(({ registerSW }) => {
        if (cancelled) return;
        const updateSW = registerSW({
          immediate: true,
          onNeedRefresh() {
            if (!cancelled) {
              setNeedRefresh(true);
              setDismissed(false);
            }
          },
        });
        updateSWRef.current = updateSW;
      })
      .catch(() => {
        // Ignore registration errors (e.g., unsupported browsers or blocked storage)
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const isScoringPage = location.pathname.startsWith('/scoring/');
  if (!needRefresh || dismissed || isScoringPage) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 z-[95] flex items-center gap-3 px-4 py-2.5 rounded-xl bg-bg-secondary border border-border-strong shadow-xl max-w-[calc(100vw-2rem)]"
    >
      <span className="text-sm font-medium text-text-primary whitespace-nowrap">
        New version ready
      </span>
      <button
        type="button"
        onClick={() => updateSWRef.current?.(true)}
        className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand hover:bg-brand-hover text-black text-xs font-semibold transition-colors whitespace-nowrap"
      >
        <RefreshCw size={13} aria-hidden="true" />
        Refresh
      </button>
      <button
        type="button"
        onClick={() => setDismissed(true)}
        aria-label="Dismiss update notification"
        className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-text-dim hover:text-text-primary hover:bg-bg-surface transition-colors shrink-0"
      >
        <X size={15} aria-hidden="true" />
      </button>
    </div>
  );
}
