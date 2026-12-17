import { Link } from 'react-router-dom';
import { Logo } from '@/components/layout/Logo';
import { PageHeader } from '@/components/ui/PageHeader';
import { useDataMeta } from '@/data/hooks';
import { formatYmd } from '@/lib/time';
import { OSM_ATTRIBUTION } from '@/lib/map/styles';

function ScheduleDataInfo() {
  const { data: meta, error } = useDataMeta();
  if (error) {
    return <p className="text-sm text-red-600 dark:text-red-400">Schedule data unavailable: {error.message}</p>;
  }
  if (!meta) return null;
  return (
    <div className="card space-y-1 p-4 text-sm">
      <p className="font-medium">Schedule data</p>
      <p className="text-ink-600 dark:text-ink-400">
        Covers {formatYmd(meta.feedStart)} – {formatYmd(meta.feedEnd)} · {meta.counts.routes} routes ·{' '}
        {meta.counts.stops} stops
      </p>
      <p className="text-xs text-ink-500 dark:text-ink-400">
        Updated {new Date(meta.builtAt).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' })}
        {meta.source === 'sample' && ' · sample data'}
      </p>
    </div>
  );
}

export function About() {
  return (
    <div className="space-y-6">
      <PageHeader title="About" />
      <Logo height={40} />
      <div className="card space-y-3 p-4 text-sm leading-relaxed">
        <p>
          Nansit is a free personal project for riding the bus in Nanaimo (Regional District of
          Nanaimo Transit System).
        </p>
        <p>
          Transit data provided by <strong>BC Transit</strong> under the{' '}
          <a
            className="text-accent underline"
            href="https://www.bctransit.com/open-data/terms-of-use/"
            target="_blank"
            rel="noreferrer"
          >
            BC Transit Open Data Terms of Use
          </a>
          . The data is provided “as is” and may not reflect real-time conditions.
        </p>
        <p>
          Maps: {OSM_ATTRIBUTION} (
          <a className="text-accent underline" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
            licence
          </a>
          ). Map tiles from{' '}
          <a className="text-accent underline" href="https://openfreemap.org" target="_blank" rel="noreferrer">
            OpenFreeMap
          </a>
          .
        </p>
        <p className="font-medium">Not affiliated with or endorsed by BC Transit.</p>
      </div>
      <ScheduleDataInfo />
      <div className="card space-y-2 p-4 text-sm leading-relaxed">
        <p className="font-medium">Privacy</p>
        <p className="text-ink-600 dark:text-ink-400">
          Nansit counts a few things anonymously to learn what’s useful: app opens and daily/weekly/monthly use,
          guest vs logged in, trips created, edited, deleted and opened, the create-trip steps, which routes are
          viewed or used in trips (routes only, never stops), and map vs line view. Each count notes only the hour,
          the kind of device, installed or browser, and the app version. No IDs, no IP addresses, no stops, no
          location.
        </p>
        <p className="text-ink-600 dark:text-ink-400">
          Turn it off in{' '}
          <Link className="text-accent underline" to="/settings">
            Settings → Privacy
          </Link>
          . Full details in the{' '}
          <Link className="text-accent underline" to="/privacy">
            Privacy Policy
          </Link>
          .
        </p>
      </div>
      <p className="text-xs text-ink-500 dark:text-ink-400">Version {__APP_VERSION__}</p>
    </div>
  );
}
