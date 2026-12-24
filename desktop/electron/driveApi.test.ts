import assert from "node:assert/strict";
import test from "node:test";
import { bytesFromDataURL, createDriveFolder, DriveApiError, driveFolderListQuery, fetchDrivePreview, mapDrivePreviewItem, driveFolderSearchQuery, listDriveFolders, listDriveShares, listSharedDrives, searchDriveFolders, setDriveShareRole, shareDriveFile, syncDriveReaders, uploadDriveFile, type DriveFetch, type DriveResponse } from "./driveApi.js";

function response(status: number, body: unknown, headers: Record<string, string> = {}): DriveResponse {
  const raw = typeof body === "string" ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => headers[name.toLowerCase()] ?? headers[name] ?? null },
    json: async () => (typeof body === "string" ? JSON.parse(body) : body),
    text: async () => raw,
  };
}

test("a data URL becomes the file bytes", () => {
  const bytes = bytesFromDataURL("data:application/pdf;base64,YQ==");
  assert.equal(bytes?.byteLength, 1);
  assert.equal(bytes?.[0], 97);
  assert.equal(bytesFromDataURL("https://drive.google.com/file"), null);
});

test("create folder posts a Drive folder and keeps the parent when one is set", async () => {
  const calls: { url: string; body: string }[] = [];
  const fetch: DriveFetch = async (url, init) => {
    calls.push({ url, body: String(init?.body ?? "") });
    return response(200, { id: "folder-1", name: "z8l" });
  };
  const folder = await createDriveFolder({ token: "tok", fetch }, { name: "z8l", parentId: "root-1" });
  assert.deepEqual(folder, { id: "folder-1", name: "z8l" });
  const sent = JSON.parse(calls[0]!.body) as { mimeType: string; name: string; parents?: string[] };
  assert.equal(calls[0]!.url, "https://www.googleapis.com/drive/v3/files?supportsAllDrives=true");
  assert.equal(sent.mimeType, "application/vnd.google-apps.folder");
  assert.equal(sent.name, "z8l");
  assert.deepEqual(sent.parents, ["root-1"]);
});

test("folder list asks only for folders in that parent and follows the next page", async () => {
  const urls: string[] = [];
  const fetch: DriveFetch = async (url) => {
    urls.push(url);
    if (!url.includes("pageToken")) {
      return response(200, {
        nextPageToken: "next-1",
        files: [
          { id: "folder-a", name: "Alpha" },
          { id: "skip me", name: "Bad" },
          { id: "folder-b", name: "  " },
        ],
      });
    }
    return response(200, { files: [{ id: "folder-c", name: "Beta" }] });
  };
  const folders = await listDriveFolders({ token: "tok", fetch }, "root");
  assert.deepEqual(folders, [
    { id: "folder-a", name: "Alpha" },
    { id: "folder-c", name: "Beta" },
  ]);
  assert.match(urls[0]!, /q=mimeType%3D/);
  assert.match(urls[0]!, /supportsAllDrives=true/);
  assert.equal(driveFolderListQuery("root"), "mimeType='application/vnd.google-apps.folder' and 'root' in parents and trashed=false");
  assert.throws(() => driveFolderListQuery("bad id"), /not valid/);
});

test("a shared drive folder list names that drive", async () => {
  const urls: string[] = [];
  const fetch: DriveFetch = async (url) => {
    urls.push(url);
    return response(200, { files: [{ id: "folder-a", name: "Briefs" }] });
  };
  const folders = await listDriveFolders({ token: "tok", fetch }, "drive-1", "drive-1");
  assert.deepEqual(folders, [{ id: "folder-a", name: "Briefs" }]);
  const url = new URL(urls[0]!);
  assert.equal(url.searchParams.get("corpora"), "drive");
  assert.equal(url.searchParams.get("driveId"), "drive-1");
  assert.equal(url.searchParams.get("includeItemsFromAllDrives"), "true");
});

test("folder search looks through My Drive or shared drives by name", async () => {
  const urls: string[] = [];
  const fetch: DriveFetch = async (url) => {
    urls.push(url);
    return response(200, {
      files: [
        { id: "folder-a", name: "Legal", driveId: "drive-1" },
        { id: "folder-b", name: "Legal notes" },
      ],
    });
  };
  assert.equal(
    driveFolderSearchQuery("Legal's"),
    "mimeType='application/vnd.google-apps.folder' and name contains 'Legal\\'s' and trashed=false",
  );
  const mine = await searchDriveFolders({ token: "tok", fetch }, "Legal", "my");
  const shared = await searchDriveFolders({ token: "tok", fetch }, "Legal", "shared");
  assert.deepEqual(mine, [{ id: "folder-b", name: "Legal notes", driveId: undefined }]);
  assert.deepEqual(shared, [{ id: "folder-a", name: "Legal", driveId: "drive-1" }]);
  assert.equal(new URL(urls[0]!).searchParams.get("corpora"), "user");
  assert.equal(new URL(urls[1]!).searchParams.get("corpora"), "allDrives");
});

