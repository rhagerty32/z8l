import { preserveEditorBreaks } from "./editorSettings.ts";
import type { Person } from "./types";

export type SignatureEditorMode = "visual" | "html";
export type SignatureFont =
  | "arial"
  | "helvetica"
  | "verdana"
  | "tahoma"
  | "trebuchet"
  | "georgia"
  | "times"
  | "palatino"
  | "courier"
  | "lucida";
export type SignatureAlign = "left" | "center" | "right";
export type SignatureBlockKind =
  | "text"
  | "image"
  | "contact"
  | "grid"
  | "divider"
  | "spacer"
  | "social"
  | "button"
  | "disclaimer"
  | "html";
export type SignatureTextRole = "name" | "title" | "company" | "email" | "custom";
export type SignatureContactKind = "phone" | "email" | "website" | "address" | "custom";
export type SignatureContactLayout = "stacked" | "inline";
export type SignatureDividerStyle = "solid" | "dashed" | "dotted";
export type SignatureSocialNetwork =
  | "linkedin"
  | "x"
  | "github"
  | "instagram"
  | "facebook"
  | "youtube"
  | "dribble"
  | "website";
export type SignatureTemplate =
  | "classic"
  | "logoLeft"
  | "photoCard"
  | "compact"
  | "banner"
  | "minimal"
  | "team"
  | "legal";

export type SignatureContactField = {
  id: string;
  kind: SignatureContactKind;
  value: string;
  enabled: boolean;
};

export type SignatureSocialLink = {
  id: string;
  network: SignatureSocialNetwork;
  url: string;
};

export type SignatureGridCell = {
  id: string;
  imageData: string;
  imageWidth: number;
  title: string;
  subtitle: string;
  detail: string;
  link: string;
};

export type SignatureBlock = {
  id: string;
  kind: SignatureBlockKind;
  text: string;
  role: SignatureTextRole;
  fontSize: number;
  colorHex: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  align: SignatureAlign;
  link: string;
  imageData: string;
  imageWidth: number;
  imageRadius: number;
  imageAlt: string;
  imageLink: string;
  contactLayout: SignatureContactLayout;
  contactShowLabels: boolean;
  contactSeparator: string;
  contactFields: SignatureContactField[];
  columns: number;
  cells: SignatureGridCell[];
  gridGap: number;
  gridVerticalAlign: string;
  dividerColor: string;
  dividerThickness: number;
  dividerWidthPercent: number;
  dividerStyle: SignatureDividerStyle;
  spacerHeight: number;
  socialLinks: SignatureSocialLink[];
  buttonLabel: string;
  buttonURL: string;
  buttonFill: string;
  buttonTextColor: string;
  buttonRadius: number;
  html: string;
};

export type MailSignature = {
  enabled: boolean;
  onNewMessages: boolean;
  onReplies: boolean;
  mode: SignatureEditorMode;
  htmlSource: string;
  font: SignatureFont;
  fontSize: number;
  textColor: string;
  accentHex: string;
  blocks: SignatureBlock[];
};

export const WRAPPER_ID = "z8l-signature";
export const WRAPPER_CLASS = "gmail_signature";

export const FONT_CSS: Record<SignatureFont, string> = {
  arial: "Arial, Helvetica, sans-serif",
  helvetica: "Helvetica, Arial, sans-serif",
  verdana: "Verdana, Geneva, sans-serif",
  tahoma: "Tahoma, Verdana, sans-serif",
  trebuchet: "'Trebuchet MS', Helvetica, sans-serif",
  georgia: "Georgia, 'Times New Roman', serif",
  times: "'Times New Roman', Times, serif",
  palatino: "Palatino, 'Palatino Linotype', serif",
  courier: "'Courier New', Courier, monospace",
  lucida: "'Lucida Sans Unicode', 'Lucida Grande', sans-serif",
};

export const FONT_TITLES: Record<SignatureFont, string> = {
  arial: "Arial",
  helvetica: "Helvetica",
  verdana: "Verdana",
  tahoma: "Tahoma",
  trebuchet: "Trebuchet",
  georgia: "Georgia",
  times: "Times",
  palatino: "Palatino",
  courier: "Courier",
  lucida: "Lucida",
};

export const BLOCK_TITLES: Record<SignatureBlockKind, string> = {
  text: "Text",
  image: "Image",
  contact: "Contact",
  grid: "Grid",
  divider: "Divider",
  spacer: "Spacer",
  social: "Social",
  button: "Button",
  disclaimer: "Disclaimer",
  html: "HTML",
};

