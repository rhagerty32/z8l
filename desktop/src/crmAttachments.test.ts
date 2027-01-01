import assert from "node:assert/strict";
import test from "node:test";
import {
  crmAttachmentCount,
  isCrmSignatureAttachment,
  visibleCrmAttachments,
} from "./crmAttachments.ts";
import type { CrmAttachment, CrmEmail } from "./desktopApi.ts";

function email(patch: Partial<CrmEmail> = {}): CrmEmail {
  return {
    source: "hubspot",
    id: "e1",
    subject: "Minnesota RFQ",
    text: "Attached.\n\nBest,\nTrystan Henry\nSpot Parking",
    html: "",
    direction: "outbound",
    from: "trystan@spotparking.com",
    fromName: "Trystan Henry",
    to: ["info@eastlanebay.com"],
    cc: [],
    timestamp: 1_700_000_000_000,
    redacted: false,
    attachmentCount: 0,
    ...patch,
  };
}

function file(patch: Partial<CrmAttachment>): CrmAttachment {
  return { id: "1", filename: "file.pdf", byteCount: 1000, ...patch };
}

test("real documents are never signature attachments", () => {
  const msg = email();
  for (const filename of [
    "Spot_Parking_Minnesota_PARCS_Official_Quote.pdf",
    "PARCS Pricing Document.xlsx",
    "PARCS Master Summary Document.docx",
    "signature-page.pdf",
  ]) {
    assert.equal(isCrmSignatureAttachment(file({ filename }), msg), false, filename);
  }
});

test("signature logos, social icons, and Outlook inline images are excluded", () => {
  const msg = email({
    html: "<p>Attached.</p><p>Trystan Henry</p><img src=\"cid:image001.png\"><img src=\"spot-logo.png\">",
  });
  assert.equal(
    isCrmSignatureAttachment(
      file({ filename: "image001.png", byteCount: 9216, mimeType: "image/png", fileType: "IMG" }),
      msg,
      "Trystan Henry\nSpot Parking",
    ),
    true,
  );
  assert.equal(
    isCrmSignatureAttachment(
      file({ filename: "spot-logo.png", byteCount: 18432, mimeType: "image/png", fileType: "IMG" }),
      msg,
    ),
    true,
  );
  assert.equal(
    isCrmSignatureAttachment(
      file({ filename: "linkedin-icon.png", byteCount: 2048, mimeType: "image/png", fileType: "IMG" }),
      email(),
    ),
    true,
  );
});

test("a descriptively named screenshot stays visible", () => {
  const msg = email({ html: "<p>See the lane screenshot attached.</p>" });
  const shot = file({
    filename: "Minnesota lane screenshot.png",
    byteCount: 48_000,
    mimeType: "image/png",
    fileType: "IMG",
    width: 1440,
    height: 900,
  });
  assert.equal(isCrmSignatureAttachment(shot, msg), false);
  const attachments = [
    shot,
    file({ id: "2", filename: "umn-logo.png", byteCount: 18_000, mimeType: "image/png", fileType: "IMG" }),
    file({ id: "3", filename: "Quote.pdf", byteCount: 547_136, mimeType: "application/pdf" }),
  ];
  const withFiles = email({ attachments, attachmentCount: 3 });
  assert.deepEqual(
    visibleCrmAttachments(withFiles).map((item) => item.filename),
    ["Minnesota lane screenshot.png", "Quote.pdf"],
  );
  assert.equal(crmAttachmentCount(withFiles), 2);
});
