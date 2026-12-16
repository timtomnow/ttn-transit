import { useEffect } from 'react';

/** "Trip deleted · Undo", above the phone's tab bar. Disappears after a few seconds. */
export function UndoToast({
  message,
  onUndo,
  onDismiss,
  ms = 8000,
}: {
  message: string;
  onUndo: () => void;
  onDismiss: () => void;
  ms?: number;
}) {
  useEffect(() => {
    const t = setTimeout(onDismiss, ms);
    return () => clearTimeout(t);
  }, [onDismiss, ms]);
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(84px+var(--safe-bottom))] z-40 flex justify-center px-4 md:bottom-6">
      <div
        role="status"
        className="pointer-events-auto flex items-center gap-4 rounded-xl bg-ink-900 px-4 py-3 text-sm text-white shadow-lg dark:bg-ink-100 dark:text-ink-900"
      >
        <span>{message}</span>
        <button type="button" className="font-semibold text-accent" onClick={onUndo}>
          Undo
        </button>
      </div>
    </div>
  );
}
