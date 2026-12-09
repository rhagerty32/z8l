import assert from "node:assert/strict";
import test from "node:test";

const store = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  value: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => store.clear(),
  },
});

const lib = await import("./signatureLibrary.ts");
const legacy = await import("./mailSignature.ts");
const { loadLibrary, LIBRARY_KEY } = await import("./signatureStore.ts");
const {
  addSignature,
  assignmentFor,
  blocksFromHtml,
  compileSignature,
  emptyLibrary,
  formatPhone,
  linesOf,
  makeBlock,
  migrateLegacy,
  newSignature,
  prettyHtml,
  removeSignature,
  setAssignment,
  signatureFor,
  signedBody,
  templateBlocks,
  usageLabel,
  usageOf,
  usageSentence,
  cleanLibrary,
} = lib;

const jordan = { name: "Jordan Ellis", email: "jordan@ellisdesign.co", title: "Founder", company: "Ellis Design", phone: "801 555 0142", website: "https://ellisdesign.co" };

function work() {
  return newSignature("Work", templateBlocks("simple", jordan));
}

test("simple template compiles to one row per line with same-line joins", () => {
  const html = compileSignature(work());
  assert.match(html, /^<table cellpadding="0" cellspacing="0" border="0" style="font-family:Arial/);
  assert.match(html, /<b style="font-size:14px;color:#222222">Jordan Ellis<\/b>/);
  assert.match(html, /<td style="color:#5F6368">Founder · Ellis Design<\/td>/);
  assert.match(html, /\(801\) 555-0142 · <a href="mailto:jordan@ellisdesign.co"/);
  assert.match(html, /<a href="https:\/\/ellisdesign.co" style="color:#3D7A59;text-decoration:none">ellisdesign.co<\/a>/);
  assert.match(html, /background:#3D7A59/);
  assert.equal((html.match(/<tr>/g) ?? []).length, 5);
});

test("empty blocks are skipped and an all-empty signature compiles to nothing", () => {
  const sig = newSignature("x", [makeBlock("name"), makeBlock("title", { value: "  " })]);
  assert.equal(compileSignature(sig), "");
  assert.equal(lib.isEmptySignature(sig), true);
});

test("values are escaped", () => {
  const sig = newSignature("x", [makeBlock("name", { value: `<script>alert("x")</script>` })]);
  const html = compileSignature(sig);
  assert.ok(!html.includes("<script>"));
  assert.match(html, /&lt;script&gt;/);
});

test("same line never joins onto a divider or image", () => {
  const blocks = [makeBlock("divider"), makeBlock("phone", { value: "1", sameLine: true })];
  assert.equal(linesOf(blocks).length, 2);
});

test("phone numbers are formatted when they are US numbers", () => {
  assert.equal(formatPhone("8015550142"), "(801) 555-0142");
  assert.equal(formatPhone("+1 801-555-0142"), "(801) 555-0142");
  assert.equal(formatPhone("+44 20 7946 0958"), "+44 20 7946 0958");
  assert.equal(formatPhone("ext. 12"), "ext. 12");
});

test("logo template puts the initials tile beside the text", () => {
  const html = compileSignature(newSignature("Logo", templateBlocks("logo", jordan)));
  assert.match(html, /padding-right:12px;vertical-align:top/);
  assert.match(html, />ED<\/td>/);
});

test("first signature becomes the default for new messages and replies", () => {
  const sig = work();
  const next = addSignature(emptyLibrary(), sig, "Jordan@EllisDesign.co");
  assert.deepEqual(assignmentFor(next, "jordan@ellisdesign.co"), { newMessages: sig.id, replies: sig.id });
  assert.deepEqual(assignmentFor(next, "other@x.co"), { newMessages: sig.id, replies: sig.id });
  const second = addSignature(next, newSignature("Short"), "jordan@ellisdesign.co");
  assert.deepEqual(assignmentFor(second, "jordan@ellisdesign.co"), { newMessages: sig.id, replies: sig.id });
});

test("per-account picks, None, and removal clean up", () => {
  const a = work();
  const b = newSignature("Short", [makeBlock("name", { value: "Jordan" })]);
  let l = addSignature(addSignature(emptyLibrary(), a, "a@x.co"), b, "a@x.co");
  l = setAssignment(l, "a@x.co", { replies: b.id });
  l = setAssignment(l, "b@x.co", { newMessages: null, replies: null });
  assert.equal(signatureFor(l, "a@x.co", false)?.id, a.id);
  assert.equal(signatureFor(l, "a@x.co", true)?.id, b.id);
  assert.equal(signatureFor(l, "b@x.co", false), null);
  const usage = usageOf(l, a.id, ["a@x.co", "b@x.co"]);
  assert.equal(usageLabel(usage, 2), "New messages · 1 account");
  assert.equal(usageLabel(usageOf(l, b.id, ["a@x.co", "b@x.co"]), 2), "Replies · 1 account");
  assert.equal(usageSentence(usage), "Used for new messages on a@x.co");
  l = removeSignature(l, b.id);
  assert.equal(signatureFor(l, "a@x.co", true), null);
  assert.equal(usageLabel(usageOf(l, a.id, ["a@x.co"]), 1), "New messages");
});

test("usage labels for one account and for unused signatures", () => {
  const a = work();
  const l = addSignature(emptyLibrary(), a, "a@x.co");
  assert.equal(usageLabel(usageOf(l, a.id, ["a@x.co"]), 1), "New messages and replies");
  assert.equal(usageLabel(usageOf(l, "nope", ["a@x.co"]), 1), "Not in use");
  assert.equal(usageSentence(usageOf(l, a.id, ["a@x.co"])), "Used for new messages and replies on a@x.co");
  assert.equal(usageSentence(usageOf(l, "nope", [])), "Not in use yet. Pick it for an account on the Signatures page.");
});

test("signedBody: above the quote by default, below it when turned off", () => {
  const a = work();
  let l = addSignature(emptyLibrary(), a, "a@x.co");
  const body = `<p>hi</p><div class="gmail_quote">old</div>`;
  const above = signedBody(l, "a@x.co", body, true);
  assert.ok(above.indexOf("z8l-signature") < above.indexOf("gmail_quote"));
  l = { ...l, aboveQuote: false };
  const below = signedBody(l, "a@x.co", body, true);
  assert.ok(below.indexOf("z8l-signature") > below.indexOf("gmail_quote"));
  assert.equal(signedBody(l, "a@x.co", above, true), above, "never signs twice");
  assert.equal(signedBody(setAssignment(l, "a@x.co", { replies: null }), "a@x.co", body, true), body);
});

test("signedBody wraps plain text and uses the Gmail signature wrapper", () => {
  const l = addSignature(emptyLibrary(), work(), "a@x.co");
  const out = signedBody(l, "a@x.co", "hello", false);
  assert.match(out, /^<div dir="ltr">hello<\/div>/);
  assert.match(out, /class="gmail_signature" id="z8l-signature"/);
});

test("HTML round trip keeps every block when nothing changed", () => {
  const sig = work();
  const parsed = blocksFromHtml(prettyHtml(compileSignature(sig)), sig);
  assert.deepEqual(parsed.blocks.map((b) => b.id), sig.blocks.filter((b) => b.value.trim() || b.type === "divider").map((b) => b.id));
  assert.deepEqual(parsed.style, {});
});

test("pretty HTML only breaks at whitespace or between tags", () => {
  const html = compileSignature(work());
  const pretty = prettyHtml(html, 40);
  assert.ok(pretty.split("\n").length > html.split("\n").length);
  const norm = (s: string) => s.replace(/\s+/g, " ").replace(/>\s+</g, "><").trim();
  assert.equal(norm(pretty), norm(html));
});

test("an edited row is read back into typed blocks", () => {
  const sig = work();
  const html = compileSignature(sig).replace("Founder · Ellis Design", "CEO · Ellis Design Co");
  const { blocks } = blocksFromHtml(html, sig);
  const title = blocks.find((b) => b.type === "title");
  const company = blocks.find((b) => b.type === "company");
  assert.equal(title?.value, "CEO");
  assert.equal(company?.value, "Ellis Design Co");
  assert.equal(company?.sameLine, true);
  assert.equal(blocks.filter((b) => b.type === "html").length, 0);
});

test("unknown markup becomes a Custom HTML block, never dropped", () => {
  const sig = work();
  const html = compileSignature(sig).replace("</table>", `  <tr><td><marquee>hi</marquee> <i>x</i></td></tr>\n</table>`);
  const { blocks } = blocksFromHtml(html, sig);
  const custom = blocks.filter((b) => b.type === "html");
  assert.equal(custom.length, 1);
  assert.match(custom[0]!.value, /marquee/);
  assert.match(compileSignature({ ...sig, blocks }), /<marquee>hi<\/marquee>/);
});

test("pasted HTML from another app stays exactly as pasted", () => {
  const pasted = `<div style="color:red">Jordan <b>Ellis</b></div><table width="300"><tr><td>x</td></tr></table>`;
  const { blocks } = blocksFromHtml(pasted, newSignature("p"));
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0]!.type, "html");
  assert.equal(compileSignature(newSignature("p", blocks)), pasted);
});

