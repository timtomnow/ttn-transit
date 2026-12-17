// The ONE place the app logo is drawn (plan.md §8 #7).
//
// The logo is the bold "NANsit" wordmark (Phase 11), drawn as outlines from
// Inter Black (SIL OFL) so it looks identical on every device, and filled with
// currentColor so it follows the theme. The app's NAME is still "Nansit"
// everywhere else. To swap in a real logo later, replace the <path> below and
// public/icon*.svg, *.png and favicon.*; nothing else should need to change.

type LogoProps = {
  /** Rendered height in px. Width scales with the wordmark. */
  height?: number;
  className?: string;
};

const W = 190.7;
const H = 44.3;
/** Space above and below, so `height` matches the old text wordmark's visual size. */
const PAD = 12;
const D = 'M11.4 43.8L0 43.8L0 3L12 3L21.7 19Q23 21.1 24.1 23.2Q25.2 25.2 26.2 27.7Q26.7 28.8 27.1 30.1Q27.1 29.3 27 28.4Q26.8 25.5 26.6 22.7Q26.5 19.9 26.5 17.9L26.5 3L37.8 3L37.8 43.8L25.8 43.8L16.8 28.9Q15.2 26.3 14.1 24.1Q12.9 21.9 11.8 19.5Q11.3 18.3 10.7 17Q10.8 18.2 10.9 19.5Q11.1 22.3 11.3 24.8Q11.4 27.2 11.4 28.9L11.4 43.8M52.4 43.8L40 43.8L53.3 3L68.3 3L82 43.8L69.5 43.8L67.2 35.9L54.6 35.9L52.4 43.8M57 27.7L64.7 27.7Q63.2 22.7 61.9 17.3Q61.3 14.6 60.7 12Q60.1 14.6 59.6 17.3Q58.4 22.7 57 27.7M95.6 43.8L84.2 43.8L84.2 3L96.3 3L106 19Q107.2 21.1 108.3 23.2Q109.4 25.2 110.5 27.7Q110.9 28.8 111.4 30.1Q111.3 29.3 111.3 28.4Q111 25.5 110.9 22.7Q110.7 19.9 110.7 17.9L110.7 3L122.1 3L122.1 43.8L110.1 43.8L101 28.9Q99.5 26.3 98.3 24.1Q97.2 21.9 96.1 19.5Q95.6 18.3 95 17Q95.1 18.2 95.2 19.5Q95.4 22.3 95.5 24.8Q95.6 27.2 95.6 28.9L95.6 43.8M139.5 44.3Q135.3 44.3 132.1 43.1Q128.9 41.9 127 39.8Q125 37.6 124.5 34.6L134.6 33.1Q135.2 34.9 136.4 35.9Q137.6 36.9 140 36.9Q141.6 36.9 142.5 36.4Q143.4 35.9 143.4 34.9Q143.4 34.1 142.5 33.6Q141.7 33 139.9 32.7L134.5 31.7Q129.8 30.9 127.5 28.6Q125.2 26.4 125.2 22.8Q125.2 19.6 126.9 17.3Q128.6 15.1 131.7 14Q134.9 12.8 139.3 12.8Q143.3 12.8 146.4 13.8Q149.4 14.9 151.2 16.9Q153.1 18.8 153.6 21.6L143.9 23Q143.5 21.5 142.3 20.8Q141.1 20.1 139.5 20.1Q138.1 20.1 137.1 20.6Q136.1 21.1 136.1 22.1Q136.1 22.8 136.7 23.4Q137.3 24 139 24.3L145.2 25.4Q149.9 26.2 152.2 28.2Q154.5 30.2 154.5 33.6Q154.5 36.9 152.6 39.3Q150.6 41.7 147.2 43Q143.8 44.3 139.5 44.3M168.1 43.8L157.1 43.8L157.1 13.2L168.1 13.2L168.1 43.8M162.5 10.1Q160.3 10.1 158.7 8.6Q157.1 7.1 157.1 5Q157.1 2.9 158.7 1.5Q160.3 0 162.5 0Q164.8 0 166.4 1.5Q168 2.9 168 5Q168 7.1 166.4 8.6Q164.8 10.1 162.5 10.1M184.6 13.2L189.8 13.2L189.8 21.2L184.6 21.2L184.6 33.9Q184.6 34.9 185.1 35.4Q185.6 35.8 186.7 35.8Q187.2 35.8 188.1 35.7Q189 35.6 189.3 35.5L190.7 43.3Q188.8 43.9 187.1 44Q185.4 44.2 184 44.2Q178.8 44.2 176.2 41.9Q173.6 39.5 173.6 34.9L173.6 21.2L169.7 21.2L169.7 13.2L173.6 13.2L173.6 5.9L184.6 5.9';

export function Logo({ height = 28, className = '' }: LogoProps) {
  return (
    <svg
      role="img"
      aria-label="Nansit"
      viewBox={`0 ${-PAD} ${W} ${H + 2 * PAD}`}
      height={height}
      className={className}
      xmlns="http://www.w3.org/2000/svg"
    >
      <title>Nansit</title>
      <path d={D} fill="currentColor" />
    </svg>
  );
}
