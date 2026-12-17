// Versions and contact details shared by the sign-up form, the Terms / Privacy
// pages and the Settings About card. Bumping TERMS_VERSION asks every
// signed-in user to re-accept on their next visit (and is stored with their
// acceptance, plan.md §5.4).

/** Date of the current Terms of Use + Privacy Policy (YYYY-MM-DD). */
export const TERMS_VERSION = '2026-12-17'; // 2026-12-17: anonymous usage counts (Phase 10B)

/**
 * The email-updates checkbox, CASL-style: unchecked by default, separate from
 * the terms. Change `version` whenever the wording changes; each consent
 * record stores the version the person saw.
 */
export const EMAIL_OPT_IN = {
  version: '2026-12-16',
  text: 'Email me occasional updates about Nansit (unsubscribe any time)',
} as const;

/** Public contact address (the same one the app portfolio lists). */
export const CONTACT_EMAIL = 'timtomnow.github@gmail.com';
export const REPO_URL = 'https://github.com/timtomnow/ttn-transit';
export const PORTFOLIO_URL = 'https://timtomnow.github.io/app-portfolio/';
export const OWNER = 'timtomnow';

/** Minimum password length (also set in Supabase → Auth → Providers → Email). */
export const MIN_PASSWORD = 8;
