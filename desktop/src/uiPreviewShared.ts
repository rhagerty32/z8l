/**
 * Collaborative Spaces fixtures for UI preview only (`?spaces=shared-*`). Mirrors the Figma frames in
 * section 311:295172 (CS1–CS6d). Nothing here reaches the main process.
 */
import type { SharedSnapshotWire, SharedThreadPlanWire } from "./desktopApi.ts";
import type { SharedModal, SharedState } from "./spaces/sharedStore.ts";
import type { Space } from "./spaces/spaceTypes.ts";

const SPACE = "6f1c2a7e-0b1d-4c3e-9a51-3e0f6a2b7c10"; // PREVIEW_SPACE_IDS.epgs
const U = {
  ryan: "00000000-0000-4000-8000-000000000001",
  tanner: "00000000-0000-4000-8000-000000000002",
  jessa: "00000000-0000-4000-8000-000000000003",
  owen: "00000000-0000-4000-8000-000000000004",
};
const hex = (n: number) => n.toString(16).padStart(64, "0");
const iso = (daysAgo: number, h: number, m = 0) => {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  d.setHours(h, m, 0, 0);
  return d.toISOString();
};
const blob = (n: number) => `10000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;

/** Root keys the preview sync report maps local fixture threads to. */
const LOCAL_ROOTS: Record<string, string> = { "ep-fees": hex(1), "ep-signed": hex(2), "ep-model": hex(3) };

type Msg = { key: number; root: number; subject: string; from: string; name: string; at: string; snippet: string; body?: number; sources: string[]; files?: { name: string; size: number; blob?: number; pinned?: boolean }[] };

const MESSAGES: Msg[] = [
  // threads I share too (fold into my local rows)
  { key: 1, root: 1, subject: "Re: Fees & Revenue Share", from: "carly@evolutionpgs.com", name: "Carly Ruiz", at: iso(0, 9, 12), snippet: "Looping in Ashley for the signed schedule.", body: 1, sources: [U.ryan, U.tanner] },
  { key: 2, root: 2, subject: "Signed portal fee schedule", from: "ashley@evolutionpgs.com", name: "Ashley Moore", at: iso(6, 10, 0), snippet: "Signed copy attached.", body: 2, sources: [U.ryan] },
  // teammate-only threads
  { key: 10, root: 10, subject: "DoubleTree Nashville crew", from: "lorenzo@evolutionpgs.com", name: "Lorenzo Vitale", at: iso(97, 7, 58), snippet: "Crew list for the 14th.", body: 10, sources: [U.tanner] },
  { key: 11, root: 10, subject: "Re: DoubleTree Nashville crew", from: "tanner@spotparking.com", name: "Tanner Pratt", at: iso(96, 10, 14), snippet: "Attached the site plan.", body: 11, sources: [U.tanner], files: [{ name: "DoubleTree-Nashville-Site-Plan.pdf", size: 1_200_000, blob: 20, pinned: true }] },
  { key: 12, root: 10, subject: "Re: DoubleTree Nashville crew", from: "tanner@spotparking.com", name: "Tanner Pratt", at: iso(58, 15, 22), snippet: "Updated headcount.", body: 12, sources: [U.tanner] },
  { key: 13, root: 10, subject: "Re: DoubleTree Nashville crew", from: "lorenzo@evolutionpgs.com", name: "Lorenzo Vitale", at: iso(0, 8, 40), snippet: "Crew confirmed for the 14th. Permits are filed, so plan to start on the east lanes.", body: 13, sources: [U.tanner] },
  { key: 20, root: 20, subject: "November portal invoice", from: "ashley@evolutionpgs.com", name: "Ashley Moore", at: iso(2, 11, 5), snippet: "Attached the November invoice for the portal.", body: 20, sources: [U.jessa], files: [{ name: "EPGS-Nov-Invoice.pdf", size: 210_000, blob: 21 }] },
  { key: 30, root: 30, subject: "Nashville site walk", from: "lorenzo@evolutionpgs.com", name: "Lorenzo Vitale", at: iso(4, 9, 0), snippet: "Meet at the north gate.", body: 30, sources: [U.tanner] },
  { key: 40, root: 40, subject: "New Bern pilot deck", from: "dana.price@evolutionpgs.com", name: "Dana Price", at: iso(7, 14, 0), snippet: "Deck for the New Bern pilot.", body: 40, sources: [U.jessa], files: [{ name: "New-Bern-Pilot.pdf", size: 3_400_000, blob: 22 }] },
  { key: 50, root: 50, subject: "Weekend ops coverage", from: "marcus.hale.ops@gmail.com", name: "Marcus Hale", at: iso(11, 9, 30), snippet: "Need two more for Saturday.", body: 50, sources: [U.owen] },
  { key: 60, root: 60, subject: "RevPASS onboarding", from: "joshua.lane@evolutionpgs.com", name: "Joshua Lane", at: iso(99, 13, 0), snippet: "Welcome aboard.", body: 60, sources: [U.owen] },
  { key: 70, root: 70, subject: "EPGS master agreement", from: "carly@evolutionpgs.com", name: "Carly Ruiz", at: iso(104, 10, 0), snippet: "Executed agreement attached.", body: 70, sources: [U.tanner] },
];
const ARCHIVED_TTL = new Set([10, 11, 60, 70]);
const ARCHIVED_STORAGE = new Set([12, 50]);
const PINNED_MSGS = new Set([70]);

function snapshot(mode: string): SharedSnapshotWire {
  const storageNear = mode === "shared-storage";
  const join = mode.startsWith("shared-join") || mode === "shared-pending";
  const members = [
    { space_id: SPACE, user_id: U.ryan, email: "ryan@spotparking.com", role: "owner", status: "active", contribute: true },
    { space_id: SPACE, user_id: U.tanner, email: "tanner@spotparking.com", role: "member", status: "active", contribute: true },
    { space_id: SPACE, user_id: U.jessa, email: "jessa@spotparking.com", role: "member", status: "active", contribute: true },
    { space_id: SPACE, user_id: U.owen, email: "owen@spotparking.com", role: "member", status: "active", contribute: true },
  ];
  const lastMember = mode === "shared-last";
  const blobs: Record<string, unknown>[] = [];
  for (const m of MESSAGES) {
    if (m.body) blobs.push({ id: blob(m.body), kind: "body", tier: ARCHIVED_TTL.has(m.key) ? "archived" : ARCHIVED_STORAGE.has(m.key) ? "archived" : PINNED_MSGS.has(m.key) ? "pinned" : "hot", archived_reason: ARCHIVED_TTL.has(m.key) ? "ttl" : ARCHIVED_STORAGE.has(m.key) ? "storage" : null, size: 4000 });
    for (const f of m.files ?? []) if (f.blob) blobs.push({ id: blob(f.blob), kind: "attachment", tier: f.pinned ? "pinned" : "hot", archived_reason: null, size: f.size });
  }
  const rows = {
    space: {
      id: SPACE,
      org_domain: "spotparking.com",
      name: "EPGS",
      description: "Evolution Parking & Guest Services and RevPASS",
      rules: { domains: ["evolutionpgs.com", "parkrevpass.com"], emails: ["marcus.hale.ops@gmail.com"], exclusions: ["noreply@evolutionpgs.com", "billing@evolutionpgs.com"] },
      stats: [
        { user_id: U.ryan, threads: 63, messages: 412 },
        { user_id: U.tanner, threads: 41, messages: 260 },
        { user_id: U.jessa, threads: 18, messages: 95 },
        { user_id: U.owen, threads: 7, messages: 31 },
      ],
      storage: {
        space_bytes_hot: storageNear ? 1_900_000_000 : 528_000_000,
        space_bytes_pinned: 312_000_000,
        files: 312,
        pinned_files: 14,
        bucket_bytes: storageNear ? 9_000_000_000 : 2_400_000_000,
        budget_bytes: 10_000_000_000,
        alert_bytes: 7_000_000_000,
        evict_trigger_bytes: 9_000_000_000,
        evict_target_bytes: 8_000_000_000,
        max_file_bytes: 52_428_800,
      },
    },
    me: members[0]!,
    members: lastMember ? members.slice(0, 1) : members,
    invites: lastMember
      ? []
      : [
          { id: "20000000-0000-4000-8000-000000000001", invited_email: "maddie@spotparking.com", shown_email: "maddie@spotparking.com", status: "pending", created_at: iso(0, 9, 31), expires_at: iso(-7, 9, 31) },
          { id: "20000000-0000-4000-8000-000000000002", invited_email: "lena@northfieldadvisors.com", shown_email: "lena@northfieldadvisors.com", status: "pending", created_at: iso(1, 16, 0), expires_at: iso(-6, 16, 0) },
        ],
    messages: MESSAGES.map((m) => ({ space_id: SPACE, msg_key: hex(m.key), root_key: hex(m.root), subject: m.subject, from_addr: m.from, from_name: m.name, to_addrs: ["tanner@spotparking.com"], cc_addrs: [], sent_at: m.at, snippet: m.snippet, body_blob: m.body ? blob(m.body) : null, attachment_count: m.files?.length ?? 0 })),
    attachments: MESSAGES.flatMap((m) => (m.files ?? []).map((f, idx) => ({ space_id: SPACE, msg_key: hex(m.key), idx, filename: f.name, mime: "application/pdf", size: f.size, blob_id: f.blob ? blob(f.blob) : null, skipped_reason: null }))),
    sources: MESSAGES.flatMap((m) => m.sources.map((u) => ({ space_id: SPACE, msg_key: hex(m.key), user_id: u }))),
    pins: [
      ...MESSAGES.flatMap((m) => (m.files ?? []).filter((f) => f.pinned).map((f) => ({ id: `p-${m.key}`, space_id: SPACE, msg_key: hex(m.key), blob_id: f.blob ? blob(f.blob) : null, pinned_by: U.tanner }))),
      ...[...PINNED_MSGS].map((k) => ({ id: `pm-${k}`, space_id: SPACE, msg_key: hex(k), blob_id: null, pinned_by: U.tanner })),
      { id: "pm-2", space_id: SPACE, msg_key: hex(2), blob_id: null, pinned_by: U.ryan },
    ],
    blobs,
    activity: [
      { id: 4, at: iso(0, 9, 31), kind: "invite", actor: U.ryan, n: 1 },
      { id: 3, at: iso(2, 12, 0), kind: "join", actor: U.jessa },
      { id: 2, at: iso(3, 15, 0), kind: "exclude", actor: U.tanner, n: 1 },
      { id: 1, at: iso(4, 3, 17), kind: "archived", actor: null, n: 14 },
    ],
    overrides: [
      { space_id: SPACE, key_type: "thread", key: hex(900), mode: "excluded", set_by: U.ryan, set_at: iso(1, 10, 0) },
      { space_id: SPACE, key_type: "thread", key: hex(901), mode: "excluded", set_by: U.ryan, set_at: iso(2, 10, 0) },
    ],
    labels: [
      { space_id: SPACE, key: hex(900), set_by: U.ryan, label: "Re: Q1 comp review", sender: "Carly Ruiz", sent_at: iso(22, 10, 0) },
      { space_id: SPACE, key: hex(901), set_by: U.ryan, label: "Fwd: Insurance renewal quote", sender: "Marcus Hale", sent_at: iso(38, 10, 0) },
    ],
  };
  if (join) {
    return {
      userId: U.ryan,
      hd: "spotparking.com",
      spaces: [],
      invites: [
        {
          invite_id: "30000000-0000-4000-8000-000000000001",
          space_id: SPACE,
          name: "EPGS",
          description: "Evolution Parking & Guest Services and RevPASS",
          org_domain: "spotparking.com",
          inviter_email: "ryan@spotparking.com",
          inviter_name: "Ryan Hagerty",
          member_count: 4,
          rules: rows.space.rules,
          status: "pending",
        },
      ],
    };
  }
  return { userId: U.ryan, hd: "spotparking.com", spaces: [rows], invites: [] };
}

export function sharedPreviewSeed(mode: string): {
  state: Partial<SharedState>;
  linkEpgs: boolean;
  plans: Record<string, SharedThreadPlanWire>;
  leave: Record<string, unknown>;
} {
  const join = mode.startsWith("shared-join") || mode === "shared-pending";
  let modal: SharedModal | null = null;
  if (mode === "shared-invite") modal = { kind: "invite", localId: SPACE };
  if (mode === "shared-join" || mode === "shared-join-loading") modal = { kind: "join", inviteId: "30000000-0000-4000-8000-000000000001" };
  if (mode === "shared-add") modal = { kind: "add", localId: SPACE, threadId: "ep-signed" };
  if (mode === "shared-exclude") modal = { kind: "exclude", localId: SPACE, threadId: "ep-signed" };
  if (mode === "shared-leave" || mode === "shared-last") modal = { kind: "leave", localId: SPACE };
  const snap = snapshot(mode);
  return {
    linkEpgs: !join,
    state: {
      snapshot: snap,
      modal,
      reports: join ? {} : { [SPACE]: { committed: 0, have: 0, refused: {}, unshared: 0, roots: LOCAL_ROOTS, excluded: [] } },
      openShared: mode === "shared-reader" ? { [SPACE]: hex(10) } : {},
      roster: [
        { email: "ryan@spotparking.com", userId: U.ryan },
        { email: "tanner@spotparking.com", userId: U.tanner },
        { email: "jessa@spotparking.com", userId: U.jessa },
        { email: "owen@spotparking.com", userId: U.owen },
        { email: "maddie.larsen@spotparking.com", userId: "00000000-0000-4000-8000-000000000005" },
      ],
      bodies: Object.fromEntries(
        MESSAGES.filter((m) => m.body && !ARCHIVED_TTL.has(m.key) && !ARCHIVED_STORAGE.has(m.key)).map((m) => [blob(m.body!), { status: "ok" as const, text: m.snippet }]),
      ),
    },
    plans: {
      "ep-signed": {
        rootKey: hex(2),
        messages: [
          { key: hex(200), from: "ryan.hagerty@gmail.com", fromName: "You → Tanner", sentAt: iso(6, 12, 0), snippet: "", refusal: "internal_only" },
          { key: hex(201), from: "carly@evolutionpgs.com", fromName: "Carly Ruiz", sentAt: iso(6, 11, 0), snippet: "Approved on our side. Billing starts the 1st.", refusal: null },
          { key: hex(202), from: "ashley@evolutionpgs.com", fromName: "Ashley Moore", sentAt: iso(6, 10, 0), snippet: "Signed copy attached. Carly countersigned this morning…", refusal: null },
        ],
      },
    },
    leave: { threads_leave: 22, threads_stay: 41, messages_leave: 148, pins_dropped: 3, is_owner: true, is_last_member: mode === "shared-last", space_bytes: 840_000_000, pinned_bytes: 312_000_000, space_threads: 186 },
  };
}

/** The EPGS fixture Space, linked to its shared Space. */
export function linkPreviewSpace(space: Space): Space {
  return { ...space, shared: { spaceId: SPACE, role: "owner", orgDomain: "spotparking.com" }, rules: { ...space.rules, keywordRules: [] } };
}

/** Teammates' display names, as Gmail would know them. */
export function previewPeople(): Record<string, import("./types.ts").Person> {
  const p = (name: string, email: string, color: import("./types.ts").PersonColor) => ({ name, email, initials: name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase(), color });
  return Object.fromEntries(
    [
      p("Ryan Hagerty", "ryan@spotparking.com", "green"),
      p("Tanner Pratt", "tanner@spotparking.com", "orange"),
      p("Jessa Kimball", "jessa@spotparking.com", "purple"),
      p("Owen Barlow", "owen@spotparking.com", "pink"),
      p("Maddie Larsen", "maddie@spotparking.com", "green"),
      p("Maddie Larsen", "maddie.larsen@spotparking.com", "green"),
    ].map((x) => [x.email, x]),
  );
}