export const TEMPLATE_TITLES: Record<SignatureTemplate, string> = {
  classic: "Classic stack",
  logoLeft: "Logo left",
  photoCard: "Photo card",
  compact: "Compact line",
  banner: "Banner",
  minimal: "Name + email",
  team: "Team grid",
  legal: "Legal",
};

export const SOCIAL_META: Record<SignatureSocialNetwork, { title: string; hex: string }> = {
  linkedin: { title: "LinkedIn", hex: "#0A66C2" },
  x: { title: "X", hex: "#111111" },
  github: { title: "GitHub", hex: "#24292F" },
  instagram: { title: "Instagram", hex: "#E1306C" },
  facebook: { title: "Facebook", hex: "#1877F2" },
  youtube: { title: "YouTube", hex: "#FF0000" },
  dribble: { title: "Dribbble", hex: "#EA4C89" },
  website: { title: "Web", hex: "#2563EB" },
};

function id() {
  return crypto.randomUUID();
}

function field(kind: SignatureContactKind, value = "", enabled = true): SignatureContactField {
  return { id: id(), kind, value, enabled };
}

function cell(patch: Partial<SignatureGridCell> = {}): SignatureGridCell {
  return {
    id: id(),
    imageData: "",
    imageWidth: 72,
    title: "",
    subtitle: "",
    detail: "",
    link: "",
    ...patch,
  };
}

export function emptyBlock(kind: SignatureBlockKind): SignatureBlock {
  const block: SignatureBlock = {
    id: id(),
    kind,
    text: "",
    role: "custom",
    fontSize: 13,
    colorHex: "#222222",
    bold: false,
    italic: false,
    underline: false,
    align: "left",
    link: "",
    imageData: "",
    imageWidth: 120,
    imageRadius: 0,
    imageAlt: "",
    imageLink: "",
    contactLayout: "stacked",
    contactShowLabels: false,
    contactSeparator: " · ",
    contactFields: [
      field("email"),
      field("phone"),
      field("website"),
      field("address", "", false),
    ],
    columns: 2,
    cells: [cell(), cell()],
    gridGap: 16,
    gridVerticalAlign: "top",
    dividerColor: "#D0D5DD",
    dividerThickness: 1,
    dividerWidthPercent: 100,
    dividerStyle: "solid",
    spacerHeight: 12,
    socialLinks: [
      { id: id(), network: "linkedin", url: "" },
      { id: id(), network: "x", url: "" },
    ],
    buttonLabel: "Book a time",
    buttonURL: "",
    buttonFill: "#2563EB",
    buttonTextColor: "#FFFFFF",
    buttonRadius: 6,
    html: "",
  };
  applyKindDefaults(block);
  return block;
}

function applyKindDefaults(block: SignatureBlock) {
  switch (block.kind) {
    case "text":
      block.fontSize = 14;
      break;
    case "image":
      block.imageWidth = 140;
      break;
    case "contact":
      block.fontSize = 12;
      block.colorHex = "#4B5563";
      break;
    case "grid":
      while (block.cells.length < block.columns) block.cells.push(cell());
      break;
    case "spacer":
      block.spacerHeight = 12;
      break;
    case "social":
      block.fontSize = 12;
      break;
    case "button":
      block.fontSize = 13;
      block.bold = true;
      break;
    case "disclaimer":
      block.fontSize = 11;
      block.colorHex = "#9CA3AF";
      block.text = "This email is confidential. If you received it in error, please delete it.";
      break;
    case "html":
      block.html = "<!-- custom HTML -->";
      break;
    default:
      break;
  }
}