test("shared drive list reads drive names", async () => {
  const fetch: DriveFetch = async () => response(200, { drives: [{ id: "drive-1", name: "Spot" }, { id: "nope", name: "" }] });
  const drives = await listSharedDrives({ token: "tok", fetch });
  assert.deepEqual(drives, [{ id: "drive-1", name: "Spot" }]);
});

test("upload starts a resumable session and returns the Drive link", async () => {
  const calls: string[] = [];
  const fetch: DriveFetch = async (url, init) => {
    calls.push(`${init?.method ?? "GET"} ${url}`);
    if (url.includes("uploadType=resumable")) return response(200, {}, { location: "https://upload.example/session" });
    return response(200, { id: "file-1", name: "deck.pdf" });
  };
  const file = await uploadDriveFile(
    { token: "tok", fetch },
    { name: "deck.pdf", mimeType: "application/pdf", body: new Uint8Array([1, 2]), parentId: "folder-1" },
  );
  assert.equal(file.url, "https://drive.google.com/file/d/file-1/view");
  assert.equal(calls[0], "POST https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true");
  assert.equal(calls[1], "PUT https://upload.example/session");
});

test("upload reports progress for each chunk", async () => {
  const ranges: string[] = [];
  const progress: number[] = [];
  const fetch: DriveFetch = async (url, init) => {
    if (url.includes("uploadType=resumable")) return response(200, {}, { location: "https://upload.example/session" });
    ranges.push(init?.headers?.["Content-Range"] ?? "");
    const done = ranges.length > 1;
    return response(done ? 200 : 308, done ? { id: "file-1", name: "big.bin" } : "");
  };
  const file = await uploadDriveFile(
    { token: "tok", fetch },
    {
      name: "big.bin",
      mimeType: "application/octet-stream",
      body: new Uint8Array(300 * 1024),
      parentId: "folder-1",
      onProgress: (loaded, total) => progress.push(loaded / total),
    },
  );
  assert.equal(file.id, "file-1");
  assert.match(ranges[0] ?? "", /^bytes 0-262143\/307200$/);
  assert.equal(progress.at(-1), 1);
});

test("share keeps accepted readers and records a rejected address", async () => {
  const bodies: string[] = [];
  const fetch: DriveFetch = async (url, init) => {
    assert.match(url, /sendNotificationEmail=false/);
    const body = String(init?.body ?? "");
    bodies.push(body);
    if (body.includes("missing@example.com")) return response(400, "no");
    return response(200, { id: "perm" });
  };
  const result = await shareDriveFile(
    { token: "tok", fetch },
    { fileId: "file-1", shares: [{ email: "ada@example.com", role: "commenter" }, { email: "missing@example.com", role: "reader" }] },
  );
  assert.match(bodies.join("\n"), /"role":"commenter"/);
  assert.deepEqual(result.shared, ["ada@example.com"]);
  assert.deepEqual(result.rejected, ["missing@example.com"]);
});

test("sync adds a new reader and removes a reader who left the draft", async () => {
  const calls: string[] = [];
  const fetch: DriveFetch = async (url, init) => {
    calls.push(`${init?.method ?? "GET"} ${url}`);
    if ((init?.method ?? "GET") === "GET") {
      return response(200, {
        permissions: [
          { id: "owner", type: "user", role: "owner", emailAddress: "me@example.com" },
          { id: "old", type: "user", role: "reader", emailAddress: "old@example.com" },
          { id: "keep", type: "user", role: "reader", emailAddress: "ada@example.com" },
        ],
      });
    }
    if (init?.method === "DELETE") return response(204, "");
    return response(200, { id: "perm" });
  };
  await syncDriveReaders({ token: "tok", fetch }, { fileId: "file-1", readers: ["ada@example.com", "new@example.com"] });
  assert.ok(calls.some((call) => call.startsWith("DELETE ") && call.includes("/permissions/old")));
  assert.equal(calls.some((call) => call.startsWith("DELETE ") && call.includes("/permissions/keep")), false);
  assert.equal(calls.some((call) => call.startsWith("DELETE ") && call.includes("/permissions/owner")), false);
  assert.ok(calls.some((call) => call.startsWith("POST ") && call.includes("/permissions?")));
});

