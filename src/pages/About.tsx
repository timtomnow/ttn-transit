import { Logo } from '@/components/layout/Logo';
import { PageHeader } from '@/components/ui/PageHeader';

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
        <p className="font-medium">Not affiliated with or endorsed by BC Transit.</p>
      </div>
      <p className="text-xs text-ink-500 dark:text-ink-400">Version {__APP_VERSION__}</p>
    </div>
  );
}