test("style changes in the table tag are picked up", () => {
  const sig = work();
  const html = compileSignature(sig).replace("font-size:13px;", "font-size:15px;").replace("color:#222222\">", "color:#111111\">");
  const parsed = blocksFromHtml(html, sig);
  assert.equal(parsed.style.fontSize, 15);
  assert.equal(parsed.style.textColor, "#111111");
});

test("logo beside the text survives the HTML round trip", () => {
  const sig = newSignature("Logo", templateBlocks("logo", jordan));
  const parsed = blocksFromHtml(compileSignature(sig).replace("Founder", "Owner"), sig);
  assert.equal(parsed.blocks[0]!.type, "image");
  assert.equal(parsed.blocks[0]!.beside, true);
  assert.equal(parsed.blocks.find((b) => b.type === "title")?.value, "Owner");
});

// ---- Migration from the v1 single signature ----

function v1Real(enabled = true) {
  return {
    ...legacy.defaultSignature(),
    enabled,
    onReplies: false,
    blocks: legacy.classicBlocks({ name: "Ryan Hagerty", email: "ryan@example.com", title: "Founder", company: "z8l", phone: "8015550142" } as never),
  };
}

test("migration: an enabled v1 signature stays on for the same kinds of message", () => {
  const l = migrateLegacy(v1Real());
  assert.equal(l.signatures.length, 1);
  const id = l.signatures[0]!.id;
  assert.deepEqual(l.fallback, { newMessages: id, replies: null });
  const html = compileSignature(l.signatures[0]!);
  assert.match(html, /Ryan Hagerty/);
  assert.match(html, /ryan@example.com/);
  assert.match(html, /Founder/);
});

