// The ONE place the app logo is drawn (plan.md §8 #7).
//
// For now the logo is a bold text wordmark, "Nansit", drawn as an inline SVG so
// it follows the theme (fill = currentColor). To swap in a real logo later,
// replace the <svg> below (and the matching public/icon*.svg / favicon.svg);
// nothing else in the app should need to change.

type LogoProps = {
  /** Rendered height in px. Width scales with the wordmark. */
  height?: number;
  className?: string;
};

export function Logo({ height = 28, className = '' }: LogoProps) {
  return (
    <svg
      role="img"
      aria-label="Nansit"
      viewBox="0 0 168 64"
      height={height}
      className={className}
      xmlns="http://www.w3.org/2000/svg"
    >
      <title>Nansit</title>
      <text
        x="2"
        y="50"
        // Force an exact width so the wordmark fills the viewBox on any system font.
        textLength="164"
        lengthAdjust="spacingAndGlyphs"
        fill="currentColor"
        fontFamily="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
        fontSize="56"
        fontWeight="900"
        letterSpacing="-2"
      >
        Nansit
      </text>
    </svg>
  );
}
