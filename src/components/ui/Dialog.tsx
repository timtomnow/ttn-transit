import { useEffect, useId, useRef, type ReactNode } from 'react';

/** A centred modal card (bottom sheet on phones). `onClose` = Escape / tapping outside; omit it to force a choice. */
export function Dialog({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose?: () => void;
}) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
    if (!onClose) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center"
      style={{ paddingBottom: 'calc(var(--safe-bottom) + 1rem)' }}
      onClick={onClose}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        tabIndex={-1}
        className="card w-full max-w-md space-y-4 p-5 text-ink-900 shadow-xl outline-none dark:text-ink-50"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id={id} className="text-lg font-semibold">
          {title}
        </h2>
        {children}
      </div>
    </div>
  );
}