test("migration: a v1 signature that was off is kept but not in use", () => {
  const l = migrateLegacy(v1Real(false));
  assert.equal(l.signatures.length, 1);
  assert.deepEqual(l.fallback, { newMessages: null, replies: null });
});

test("migration: the untouched placeholder template is not carried over", () => {
  assert.equal(migrateLegacy(legacy.defaultSignature()).signatures.length, 0);
  assert.equal(migrateLegacy(null).signatures.length, 0);
});

test("migration: an HTML-mode v1 signature is kept byte for byte", () => {
  const old = { ...legacy.defaultSignature(), enabled: true, mode: "html" as const, htmlSource: "<p>Ryan</p>" };
  const l = migrateLegacy(old);
  assert.equal(compileSignature(l.signatures[0]!), "<p>Ryan</p>");
  assert.equal(signedBody(l, "x@y.co", "<p>hi</p>", false).includes("<p>Ryan</p>"), true);
});

test("migration: v1 blocks with no v2 equivalent become Custom HTML with the same output", () => {
  const old = v1Real();
  const social = legacy.emptyBlock("social");
  social.socialLinks = [{ id: "s", network: "linkedin", url: "https://linkedin.com/in/x" }];
  old.blocks = [...old.blocks, social];
  const l = migrateLegacy(old);
  const custom = l.signatures[0]!.blocks.filter((b) => b.type === "html");
  assert.equal(custom.length, 1);
  assert.match(compileSignature(l.signatures[0]!), /linkedin.com\/in\/x/);
});

test("store: first load migrates v1, saves v2, and leaves the v1 key alone", () => {
  store.clear();
  const v1 = JSON.stringify(v1Real());
  store.set("z8l-signature", v1);
  const l = loadLibrary();
  assert.equal(l.signatures.length, 1);
  assert.equal(store.get("z8l-signature"), v1);
  assert.ok(store.get(LIBRARY_KEY));
  // A second load reads v2 and does not migrate again.
  store.set("z8l-signature", JSON.stringify({ ...v1Real(), blocks: [] }));
  assert.equal(loadLibrary().signatures[0]!.id, l.signatures[0]!.id);
});

test("store: no saved data gives an empty library (first run)", () => {
  store.clear();
  const l = loadLibrary();
  assert.equal(l.signatures.length, 0);
  assert.equal(l.aboveQuote, true);
});

test("store: corrupt v2 data falls back to a migration instead of throwing", () => {
  store.clear();
  store.set(LIBRARY_KEY, "{nope");
  assert.equal(loadLibrary().signatures.length, 0);
  assert.equal(cleanLibrary({ version: 1 }), null);
  const cleaned = cleanLibrary({ version: 2, signatures: [{ id: "a", name: "A", blocks: [{ type: "bogus" }, { type: "name", value: "J" }] }], byAccount: { "A@X.CO": { newMessages: "a" } } });
  assert.equal(cleaned?.signatures[0]!.blocks.length, 1);
  assert.deepEqual(cleaned?.byAccount["a@x.co"], { newMessages: "a", replies: null });
});
