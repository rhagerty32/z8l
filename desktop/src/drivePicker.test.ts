import assert from "node:assert/strict";
import test from "node:test";
import {
  DRIVE_ATTACH_LIMIT,
  driveAttachDisabledReason,
  driveSharesForSend,
  pickedDriveFileIds,
  pickedDriveLinkHtml,
  type DrivePickerFile,
} from "./drivePicker.ts";

function file(overrides: Partial<DrivePickerFile> = {}): DrivePickerFile {
  return {
    id: "file-1",
    name: "Brief.pdf",
    mimeType: "application/pdf",
    isFolder: false,
    size: 1024,
    webViewLink: "https://drive.google.com/file/d/file-1/view",
    canDownload: true,
    canShare: true,
    ...overrides,
  };
}

test("download & attach is only for files strictly under 25 MB", () => {
  assert.equal(DRIVE_ATTACH_LIMIT, 25 * 1024 * 1024);
  assert.equal(driveAttachDisabledReason(file({ size: DRIVE_ATTACH_LIMIT - 1 })), null);
  assert.match(driveAttachDisabledReason(file({ size: DRIVE_ATTACH_LIMIT })) ?? "", /25 MB or larger/);
  assert.match(driveAttachDisabledReason(file({ size: DRIVE_ATTACH_LIMIT + 1 })) ?? "", /25 MB or larger/);
  assert.match(driveAttachDisabledReason(file({ size: null })) ?? "", /doesn't report/);
  assert.match(driveAttachDisabledReason(file({ canDownload: false })) ?? "", /turned off/);
  assert.match(driveAttachDisabledReason(file({ isFolder: true })) ?? "", /Folders/);
});

test("Google-native files export, so no stored size is needed", () => {
  const doc = file({
    name: "Notes",
    mimeType: "application/vnd.google-apps.document",
    size: null,
  });
  assert.equal(driveAttachDisabledReason(doc), null);
  const shortcut = file({ mimeType: "application/vnd.google-apps.shortcut", size: null });
  assert.equal(driveAttachDisabledReason(shortcut), null);
  const form = file({ mimeType: "application/vnd.google-apps.form", size: null });
  assert.match(driveAttachDisabledReason(form) ?? "", /can't be downloaded/);
});

test("a picked link is marked, escaped, and read back by file id", () => {
  const html = pickedDriveLinkHtml('A <b> & "c"', "https://drive.google.com/file/d/abc_123-XYZ/view");
  assert.match(html, /data-z8l-drive-picked="1"/);
  assert.doesNotMatch(html, /<b>/);
  assert.deepEqual(pickedDriveFileIds(html), ["abc_123-XYZ"]);
  assert.deepEqual(
    pickedDriveFileIds(`<a href="https://drive.google.com/file/d/plain1/view">uploaded</a>`),
    [],
  );
});

test("send shares go to To and Cc at the picked roles, never Bcc", () => {
  const html = pickedDriveLinkHtml("Brief", "https://drive.google.com/file/d/file-1/view");
  const shares = driveSharesForSend(
    html,
    ["Ada@Example.com"],
    ["bea@example.com", "ada@example.com"],
    { "file-1": { "ada@example.com": "writer" } },
  );
  assert.deepEqual(shares, [
    {
      fileId: "file-1",
      shares: [
        { email: "ada@example.com", role: "writer" },
        { email: "bea@example.com", role: "reader" },
      ],
    },
  ]);
  assert.deepEqual(driveSharesForSend(html, [], [], {}), []);
});
