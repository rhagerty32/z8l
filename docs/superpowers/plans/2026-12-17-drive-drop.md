# Drive drop for files over 20 MB

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Finder drop on the left of a thread attaches the file. A drop on the right uploads it to the sender's Google Drive and puts a link in the draft. A file over 20 MB never becomes an email attachment. It takes the Drive path even when it lands on the left.

**Architecture:** The renderer only decides the side and the size. The main process uploads, creates the folder, and sets readers. Sign-in does not grow. The first Drive drop calls the existing `grantScopes` path for `drive.file`. The folder picker is Google's Picker, opened once to choose a folder the app may use. After that, a small z8l modal confirms that folder or one the app created. A full browser of every Drive folder is out of this plan.

**Tech Stack:** Electron main process, Drive REST v3, incremental OAuth in `desktop/electron/oauth.ts`, the current thread drop in `desktop/src/attachmentDrop.ts`.

## Global Constraints

- One file at or under 20 MB (`20 * 1024 * 1024`) may be an attachment. A larger file goes to Drive.
- Gmail still rejects a message whose total size is over 25 MB. Several small attachments can still fail at send. This plan does not change that send check.
- Do not add Drive to `GMAIL_SCOPES` in `desktop/electron/config.ts`. Ask with `grantScopes` the first time a drop needs Drive.
- Scope is `https://www.googleapis.com/auth/drive.file`. Do not request `https://www.googleapis.com/auth/drive`.
- Share with To and Cc only, role `reader`, `sendNotificationEmail: false`. Never share with Bcc. Drive shows every reader on the file.
- Do not set the file to "anyone with the link". If Google rejects an address, leave that person off the file and say so in the draft.
- The link is text in the draft body. It is not a Gmail attachment.
- npm only. No new Drive SDK package. Use `fetch` against the Drive REST API.

---

## Decisions

### Why `drive.file`

`drive.file` lets the app create files and folders, upload into a folder the user picked, and set permissions on those files. Google treats it as the narrow file scope. The full `drive` scope is restricted. A restricted scope needs a Google security assessment before normal users can consent.

`drive.file` cannot list the user's whole Drive. That is why the first choice of an existing folder is Google's Picker. The Picker returns a folder id the app is then allowed to use. z8l can also create its own folder, named by the setting, with no Picker.

### Left and right

The thread pane is one drop target today (`useAttachmentDrop` in `desktop/src/attachmentDrop.ts`, wired on the `thread-pane` section in `desktop/src/components/Thread.tsx`). Split that target by the pointer:

- Left half: **Attach to message**. Files at or under 20 MB use the current attach path. A larger file does not attach. It uploads to Drive, and the overlay says that before the drop.
- Right half: **Upload to Drive**. Every file uploads, including small ones.

A folder is still refused. A program file (`.exe`, `.bat`) is still refused. The list rows stay attach-only. They do not grow a Drive side.

### Folder setting

Two values, stored with the other app prefs (`desktop/src/appPrefs.ts`):

- `driveFolderMode`: `"always"` or `"ask"`.
- `driveFolder`: `{ id: string; name: string } | null`.

`always` uploads into `driveFolder`. When that id is empty, create a folder named `z8l` in My Drive, save it, and use it. `ask` opens the confirm modal before each upload. The modal offers the saved folder, a new app-created folder, and "Choose another folder" which opens the Picker. The chosen folder becomes the saved folder when the mode is `always`. In `ask` mode the choice is for that upload only unless the user ticks "Use this folder next time".

### What lands in the draft

After a successful upload, insert one line in the composer body:

`File: <name> — <https://drive.google.com/file/d/FILE_ID/view>`

Show a toast with the file name. A failed upload leaves the draft unchanged and shows an error toast. Do not attach the bytes when the upload fails.

---

## File map

| File | Job |
| --- | --- |
| `desktop/electron/driveApi.ts` | Create folder, resumable upload, add readers. No Electron imports. |
| `desktop/electron/driveApi.test.ts` | HTTP fixtures for those three calls. |
| `desktop/electron/driveFolder.ts` | Load and save the folder mode and the folder id. |
| `desktop/electron/oauth.ts` | No change. Callers use `grantScopes`. |
| `desktop/electron/main.ts` | IPC: `z8l:drive-upload`, `z8l:drive-choose-folder`, `z8l:drive-folder-prefs`. |
| `desktop/electron/preload.cjs` | Expose those three methods. |
| `desktop/src/desktopApi.ts` | Types for the same methods. |
| `desktop/src/driveDrop.ts` | 20 MB rule, left vs right, overlay copy. |
| `desktop/src/driveDrop.test.ts` | The rule and the side choice. |
| `desktop/src/attachmentDrop.ts` | Pass the pointer X into the drop. |
| `desktop/src/components/Thread.tsx` | Two overlay titles. |
| `desktop/src/components/DriveFolderModal.tsx` | Confirm folder, create folder, open the Picker. |
| `desktop/src/components/SettingsGeneral.tsx` | Mode control and the current folder name. |
| `desktop/src/appPrefs.ts` | `driveFolderMode` and `driveFolder`. |

