// /terms and /privacy: plain-language, versioned by TERMS_VERSION (lib/legal).
// Keep these true to what the app actually does (plan.md §5.4). When either
// changes in substance, bump TERMS_VERSION so signed-in users re-accept.

import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader } from '@/components/ui/PageHeader';
import { BackLink } from '@/components/ui/BackLink';
import { CONTACT_EMAIL, TERMS_VERSION } from '@/lib/legal';
import { formatYmd } from '@/lib/time';

function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-4">
      <BackLink fallback="/settings" label="Back" />
      <PageHeader title={title} subtitle={`Version of ${formatYmd(TERMS_VERSION.replace(/-/g, ''))}`} />
      <div className="card space-y-5 p-5 text-sm leading-relaxed [&_h2]:text-base [&_h2]:font-semibold [&_li]:ml-5 [&_li]:list-disc [&_ul]:space-y-1">
        {children}
      </div>
    </div>
  );
}

const Contact = () => (
  <a className="text-accent underline" href={`mailto:${CONTACT_EMAIL}`}>
    {CONTACT_EMAIL}
  </a>
);

export function Privacy() {
  return (
    <LegalPage title="Privacy Policy">
      <p>
        Nansit is a free personal project. It’s built to collect as little as possible about you. This page says
        exactly what it stores, why, and who can see it.
      </p>

      <section className="space-y-2">
        <h2>Without an account (guest)</h2>
        <p>
          Your saved trips, favourite routes and settings are stored only on your device, in your browser’s
          storage. Nothing about you is sent to us (only the anonymous counts described below, which you can turn
          off).
        </p>
      </section>

      <section className="space-y-2">
        <h2>With an account</h2>
        <p>Creating an account is optional. It only adds syncing between your devices. We store:</p>
        <ul>
          <li>your email address (to log you in);</li>
          <li>
            your password, only as a scrambled one-way hash kept by our login provider. We never see or store
            your actual password;
          </li>
          <li>when you accepted these terms, and which version;</li>
          <li>
            whether you chose to get email updates, plus a record of each time you changed that choice (Canadian
            anti-spam law requires it);
          </li>
          <li>your saved trips (routes and bus stops), favourite routes, accent colour and refresh interval.</li>
        </ul>
        <p>
          We never ask for your name, phone number, photo or location. Which trip you opened last and your
          light/dark setting stay on your device.
        </p>
      </section>

      <section className="space-y-2">
        <h2>Who can see it</h2>
        <ul>
          <li>You.</li>
          <li>
            The app’s owner, who runs the database and can look at account details and saved trips there when
            needed to run the service or answer a request. The owner’s in-app admin page shows only totals (like
            “12 accounts”), never anyone’s email or trips. Nobody can see your password.
          </li>
          <li>
            Supabase, the service that hosts the accounts database and handles logins. They process it only to
            run the service.
          </li>
          <li>
            Google (Gmail), which delivers the login and sign-up emails. It sees your email address and the
            one-time code in that email, nothing else.
          </li>
        </ul>
        <p>We don’t sell or share your information, and there are no ads or third-party trackers.</p>
      </section>

      <section className="space-y-2">
        <h2>Other services the app talks to</h2>
        <ul>
          <li>
            GitHub Pages serves the app itself, and OpenFreeMap serves the map images. Like any website, they
            receive your IP address when your device downloads from them.
          </li>
          <li>
            Live bus data comes through our own small server on Cloudflare. It keeps no request logs, though
            Cloudflare, like any host, sees your IP address in order to deliver the data. The anonymous counts
            below go through the same server, which passes them on without your IP address.
          </li>
          <li>
            “Show my location” on a map and “Stops near me” use your device’s location only on the device, to
            draw the dot and to work out the closest stops. It’s never saved or sent anywhere.
          </li>
          <li>
            Searching for a place (“VIU”, a street) happens on your device: the place list is downloaded with the app
            and nothing you type is sent anywhere.
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2>Usage statistics</h2>
        <p>
          To learn what’s useful, Nansit counts a few things anonymously. These are counts only (like “route 5
          was viewed 12 times between 8 and 9 am”), with no record of who did what. Nansit counts:
        </p>
        <ul>
          <li>when the app is opened, and whether it was used on a given day, week or month;</li>
          <li>whether you use it as a guest or logged in;</li>
          <li>trips created, edited, deleted and opened, and the create-trip steps started and finished;</li>
          <li>which bus routes are viewed or used in trips (routes only, never stops);</li>
          <li>switching between the map and line views.</li>
        </ul>
        <p>
          Each count also notes the hour and day (BC time), the kind of device (iPhone/iPad, Android, computer or
          other), whether Nansit is installed or in a browser tab, and the app version. Counts from the owner’s
          own devices are marked as testing.
        </p>
        <p>
          There are no user, device or install IDs, no IP addresses, no stops, no location and nothing you type.
          To count a device only once a day, your device remembers what it already counted; that stays on the
          device. Turn counting off any time in Settings → Privacy. It’s off automatically if your browser sends
          a “do not track” or Global Privacy Control signal.
        </p>
      </section>

      <section className="space-y-2">
        <h2>Deleting your data</h2>
        <p>
          Settings → Account → <strong>Delete my account</strong> permanently deletes your account and everything
          stored with it, right away. Guest data can be removed by deleting your trips or clearing the app’s
          site data in your browser.
        </p>
      </section>

      <section className="space-y-2">
        <h2>Changes and contact</h2>
        <p>
          If this policy changes, signed-in users are asked to accept the new version. Questions or requests:{' '}
          <Contact />.
        </p>
      </section>
    </LegalPage>
  );
}

export function Terms() {
  return (
    <LegalPage title="Terms of Use">
      <p>
        Nansit is a free, personal project for riding the bus in Nanaimo. By using it, and especially by creating
        an account, you agree to these terms. The{' '}
        <Link className="text-accent underline" to="/privacy">
          Privacy Policy
        </Link>{' '}
        explains what’s stored about you.
      </p>

      <section className="space-y-2">
        <h2>Bus information</h2>
        <ul>
          <li>
            Schedules, live positions and alerts come from BC Transit’s open data, which is provided “as is”.
            Buses can be early, late, cancelled or detoured without the app knowing.
          </li>
          <li>Always allow extra time, and check official sources when it matters.</li>
          <li>Nansit is not affiliated with or endorsed by BC Transit.</li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2>No warranty</h2>
        <p>
          The app is provided free and “as is”, without any guarantee that it will be accurate, available or
          error-free. To the extent the law allows, the owner isn’t responsible for missed buses or any other loss
          from using it.
        </p>
      </section>

      <section className="space-y-2">
        <h2>Your account</h2>
        <ul>
          <li>Keep your password to yourself. You’re responsible for what happens in your account.</li>
          <li>
            Don’t misuse the app or its servers (for example, automated scraping or trying to reach other people’s
            data).
          </li>
          <li>
            The owner may suspend accounts that misuse the service, or shut the service down. You can delete your
            account at any time in Settings.
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2>Email</h2>
        <p>
          We send login codes and account emails when you ask for them. Other emails (occasional updates) are sent
          only if you opted in, and every one has a way to unsubscribe. You can change this any time in Settings.
        </p>
      </section>

      <section className="space-y-2">
        <h2>Changes and contact</h2>
        <p>
          If these terms change, signed-in users are asked to accept the new version. These terms are governed by
          the laws of British Columbia and Canada. Contact: <Contact />.
        </p>
      </section>
    </LegalPage>
  );
}
