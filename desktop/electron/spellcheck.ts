import { app, Menu, type BrowserWindow, type Session } from "electron";

export function enableSpellcheck(session: Session): void {
  session.setSpellCheckerEnabled(true);
  applyLanguages(session);
  session.on("spellcheck-dictionary-download-success", () => applyLanguages(session));
  session.on("spellcheck-dictionary-initialized", () => applyLanguages(session));
}

export function attachEditableContextMenu(win: BrowserWindow): void {
  win.webContents.on("context-menu", (_event, params) => {
    if (!params.isEditable) return;

    const template: Electron.MenuItemConstructorOptions[] = [];
    for (const suggestion of params.dictionarySuggestions) {
      template.push({
        label: suggestion,
        click: () => win.webContents.replaceMisspelling(suggestion),
      });
    }
    if (params.misspelledWord) {
      if (template.length > 0) template.push({ type: "separator" });
      template.push({
        label: process.platform === "darwin" ? "Learn Spelling" : "Add to dictionary",
        click: () => win.webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord),
      });
      template.push({ type: "separator" });
    }

    template.push(
      { role: "cut", enabled: params.editFlags.canCut },
      { role: "copy", enabled: params.editFlags.canCopy },
      { role: "paste", enabled: params.editFlags.canPaste },
      { role: "selectAll", enabled: params.editFlags.canSelectAll },
    );
    Menu.buildFromTemplate(template).popup({ window: win });
  });
}

function applyLanguages(session: Session): void {
  const langs = pickLanguages(session.availableSpellCheckerLanguages);
  if (langs.length === 0) return;
  try {
    session.setSpellCheckerLanguages(langs);
  } catch {
    /* dictionary not ready yet */
  }
}

function pickLanguages(available: string[]): string[] {
  if (available.length === 0) return [];
  const locale = app.getLocale().replaceAll("_", "-");
  const candidates = [locale, locale.split("-")[0] ?? "", "en-US", "en"];
  const picked: string[] = [];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const lower = candidate.toLowerCase();
    const match =
      available.find((lang) => lang.toLowerCase() === lower) ??
      available.find((lang) => lang.toLowerCase().startsWith(`${lower}-`));
    if (match && !picked.includes(match)) picked.push(match);
  }
  return picked.slice(0, 3);
}