---

### Task 1: Size and side

**Files:**
- Create: `desktop/src/driveDrop.ts`
- Test: `desktop/src/driveDrop.test.ts`

**Interfaces:**
- Produces: `DRIVE_FILE_LIMIT` (20 MB), `dropSide(pointerX, paneLeft, paneWidth): "attach" | "drive"`, `attachOrDrive(byteCount, side): "attach" | "drive"`.

- [ ] **Step 1: Write the failing test**

```ts
import assert from "node:assert/strict";
import test from "node:test";
import { DRIVE_FILE_LIMIT, attachOrDrive, dropSide } from "./driveDrop.ts";

test("the left half attaches and the right half uploads", () => {
  assert.equal(dropSide(10, 0, 100), "attach");
  assert.equal(dropSide(50, 0, 100), "drive");
  assert.equal(dropSide(49, 0, 100), "attach");
});

test("a file over 20 MB uploads even on the attach side", () => {
  assert.equal(DRIVE_FILE_LIMIT, 20 * 1024 * 1024);
  assert.equal(attachOrDrive(DRIVE_FILE_LIMIT, "attach"), "attach");
  assert.equal(attachOrDrive(DRIVE_FILE_LIMIT + 1, "attach"), "drive");
  assert.equal(attachOrDrive(100, "drive"), "drive");
});
```

- [ ] **Step 2: Run the test and confirm it fails**

Run: `node --experimental-strip-types --test src/driveDrop.test.ts` from `desktop/`.

Expected: FAIL because `./driveDrop.ts` does not exist.

- [ ] **Step 3: Implement the two functions**

`dropSide` returns `"attach"` when `pointerX` is strictly less than `paneLeft + paneWidth / 2`. Otherwise it returns `"drive"`.

`attachOrDrive` returns `"drive"` when `side` is `"drive"` or `byteCount` is greater than `DRIVE_FILE_LIMIT`. Otherwise it returns `"attach"`.

- [ ] **Step 4: Run the test and confirm it passes**

---

### Task 2: Drive HTTP

**Files:**
- Create: `desktop/electron/driveApi.ts`
- Test: `desktop/electron/driveApi.test.ts`

**Interfaces:**
- Consumes: an injected `fetch` and a bearer token.
- Produces:
  - `createDriveFolder(args: { token: string; name: string; parentId?: string }): Promise<{ id: string; name: string }>`
  - `uploadDriveFile(args: { token: string; name: string; mimeType: string; body: Uint8Array; parentId: string }): Promise<{ id: string; name: string; url: string }>`
  - `shareDriveFile(args: { token: string; fileId: string; readers: string[] }): Promise<{ shared: string[]; rejected: string[] }>`

- [ ] **Step 1: Write tests against a fake fetch**

Create folder: `POST https://www.googleapis.com/drive/v3/files` with `mimeType: "application/vnd.google-apps.folder"`, `name`, and `parents` when `parentId` is set. Response `{ id, name }`.

Upload: start a resumable session with `POST https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable` and metadata `{ name, parents: [parentId] }`. Then `PUT` the bytes to the `Location` header. Response `{ id, name }`. `url` is `https://drive.google.com/file/d/${id}/view`.

Share: one `POST https://www.googleapis.com/drive/v3/files/${id}/permissions` per address. Body `{ role: "reader", type: "user", emailAddress }`. Query `sendNotificationEmail=false`. A 200 adds the address to `shared`. A 400 or 404 adds it to `rejected`. Other statuses throw.

- [ ] **Step 2: Run the electron test and confirm it fails, then implement until it passes**

Run: `npx tsc -p tsconfig.electron.json && node --test electron-dist/driveApi.test.js` from `desktop/`.

---

### Task 3: Ask for the scope, then upload

