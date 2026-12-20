// Text normalising for place search. Pure.
//
// "Bowen Road", "bowen rd" and "BOWEN RD." all become "bowen rd"; accents,
// apostrophes and punctuation go ("Tim Horton's" → "tim hortons").

/** Long street words → the short form used for matching (both sides get it). */
const ABBREVIATIONS: Record<string, string> = {
  road: 'rd',
  street: 'st',
  avenue: 'ave',
  av: 'ave',
  drive: 'dr',
  crescent: 'cres',
  cr: 'cres',
  place: 'pl',
  boulevard: 'blvd',
  highway: 'hwy',
  parkway: 'pkwy',
  court: 'ct',
  lane: 'ln',
  terrace: 'terr',
  trail: 'trl',
  way: 'way',
  north: 'n',
  south: 's',
  east: 'e',
  west: 'w',
  saint: 'st',
  mount: 'mt',
  and: '&',
  first: '1st',
  second: '2nd',
  third: '3rd',
  fourth: '4th',
  fifth: '5th',
  sixth: '6th',
  seventh: '7th',
  eighth: '8th',
  ninth: '9th',
  tenth: '10th',
};

/** Lowercase, no accents, no punctuation, street words shortened: the tokens of `s`. */
export function tokens(s: string): string[] {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’`]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map((t) => ABBREVIATIONS[t] ?? t);
}

/** tokens(s) joined by spaces: a comparable key. */
export const normKey = (s: string): string => tokens(s).join(' ');