export function classicBlocks(person?: Partial<Person>, accent = "#2563EB"): SignatureBlock[] {
  const name = person?.name || PLACEHOLDER_NAME;
  const title = person?.title || "";
  const company = person?.company || "";
  const email = person?.email || PLACEHOLDER_EMAIL;
  const phone = person?.phone || "";
  const website = person?.website || "";

  const nameBlock = emptyBlock("text");
  nameBlock.role = "name";
  nameBlock.text = name;
  nameBlock.fontSize = 16;
  nameBlock.bold = true;
  nameBlock.colorHex = "#111827";

  const titleBlock = emptyBlock("text");
  titleBlock.role = "title";
  titleBlock.text =
    !title && !company ? "Title  ·  Company" : [title, company].filter(Boolean).join("  ·  ");
  titleBlock.fontSize = 13;
  titleBlock.colorHex = "#4B5563";

  const contact = emptyBlock("contact");
  contact.contactLayout = "inline";
  contact.contactFields = [
    field("email", email, Boolean(email)),
    field("phone", phone, Boolean(phone)),
    field("website", website, Boolean(website)),
    field("address", "", false),
  ];

  const divider = emptyBlock("divider");
  divider.dividerWidthPercent = 40;
  divider.dividerColor = accent;
  divider.dividerThickness = 2;
  return [nameBlock, titleBlock, contact, divider];
}

export const PLACEHOLDER_NAME = "Your name";
export const PLACEHOLDER_EMAIL = "you@company.com";

// Off until the user turns it on: a fresh install must never send the
// untouched template. Include-on chips stay on so flipping the switch
// behaves as expected.
export const defaultSignature = (): MailSignature => ({
  enabled: false,
  onNewMessages: true,
  onReplies: true,
  mode: "visual",
  htmlSource: "",
  font: "arial",
  fontSize: 13,
  textColor: "#222222",
  accentHex: "#2563EB",
  blocks: classicBlocks(),
});

export function applyTemplate(
  signature: MailSignature,
  template: SignatureTemplate,
  person?: Person | null,
): MailSignature {
  const accent = signature.accentHex;
  const name = person?.name || PLACEHOLDER_NAME;
  const title = person?.title || "";
  const company = person?.company || "";
  const email = person?.email || PLACEHOLDER_EMAIL;
  const phone = person?.phone || "";
  const website = person?.website || "";
  let blocks: SignatureBlock[];
  switch (template) {
    case "classic":
      blocks = classicBlocks(person ?? undefined, accent);
      break;
    case "logoLeft": {
      const grid = emptyBlock("grid");
      grid.columns = 2;
      grid.cells = [
        cell({ imageWidth: 88 }),
        cell({
          title: name,
          subtitle: [title, company].filter(Boolean).join(" · "),
          detail: [email, phone].filter(Boolean).join(" · "),
        }),
      ];
      const contact = emptyBlock("contact");
      contact.contactLayout = "inline";
      contact.contactFields = [
        field("email", email),
        field("website", website, Boolean(website)),
      ];
      const divider = emptyBlock("divider");
      divider.dividerColor = accent;
      blocks = [grid, contact, divider];
      break;
    }
    case "photoCard": {
      const grid = emptyBlock("grid");
      grid.columns = 2;
      grid.cells = [
        cell({ imageWidth: 64, title: name, subtitle: title, detail: company }),
        cell({ title: email, subtitle: phone, detail: website }),
      ];
      blocks = [grid, emptyBlock("social")];
      break;
    }
    case "compact": {
      const line = emptyBlock("text");
      line.role = "custom";
      line.fontSize = 13;
      line.text = [name, title, email].filter(Boolean).join("  ·  ");
      blocks = [line];
      break;
    }
    case "banner": {
      const image = emptyBlock("image");
      image.imageWidth = 480;
      image.imageAlt = "Banner";
      const nameBlock = emptyBlock("text");
      nameBlock.role = "name";
      nameBlock.text = name;
      nameBlock.bold = true;
      nameBlock.fontSize = 16;
      const contact = emptyBlock("contact");
      contact.contactLayout = "inline";
      contact.contactFields = [
        field("email", email),
        field("phone", phone, Boolean(phone)),
      ];
      blocks = [image, nameBlock, contact];
      break;
    }
    case "minimal": {
      const nameBlock = emptyBlock("text");
      nameBlock.role = "name";
      nameBlock.text = name;
      nameBlock.bold = true;
      nameBlock.fontSize = 14;
      const emailBlock = emptyBlock("text");
      emailBlock.role = "email";
      emailBlock.text = email;
      emailBlock.fontSize = 12;
      emailBlock.colorHex = "#4B5563";
      emailBlock.link = `mailto:${email}`;
      blocks = [nameBlock, emailBlock];
      break;
    }
    case "team": {
      const grid = emptyBlock("grid");
      grid.columns = 3;
      grid.cells = [
        cell({ title: name, subtitle: title, detail: email }),
        cell({ title: company, subtitle: "Team", detail: website }),
        cell({ title: "Let’s talk", subtitle: phone, detail: website }),
      ];
      blocks = [grid];
      break;
    }
    case "legal": {
      blocks = classicBlocks(person ?? undefined, accent);
      const spacer = emptyBlock("spacer");
      spacer.spacerHeight = 16;
      const disclaimer = emptyBlock("disclaimer");
      disclaimer.text =
        "Confidential. If you are not the intended recipient, please delete this message and notify the sender.";
      blocks.push(spacer, disclaimer);
      break;
    }
  }
  return applyingPerson({ ...signature, mode: "visual", blocks }, person);
}

