import { LoaderCircle, LocateFixed } from 'lucide-react';
import type { GeoStatus } from '@/hooks/useGeolocation';

/** "Stops near me": asks for the location when tapped (never before). */
export function NearMeButton({
  status,
  onClick,
  className = 'btn-secondary',
  label = 'Stops near me',
}: {
  status: GeoStatus;
  onClick: () => void;
  className?: string;
  label?: string;
}) {
  const locating = status === 'locating';
  return (
    <button type="button" className={className} onClick={onClick} disabled={locating}>
      {locating ? <LoaderCircle size={16} className="animate-spin" aria-hidden /> : <LocateFixed size={16} aria-hidden />}
      {locating ? 'Finding you…' : label}
    </button>
  );
}

/** Why "near me" didn't work, in plain words (nothing for idle/locating/ok). */
export function GeoMessage({ status }: { status: GeoStatus }) {
  const text =
    status === 'denied'
      ? 'Location is turned off for Nansit. Allow it in your browser or phone settings, or search for a place instead.'
      : status === 'unavailable'
        ? 'This device can’t tell where you are right now. Search for a place instead.'
        : status === 'error'
          ? 'Finding your location took too long. Try again, or search for a place instead.'
          : '';
  return text ? (
    <p role="status" className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
      {text}
    </p>
  ) : null;
}