test("set share role patches an existing person and adds a missing one", async () => {
  const bodies: string[] = [];
  const fetch: DriveFetch = async (url, init) => {
    const method = init?.method ?? "GET";
    if (method === "GET") {
      return response(200, {
        permissions: [{ id: "perm-ada", type: "user", role: "reader", emailAddress: "ada@example.com" }],
      });
    }
    bodies.push(`${method} ${url} ${String(init?.body ?? "")}`);
    return response(200, { id: "perm" });
  };
  const listed = await listDriveShares({ token: "tok", fetch }, "file-1");
  assert.deepEqual(listed, [{ email: "ada@example.com", role: "reader" }]);
  await setDriveShareRole({ token: "tok", fetch }, { fileId: "file-1", email: "ada@example.com", role: "commenter" });
  await setDriveShareRole({ token: "tok", fetch }, { fileId: "file-1", email: "bea@example.com", role: "writer" });
  assert.match(bodies[0] ?? "", /PATCH/);
  assert.match(bodies[0] ?? "", /sendNotificationEmail=false/);
  assert.match(bodies[0] ?? "", /"role":"commenter"/);
  assert.match(bodies[1] ?? "", /POST/);
  assert.match(bodies[1] ?? "", /"role":"writer"/);
});

test("share throws when Drive fails for a reason other than the address", async () => {
  const fetch: DriveFetch = async () => response(500, "down");
  await assert.rejects(
    shareDriveFile({ token: "tok", fetch }, { fileId: "file-1", shares: [{ email: "ada@example.com", role: "reader" }] }),
    /down/,
  );
});

test("preview mapping keeps name, size, thumbnail and a Drive link", () => {
  const item = mapDrivePreviewItem({
    id: "file-1",
    name: "  Brief.pdf ",
    mimeType: "application/pdf",
    size: "2048",
    modifiedTime: "2026-12-20T10:00:00.000Z",
    thumbnailLink: "https://lh3.googleusercontent.com/thumb",
    iconLink: "https://drive-thirdparty.googleusercontent.com/icon",
  });
  assert.deepEqual(item, {
    id: "file-1",
    name: "Brief.pdf",
    mimeType: "application/pdf",
    isFolder: false,
    size: 2048,
    modifiedTime: "2026-12-20T10:00:00.000Z",
    thumbnailLink: "https://lh3.googleusercontent.com/thumb",
    iconLink: "https://drive-thirdparty.googleusercontent.com/icon",
    webViewLink: "https://drive.google.com/file/d/file-1/view",
  });
  assert.equal(mapDrivePreviewItem({ id: "bad id", name: "x" }), null);
  assert.equal(mapDrivePreviewItem(null), null);
});

test("folder preview lists children with thumbnails", async () => {
  const urls: string[] = [];
  const fetch: DriveFetch = async (url) => {
    urls.push(url);
    if (url.includes("/files/folder-1?")) {
      return response(200, {
        id: "folder-1",
        name: "Suns assets",
        mimeType: "application/vnd.google-apps.folder",
        webViewLink: "https://drive.google.com/drive/folders/folder-1",
      });
    }
    return response(200, {
      files: [
        { id: "file-1", name: "Deck", mimeType: "application/vnd.google-apps.presentation", thumbnailLink: "https://lh3.googleusercontent.com/t" },
        { id: "sub-1", name: "Photos", mimeType: "application/vnd.google-apps.folder" },
        { id: "bad id", name: "Skip" },
      ],
    });
  };
  const preview = await fetchDrivePreview({ token: "tok", fetch }, "folder-1");
  assert.equal(preview.item.isFolder, true);
  assert.deepEqual(preview.children.map((child) => child.name), ["Deck", "Photos"]);
  assert.equal(preview.children[0]?.thumbnailLink, "https://lh3.googleusercontent.com/t");
  const list = new URL(urls[1]!);
  assert.equal(list.searchParams.get("q"), "'folder-1' in parents and trashed=false");
  assert.match(list.searchParams.get("fields") ?? "", /thumbnailLink/);
});

test("file preview does not list children; 403/404 carry their status", async () => {
  let calls = 0;
  const okFetch: DriveFetch = async () => {
    calls += 1;
    return response(200, { id: "file-1", name: "Brief.pdf", mimeType: "application/pdf", size: "10" });
  };
  const preview = await fetchDrivePreview({ token: "tok", fetch: okFetch }, "file-1");
  assert.equal(calls, 1);
  assert.deepEqual(preview.children, []);

  for (const status of [403, 404]) {
    const denied: DriveFetch = async () => response(status, { error: { message: "no" } });
    await assert.rejects(fetchDrivePreview({ token: "tok", fetch: denied }, "file-1"), (error: unknown) => {
      assert.ok(error instanceof DriveApiError);
      assert.equal(error.status, status);
      return true;
    });
  }
});