export function applyingPerson(signature: MailSignature, person?: Person | null): MailSignature {
  if (!person) return signature;
  return {
    ...signature,
    blocks: signature.blocks.map((block) => {
      if (block.kind === "text") {
        const text =
          block.role === "name"
            ? person.name
            : block.role === "title"
              ? person.title ?? block.text
              : block.role === "company"
                ? person.company ?? block.text
                : block.role === "email"
                  ? person.email
                  : block.text;
        return { ...block, text };
      }
      if (block.kind === "contact") {
        return {
          ...block,
          contactFields: block.contactFields.map((item) => {
            const value =
              item.kind === "phone"
                ? person.phone ?? ""
                : item.kind === "email"
                  ? person.email
                  : item.kind === "website"
                    ? person.website ?? ""
                    : item.kind === "address"
                      ? person.address ?? ""
                      : item.value;
            if (!value) return item;
            return { ...item, value, enabled: true };
          }),
        };
      }
      if (block.kind === "grid") {
        const cells = [...block.cells];
        if (cells[0]) {
          cells[0] = {
            ...cells[0],
            title: cells[0].title || person.name,
            subtitle:
              cells[0].subtitle ||
              [person.title, person.company].filter(Boolean).join(" · "),
            detail: cells[0].detail || person.email,
          };
        }
        return { ...block, cells };
      }
      return block;
    }),
  };
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function looksLikeHTML(body: string) {
  return /<\/?[a-z][\s\S]*>/i.test(body);
}

export function wrapPlain(text: string) {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const paragraphs = normalized
    .split("\n\n")
    .map((part) => part.trim())
    .filter(Boolean);
  const chunks = paragraphs.length ? paragraphs : [normalized.trim()];
  const inner = chunks
    .map((paragraph) =>
      paragraph
        .split("\n")
        .map((line) => escapeHtml(line.trim()))
        .join("<br>"),
    )
    .join("<br><br>");
  return `<div dir="ltr">${inner}</div>`;
}

export function compiledHTML(signature: MailSignature): string {
  if (signature.mode === "html") return signature.htmlSource.trim();
  const rows = signature.blocks.map((block) => compileBlock(block, signature)).filter(Boolean);
  if (!rows.length) return "";
  return `<table cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;font-family:${escapeHtml(FONT_CSS[signature.font])};font-size:${signature.fontSize}px;color:${escapeHtml(signature.textColor)};line-height:1.45">\n${rows.join("\n")}\n</table>`;
}

export function wrappedHTML(signature: MailSignature): string {
  const inner = compiledHTML(signature).trim();
  if (!inner) return "";
  if (inner.toLowerCase().includes(WRAPPER_ID) || /class="gmail_signature"/i.test(inner)) {
    return inner;
  }
  return `<div class="${WRAPPER_CLASS}" id="${WRAPPER_ID}" data-smartmail="gmail_signature">\n${inner}\n</div>`;
}

/** Editor-only markup. Selection chrome stays here and is never sent. */
export function signaturePreviewMarkup(signature: MailSignature, selectedId: string): string {
  const font = FONT_CSS[signature.font];
  if (signature.mode === "html") {
    return signature.htmlSource.trim() || `<p class="sig-preview-empty">Paste HTML to preview it.</p>`;
  }
  if (!signature.blocks.length) {
    return `<p class="sig-preview-empty">Add a block to start your signature.</p>`;
  }
  const rows = signature.blocks.flatMap((block) => {
    const compiled = compileBlock(block, signature);
    if (!compiled) return [];
    const inner = compiled.replace(/^<tr><td[^>]*>/, "").replace(/<\/td><\/tr>$/, "");
    const selected = block.id === selectedId ? " is-selected" : "";
    return [
      `<tr class="sig-preview-row${selected}" data-z8l-block="${escapeHtml(block.id)}"><td>${inner}</td></tr>`,
    ];
  });
  if (!rows.length) return `<p class="sig-preview-empty">Add some text to preview the signature.</p>`;
  return `<table class="sig-preview-table" cellpadding="0" cellspacing="0" border="0" style="font-family:${font};font-size:${signature.fontSize}px;color:${escapeHtml(signature.textColor)};line-height:1.45">${rows.join("")}</table>`;
}

/** Editor-only document for the HTML mode frame. */
export function signaturePreviewDoc(signature: MailSignature, selectedId: string): string {
  return previewShell(signaturePreviewMarkup(signature, selectedId), FONT_CSS[signature.font]);
}

function previewShell(body: string, font: string) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    html,body{margin:0;background:#fff;color:#222}
    body{padding:16px 18px;font-family:${font}}
    .sig-preview-empty{margin:0;color:#98a2b3;font:13px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
    .sig-preview-table{border-collapse:separate;border-spacing:0 2px}
    .sig-preview-row{cursor:pointer}
    .sig-preview-row td{padding:4px 6px;border-radius:6px}
    .sig-preview-row:hover td{background:#f3f6fb}
    .sig-preview-row.is-selected td{background:#e8f0fe;box-shadow:inset 2px 0 0 #2563eb}
  </style></head><body>${body}</body></html>`;
}

export function isBlank(signature: MailSignature) {
  return compiledHTML(signature).trim().length === 0;
}

/**
 * True when the visual signature still carries the template's placeholder
 * text ("Your name" / "you@company.com"). Such a signature is never sent.
 * HTML mode compiles from `htmlSource` only, so its blocks don't matter.
 */
export function isPlaceholder(signature: MailSignature): boolean {
  if (signature.mode === "html") return false;
  return signature.blocks.some((block) => {
    if (block.kind === "text") {
      return block.role === "name" && block.text.trim() === PLACEHOLDER_NAME;
    }
    if (block.kind === "contact") {
      return block.contactFields.some(
        (item) => item.enabled && item.kind === "email" && item.value.trim() === PLACEHOLDER_EMAIL,
      );
    }
    return false;
  });
}

export function shouldInclude(signature: MailSignature, isReply: boolean) {
  if (!signature.enabled || isBlank(signature) || isPlaceholder(signature)) return false;
  return isReply ? signature.onReplies : signature.onNewMessages;
}

export function appendedTo(signature: MailSignature, body: string, isReply: boolean): string {
  const normalized = preserveEditorBreaks(body);
  if (!shouldInclude(signature, isReply)) return normalized;
  const signatureHTML = wrappedHTML(signature);
  if (!signatureHTML) return normalized;
  if (normalized.toLowerCase().includes(WRAPPER_ID)) return normalized;
  const htmlBody = looksLikeHTML(normalized) ? normalized : wrapPlain(normalized);
  return insertSignature(signatureHTML, htmlBody);
}

export function quoteStart(html: string): number {
  const patterns = [
    /class\s*=\s*["'][^"']*gmail_quote/i,
    /class\s*=\s*["'][^"']*gmail_attr/i,
    /id\s*=\s*["']?divRplyFwdMsg/i,
    /<(?:b|strong)[^>]*>\s*From:\s*<\/(?:b|strong)>/i,
    /<blockquote/i,
  ];
  let earliest = -1;
  for (const pattern of patterns) {
    const match = html.search(pattern);
    if (match >= 0 && (earliest < 0 || match < earliest)) earliest = match;
  }
  return earliest;
}

function insertSignature(signature: string, html: string) {
  const wrapped = `<div><br></div>\n${signature}`;
  const cut = quoteStart(html);
  if (cut >= 0) return html.slice(0, cut) + wrapped + html.slice(cut);
  return html + wrapped;
}

export function compileBlock(block: SignatureBlock, theme: MailSignature): string {
  let inner = "";
  switch (block.kind) {
    case "text": {
      const value = block.text.trim();
      if (!value) return "";
      inner = styledText(block, theme.textColor);
      break;
    }
    case "image": {
      const uri = imageURI(block.imageData);
      if (!uri) return "";
      let img = `<img src="${uri}" width="${block.imageWidth}" alt="${escapeHtml(block.imageAlt)}" style="display:block;border:0;outline:none;text-decoration:none;width:${block.imageWidth}px;max-width:100%;height:auto;border-radius:${block.imageRadius}px">`;
      if (block.imageLink.trim()) {
        img = `<a href="${escapeHtml(block.imageLink)}" target="_blank">${img}</a>`;
      }
      inner = `<div style="text-align:${block.align}">${img}</div>`;
      break;
    }
    case "contact": {
      const fields = block.contactFields.filter((item) => item.enabled && item.value.trim());
      if (!fields.length) return "";
      const pieces = fields.map((item) => {
        const raw = item.value.trim();
        const linked = linkedContact(item.kind, raw);
        if (block.contactShowLabels && prefixFor(item.kind)) {
          return `<span style="color:#9CA3AF">${prefixFor(item.kind)}</span>&nbsp;${linked}`;
        }
        return linked;
      });
      if (block.contactLayout === "inline") {
        inner = `<div style="font-size:${block.fontSize}px;color:${escapeHtml(block.colorHex)}">${pieces.join(escapeHtml(block.contactSeparator))}</div>`;
      } else {
        inner = pieces
          .map(
            (piece) =>
              `<div style="font-size:${block.fontSize}px;color:${escapeHtml(block.colorHex)}">${piece}</div>`,
          )
          .join("");
      }
      break;
    }
    case "grid": {
      inner = compileGrid(block, theme);
      if (!inner) return "";
      break;
    }
    case "divider": {
      inner = `<hr style="border:0;border-top:${block.dividerThickness}px ${block.dividerStyle} ${escapeHtml(block.dividerColor)};width:${block.dividerWidthPercent}%;margin:8px 0">`;
      break;
    }
    case "spacer":
      inner = `<div style="height:${block.spacerHeight}px;line-height:${block.spacerHeight}px;font-size:1px">&nbsp;</div>`;
      break;
    case "social": {
      const links = block.socialLinks.filter((link) => link.url.trim());
      if (!links.length) return "";
      inner = links
        .map((link) => {
          const meta = SOCIAL_META[link.network];
          return `<a href="${escapeHtml(link.url)}" style="color:${meta.hex};text-decoration:none;font-size:${block.fontSize}px;font-weight:600;margin-right:12px">${escapeHtml(meta.title)}</a>`;
        })
        .join("");
      break;
    }
    case "button": {
      const label = block.buttonLabel.trim();
      if (!label) return "";
      const pill = `<span style="display:inline-block;background:${escapeHtml(block.buttonFill)};color:${escapeHtml(block.buttonTextColor)};font-size:${block.fontSize}px;font-weight:${block.bold ? "700" : "500"};padding:8px 14px;border-radius:${block.buttonRadius}px">${escapeHtml(label)}</span>`;
      inner = block.buttonURL.trim()
        ? `<a href="${escapeHtml(block.buttonURL)}" style="text-decoration:none">${pill}</a>`
        : pill;
      break;
    }
    case "disclaimer": {
      const value = block.text.trim();
      if (!value) return "";
      inner = `<div style="font-size:${block.fontSize}px;color:${escapeHtml(block.colorHex)};max-width:520px">${escapeHtml(value).replace(/\n/g, "<br>")}</div>`;
      break;
    }
    case "html": {
      const raw = block.html.trim();
      if (!raw) return "";
      inner = raw;
      break;
    }
  }
  return `<tr><td style="padding:0 0 6px 0;text-align:${block.align}">${inner}</td></tr>`;
}

function compileGrid(block: SignatureBlock, theme: MailSignature): string {
  const columns = Math.max(1, Math.min(block.columns, 4));
  const cells = block.cells.slice(0, columns);
  if (
    !cells.some(
      (item) => item.title || item.subtitle || item.detail || item.imageData,
    )
  ) {
    return "";
  }
  const width = Math.floor(100 / Math.max(cells.length, 1));
  const tds = cells.map((item) => {
    const parts: string[] = [];
    const uri = imageURI(item.imageData);
    if (uri) {
      let img = `<img src="${uri}" width="${item.imageWidth}" alt="" style="display:block;border:0;width:${item.imageWidth}px;height:auto;border-radius:8px">`;
      if (item.link) img = `<a href="${escapeHtml(item.link)}">${img}</a>`;
      parts.push(img);
    }
    if (item.title) {
      parts.push(
        `<div style="font-weight:700;font-size:14px;color:${escapeHtml(theme.textColor)};padding-top:4px">${escapeHtml(item.title)}</div>`,
      );
    }
    if (item.subtitle) {
      parts.push(`<div style="font-size:12px;color:#4B5563">${escapeHtml(item.subtitle)}</div>`);
    }
    if (item.detail) {
      parts.push(`<div style="font-size:12px;color:#6B7280">${escapeHtml(item.detail)}</div>`);
    }
    return `<td width="${width}%" valign="${block.gridVerticalAlign}" style="padding-right:${block.gridGap}px;vertical-align:${block.gridVerticalAlign}">${parts.join("")}</td>`;
  });
  return `<table cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;width:100%"><tr>${tds.join("")}</tr></table>`;
}

function styledText(block: SignatureBlock, fallbackColor: string): string {
  const color = block.colorHex || fallbackColor;
  let css = `font-size:${block.fontSize}px;color:${escapeHtml(color)}`;
  if (block.bold) css += ";font-weight:700";
  if (block.italic) css += ";font-style:italic";
  let inner = escapeHtml(block.text).replace(/\n/g, "<br>");
  if (block.underline) inner = `<u>${inner}</u>`;
  const href = block.link.trim();
  if (href) {
    return `<a href="${escapeHtml(href)}" style="${css};text-decoration:${block.underline ? "underline" : "none"}">${inner}</a>`;
  }
  return `<div style="${css}">${inner}</div>`;
}

function prefixFor(kind: SignatureContactKind) {
  switch (kind) {
    case "phone":
      return "P";
    case "email":
      return "E";
    case "website":
      return "W";
    case "address":
      return "A";
    default:
      return "";
  }
}

function linkedContact(kind: SignatureContactKind, value: string) {
  switch (kind) {
    case "email":
      return `<a href="mailto:${escapeHtml(value)}" style="color:inherit;text-decoration:none">${escapeHtml(value)}</a>`;
    case "phone": {
      const tel = value.replace(/[^\d+]/g, "");
      return `<a href="tel:${escapeHtml(tel)}" style="color:inherit;text-decoration:none">${escapeHtml(value)}</a>`;
    }
    case "website": {
      const href = value.includes("://") ? value : `https://${value}`;
      return `<a href="${escapeHtml(href)}" style="color:inherit;text-decoration:none">${escapeHtml(value)}</a>`;
    }
    default:
      return escapeHtml(value);
  }
}

function imageURI(data: string) {
  const trimmed = data.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("data:")) return trimmed;
  return `data:image/jpeg;base64,${trimmed}`;
}

export function setColumnCount(block: SignatureBlock, count: number): SignatureBlock {
  const columns = Math.min(4, Math.max(2, Math.round(count)));
  const cells = [...block.cells];
  while (cells.length < columns) cells.push(cell());
  return { ...block, columns, cells };
}

export const TEXT_ROLE_TITLES: Record<SignatureTextRole, string> = {
  name: "Name",
  title: "Title",
  company: "Company",
  email: "Email",
  custom: "Custom",
};

export const CONTACT_KIND_TITLES: Record<SignatureContactKind, string> = {
  phone: "Phone",
  email: "Email",
  website: "Website",
  address: "Address",
  custom: "Custom",
};

export const CONTACT_LAYOUT_TITLES: Record<SignatureContactLayout, string> = {
  stacked: "Stacked",
  inline: "Inline",
};

export const ALIGN_TITLES: Record<SignatureAlign, string> = {
  left: "Left",
  center: "Center",
  right: "Right",
};

export const DIVIDER_STYLE_TITLES: Record<SignatureDividerStyle, string> = {
  solid: "Solid",
  dashed: "Dashed",
  dotted: "Dotted",
};

export function canvasTitle(block: SignatureBlock): string {
  switch (block.kind) {
    case "text": {
      const trimmed = block.text.trim();
      return trimmed || BLOCK_TITLES.text;
    }
    case "image":
      return block.imageAlt || (block.imageData ? "Image" : "Drop an image");
    case "contact":
      return "Contact";
    case "grid":
      return `${block.columns}-column grid`;
    case "divider":
      return "Divider";
    case "spacer":
      return `Spacer ${block.spacerHeight}px`;
    case "social":
      return "Social";
    case "button":
      return block.buttonLabel || "Button";
    case "disclaimer":
      return "Disclaimer";
    case "html":
      return "Custom HTML";
  }
}
