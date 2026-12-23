/** Browser page shown after a loopback OAuth redirect. Self-contained: no app assets are available. */
export function authDonePage(title: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>z8l</title>
<style>
  :root {
    color-scheme: dark;
    --bg: #1f2124;
    --card: #2a2c30;
    --text: #f4f2ed;
    --muted: #9a9e96;
    --faint: #7c8078;
    --accent: #8dbe9f;
    --accent-soft: rgba(141, 190, 159, 0.18);
    --line: rgba(221, 224, 218, 0.12);
    --glow: rgba(141, 190, 159, 0.2);
    --shadow:
      inset 0 1px 0 rgb(244 242 237 / 0.06),
      0 1px 1px rgb(0 0 0 / 0.32),
      0 2px 4px rgb(0 0 0 / 0.26),
      0 8px 16px rgb(0 0 0 / 0.24),
      0 16px 32px rgb(0 0 0 / 0.22),
      0 32px 64px rgb(0 0 0 / 0.20);
  }
  @media (prefers-color-scheme: light) {
    :root {
      color-scheme: light;
      --bg: #f4f2ed;
      --card: #fbfaf7;
      --text: #1f2124;
      --muted: #62665f;
      --faint: #8a8e86;
      --accent: #3d7a59;
      --line: rgba(31, 33, 36, 0.1);
      --glow: rgba(61, 122, 89, 0.16);
      --shadow:
        inset 0 1px 0 rgb(255 255 255 / 0.72),
        0 1px 1px hsl(40 12% 18% / 0.06),
        0 2px 4px hsl(40 12% 18% / 0.06),
        0 8px 16px hsl(40 12% 18% / 0.07),
        0 16px 32px hsl(40 12% 18% / 0.08),
        0 32px 64px hsl(40 12% 18% / 0.08);
    }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    min-height: 100vh;
    display: grid;
    place-items: center;
    background:
      radial-gradient(ellipse 42rem 24rem at 50% 38%, var(--glow), transparent 70%),
      var(--bg);
    color: var(--text);
    font: 16px/1.45 "Geist Variable", ui-sans-serif, system-ui, sans-serif;
  }
  main {
    width: min(22rem, calc(100vw - 2.5rem));
    text-align: center;
    background: var(--card);
    border: 1px solid var(--line);
    border-radius: 18px;
    padding: 2.4rem 1.75rem 2rem;
    box-shadow: var(--shadow);
  }
  .mark {
    width: 72px;
    height: 64px;
    margin: 0 auto 1.15rem;
  }
  .mark svg { width: 100%; height: 100%; display: block; }
  .mark .on-light { display: none; }
  @media (prefers-color-scheme: light) {
    .mark .on-dark { display: none; }
    .mark .on-light { display: block; }
  }
  .brand {
    margin: 0;
    font-size: 22px;
    font-weight: 600;
    letter-spacing: -0.04em;
    text-transform: lowercase;
    color: var(--text);
  }
  h1 {
    margin: 0.4rem 0 0;
    font-size: 1.75rem;
    font-weight: 650;
    letter-spacing: -0.03em;
    line-height: 1.15;
  }
  p.lead {
    margin: 0.7rem auto 0;
    max-width: 16rem;
    color: var(--muted);
    font-size: 0.95rem;
  }
</style>
</head>
<body>
<main>
  <div class="mark" aria-hidden="true">
    <svg class="on-dark" viewBox="97.2 147.2 805.6 705.6">
      <path d="M 205 170 L 795 170 A 85 85 0 0 1 880 255 L 880 340 L 545.6 480.8 Q 549.87 368.16 550.62 340 L 205 340 A 85 85 0 0 1 120 255 L 120 255 A 85 85 0 0 1 205 170 Z" fill="#F4F2ED"/>
      <path d="M 795 830 L 205 830 A 85 85 0 0 1 120 745 L 120 660 L 454.4 519.2 Q 450.13 631.84 449.38 660 L 795 660 A 85 85 0 0 1 880 745 L 880 745 A 85 85 0 0 1 795 830 Z" fill="#8DBE9F"/>
    </svg>
    <svg class="on-light" viewBox="97.2 147.2 805.6 705.6">
      <path d="M 205 170 L 795 170 A 85 85 0 0 1 880 255 L 880 340 L 545.6 480.8 Q 549.87 368.16 550.62 340 L 205 340 A 85 85 0 0 1 120 255 L 120 255 A 85 85 0 0 1 205 170 Z" fill="#1F2124"/>
      <path d="M 795 830 L 205 830 A 85 85 0 0 1 120 745 L 120 660 L 454.4 519.2 Q 450.13 631.84 449.38 660 L 795 660 A 85 85 0 0 1 880 745 L 880 745 A 85 85 0 0 1 795 830 Z" fill="#3D7A59"/>
    </svg>
  </div>
  <p class="brand">z8l</p>
  <h1>${escapeHtml(title)}</h1>
  <p class="lead" id="lead">Returning to z8l…</p>
</main>
<script>
  (function () {
    var lead = document.getElementById("lead");
    function tryClose() {
      try { window.close(); } catch (err) {}
    }
    tryClose();
    setTimeout(tryClose, 80);
    setTimeout(function () {
      if (!window.closed && lead) lead.textContent = "You can close this tab and return to z8l.";
    }, 250);
  })();
</script>
</body>
</html>`;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => {
    switch (char) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&#39;";
    }
  });
}
