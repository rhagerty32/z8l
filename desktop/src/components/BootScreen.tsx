/** The window before the first snapshot. Same canvas as the welcome screen, so launch does not jump. */
export function BootScreen() {
  return <main className="boot-screen" role="status" aria-live="polite" aria-label="Loading" />;
}