**Files:**
- Modify: `desktop/electron/main.ts`
- Modify: `desktop/electron/preload.cjs`
- Modify: `desktop/src/desktopApi.ts`

**Interfaces:**
- Consumes: `grantScopes` from `desktop/electron/oauth.ts`, `readDroppedFile` path behavior already in the preload, `createDriveFolder`, `uploadDriveFile`, `shareDriveFile`.
- Produces:
  - `driveUpload(input: { filePath: string; parentId: string | null; readers: string[] }): Promise<{ url: string; name: string; shared: string[]; rejected: string[] }>`
  - `driveEnsureFolder(name: string): Promise<{ id: string; name: string }>`
  - `drivePickFolder(): Promise<{ id: string; name: string } | null>`

- [ ] **Step 1: Call `grantScopes(["https://www.googleapis.com/auth/drive.file"])` before any Drive request**

Use the same pattern as `GMAIL_SETTINGS_SCOPE` in `desktop/electron/syncWorker.ts`. A cancel from the Google window returns a normal error string to the renderer. It does not crash the drop.

- [ ] **Step 2: Upload from the file path**

The renderer passes the path the preload already gets from `webUtils.getPathForFile`. Refuse a directory. Refuse a missing file. Reuse the 35 MB read cap only as a memory guard for the bytes in this process. The product limit for "attach vs Drive" stays 20 MB and is decided in the renderer before this call.

- [ ] **Step 3: Picker**

`drivePickFolder` opens a `BrowserWindow` to the Google Picker in folder-select mode (`google.picker.ViewId.FOLDERS`, `setSelectFolderEnabled(true)`). The page posts the picked folder id and name back over IPC and the window closes. Cancel resolves `null`.

The Picker needs a browser API key from the same Google Cloud project as the desktop client. Read it from `GOOGLE_PICKER_API_KEY`. When the key is missing, the button is disabled and the copy says the key is not set. Creating the app's own `z8l` folder does not need the key.

Enable the Google Drive API and the Google Picker API on that Cloud project. Add the key's restriction for the Picker origin used by the small window.

---

### Task 4: Prefs and the confirm modal

**Files:**
- Modify: `desktop/src/appPrefs.ts`
- Create: `desktop/src/components/DriveFolderModal.tsx`
- Modify: `desktop/src/components/SettingsGeneral.tsx`

**Interfaces:**
- Consumes: `driveEnsureFolder`, `drivePickFolder`.
- Produces: `driveFolderMode` and `driveFolder` on the prefs object. `DriveFolderModal` returns `{ id, name } | null`.

- [ ] **Step 1: Persist the two prefs next to the download-folder controls**

Default mode is `"always"`. Default folder is `null`. Settings shows the folder name, a control for Always / Ask every time, and a button that opens the modal.

- [ ] **Step 2: Modal**

The modal lists the saved folder, a row to create a folder with a typed name, and "Choose another folder". Create calls `driveEnsureFolder`. Choose calls `drivePickFolder`. Confirm returns the folder. Cancel returns `null` and the drop does nothing.

---

### Task 5: Wire the thread drop

**Files:**
- Modify: `desktop/src/attachmentDrop.ts`
- Modify: `desktop/src/components/Thread.tsx`

**Interfaces:**
- Consumes: `dropSide`, `attachOrDrive`, `DriveFolderModal`, `driveUpload`, the draft's To and Cc.

- [ ] **Step 1: On dragover, set the side from `event.clientX` and the pane rect**

Left overlay title: `Attach to message`. When the drag is over 20 MB, the left title becomes `Over 20 MB — upload to Drive`. Right overlay title: `Upload to Drive`. The count pill stays.

- [ ] **Step 2: On drop, branch**

`attach` and under the limit: the current `addOsFilesToThread` path.

`drive`, or over the limit: resolve the folder (saved folder, or the modal when mode is `ask` or the folder is missing). Collect To and Cc emails. Call `driveUpload`. Insert the link line into the reply body. Toast `Uploaded <name>`. When `rejected` is not empty, add a second line under the link: `Not shared with: <addresses>`. Those people still see the link in the mail, and Drive will refuse them until someone shares it by hand.

A cancelled modal or a cancelled Google consent leaves the draft as it was.

---

## Out of this plan

- Browsing every folder the user owns. That needs the restricted `drive` scope.
- Sharing with Bcc.
- Public link sharing.
- A Drive side on list rows.
- Splitting one oversized message into several Drive files at send time. The 20 MB rule is per file, at drop time.
