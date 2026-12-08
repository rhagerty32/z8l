import { parseSpreadsheet } from "./parse.ts";
import type { SheetParseResult } from "./model.ts";

/** Parses spreadsheets off the main thread. The viewer falls back to parsing inline if workers are unavailable. */

type Request = { id: number; bytes: ArrayBuffer; filename: string; mime: string | null };

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<Request>) => void) | null;
  postMessage: (message: { id: number; result: SheetParseResult }) => void;
};

scope.onmessage = (event) => {
  const { id, bytes, filename, mime } = event.data;
  void parseSpreadsheet(new Uint8Array(bytes), filename, mime).then(
    (result) => scope.postMessage({ id, result }),
    () =>
      scope.postMessage({
        id,
        result: { ok: false, error: { code: "corrupt", title: "Couldn’t read this spreadsheet", detail: "The file looks damaged or isn’t a spreadsheet. Download it to open it in another app." } },
      }),
  );
};
