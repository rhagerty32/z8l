/**
 * Apple Intelligence glyph: the interlaced-loop flower/star mark,
 * drawn as a currentColor stroke so it sits beside lucide icons at
 * toolbar sizes. Used wherever an affordance is Apple Intelligence —
 * summary peek, composer draft reply — never lucide Sparkles.
 *
 * Geometry: a five-point loop traced in pentagram order with each
 * edge bowed outward and the vertices rounded (Chaikin), which gives
 * the woven crossings and central pentagon of the real mark.
 */
const APPLE_INTELLIGENCE_PATH =
  "M12.07 3.63C12.65 3.66 13.28 4.79 13.81 5.4C14.33 6 14.81 6.62 15.24 7.25C15.67 7.89 16.04 8.54 16.37 9.21"
  + "C16.69 9.88 16.97 10.57 17.19 11.27C17.41 11.97 17.59 12.69 17.71 13.43C17.83 14.16 17.91 14.91 17.93 15.68"
  + "C17.95 16.45 17.93 17.25 17.84 18.04C17.75 18.82 17.86 20.06 17.37 20.38C16.89 20.71 15.71 20.16 14.93 19.98"
  + "C14.15 19.8 13.4 19.58 12.68 19.32C11.96 19.05 11.27 18.75 10.62 18.39C9.96 18.04 9.33 17.65 8.74 17.21"
  + "C8.15 16.78 7.58 16.3 7.05 15.78C6.52 15.25 6.02 14.69 5.55 14.08C5.08 13.47 4.63 12.81 4.24 12.12"
  + "C3.86 11.43 3.04 10.5 3.24 9.95C3.44 9.4 4.71 9.16 5.45 8.84C6.19 8.53 6.92 8.26 7.66 8.05"
  + "C8.4 7.85 9.13 7.69 9.87 7.59C10.61 7.48 11.35 7.44 12.08 7.44C12.82 7.44 13.56 7.5 14.29 7.61"
  + "C15.03 7.72 15.77 7.89 16.51 8.1C17.24 8.32 18 8.58 18.72 8.91C19.43 9.24 20.65 9.52 20.81 10.08"
  + "C20.96 10.64 20.08 11.59 19.67 12.28C19.26 12.97 18.81 13.61 18.34 14.22C17.87 14.82 17.36 15.38 16.83 15.89"
  + "C16.29 16.41 15.72 16.88 15.13 17.31C14.53 17.74 13.9 18.13 13.24 18.47C12.57 18.82 11.88 19.12 11.16 19.38"
  + "C10.43 19.63 9.67 19.86 8.89 20.02C8.12 20.17 6.97 20.66 6.51 20.3C6.06 19.94 6.22 18.65 6.14 17.86"
  + "C6.07 17.06 6.05 16.27 6.08 15.51C6.11 14.74 6.19 13.99 6.32 13.26C6.45 12.53 6.63 11.81 6.86 11.11"
  + "C7.09 10.41 7.37 9.73 7.71 9.06C8.04 8.4 8.42 7.75 8.86 7.11C9.29 6.48 9.78 5.84 10.31 5.26"
  + "C10.85 4.68 11.49 3.61 12.07 3.63Z";

export function AppleIntelligenceIcon({
  size = 15,
  strokeWidth = 1.9,
  className,
}: {
  size?: number;
  strokeWidth?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <path d={APPLE_INTELLIGENCE_PATH} />
    </svg>
  );
}
