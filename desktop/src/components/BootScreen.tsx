import markUrl from "../assets/brand/mark.svg";
import appIconDarkUrl from "../assets/brand/app-icon-dark.svg";

/** The window before the first mail snapshot. The mark stands in for the empty inbox. */
export function BootScreen() {
  return (
    <main className="boot-screen" role="status" aria-live="polite" aria-label="Loading">
      <div className="boot-mark">
        <img className="boot-mark-img is-light" src={markUrl} width={76} height={76} alt="" />
        <img className="boot-mark-img is-dark" src={appIconDarkUrl} width={76} height={76} alt="" />
      </div>
      <div className="boot-bar" aria-hidden>
        <span />
      </div>
    </main>
  );
}
