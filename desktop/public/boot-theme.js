/* Paint the saved theme before CSS and React, so launch never flashes the wrong canvas. */
(function () {
  var theme = "dark";
  try {
    var stored = localStorage.getItem("z8l-theme");
    if (stored === "light" || stored === "dark" || stored === "system") theme = stored;
  } catch (e) {}
  var root = document.documentElement;
  if (theme === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", theme);
  var light =
    theme === "light" ||
    (theme === "system" && window.matchMedia("(prefers-color-scheme: light)").matches);
  var bg = light ? "#F4F2ED" : "#09090A";
  root.style.background = bg;
  root.style.colorScheme = light ? "light" : "dark";
  if (document.body) document.body.style.background = bg;
})();
