import { ChevronLeft } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';

/**
 * "Back": returns to the previous screen when there is one in this app
 * (keeping its scroll and search), otherwise goes to `fallback` (e.g. a link
 * opened directly).
 */
export function BackLink({ fallback, label }: { fallback: string; label: string }) {
  const navigate = useNavigate();
  const location = useLocation();
  const hasHistory = location.key !== 'default';
  return (
    <button
      type="button"
      onClick={() => (hasHistory ? navigate(-1) : navigate(fallback))}
      className="-ml-2 mb-2 inline-flex items-center gap-0.5 rounded-lg px-2 py-1 text-sm text-ink-500 hover:bg-ink-100 dark:text-ink-400 dark:hover:bg-ink-800"
    >
      <ChevronLeft size={16} />
      {label}
    </button>
  );
}
