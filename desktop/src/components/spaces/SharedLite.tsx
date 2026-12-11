/**
 * Collaborative Spaces pieces that live outside the Spaces view (sidebar, thread header, context menu,
 * modal gate). Kept small: the modals themselves load on first open (SharedModals.tsx).
 */
import { useEffect, useMemo } from "react";
import { Ban, Layers, Plus, Users } from "lucide-react";
import type { Conversation } from "../../types";
import { getState as getAppState, actions, useAppSelector } from "../../store";
import { liveSpaces } from "../../spaces/spaceCloud";
import { matchSpace } from "../../spaces/spaceMatch";
import { buildSpace, getSpacesState, selfAddresses, spacesActions, useSpaces } from "../../spaces/spacesStore";
import { pendingInvites, scheduleSync, sharedActions, sharedView, startShared, useShared } from "../../spaces/sharedStore";
import { MenuItem, MenuSubmenu } from "../ContextMenu";
import { lazyView } from "../lazyView";
import { SpaceThumbView } from "./spaceUi";
import "./spaces.css";
import "./shared.css";

const SharedModalHost = lazyView(() => import("./SharedModals"), "SharedModalHost");

/** Mounted once in App: starts the shared pull after Spaces load and shows a modal when one is open. */
export function SharedModalGate() {
  const loaded = useSpaces((s) => s.loaded);
  const modal = useShared((s) => s.modal);
  const spaces = useSpaces((s) => s.spaces);
  const conversations = useAppSelector((s) => s.conversations);
  const snapshot = useShared((s) => s.snapshot);
  useEffect(() => {
    if (loaded) void startShared();
  }, [loaded]);
  // New mail, a rule change or a fresh snapshot: offer my matching threads again (debounced, checked per message in main).
  useEffect(() => {
    if (!loaded || !snapshot) return;
    for (const s of spaces) if (s.shared && !s.deletedAt) scheduleSync(s, 4000);
  }, [loaded, snapshot, spaces, conversations]);
  // A Space that already finished the 90-day search looks again, with no date cap, one time.
  useEffect(() => {
    if (!loaded) return;
    for (const s of spaces) {
      if (!s.shared || s.deletedAt || s.backfill.coveredKey.includes("share:full")) continue;
      if (s.backfill.status === "local" || s.backfill.status === "history") continue;
      void buildSpace(s.id);
    }
  }, [loaded, spaces]);
  return modal ? <SharedModalHost /> : null;
}

/** Sidebar: the people glyph that trails a shared Space's name (Figma "Shared" 12px). */
export function SharedSidebarGlyph() {
  return <Users size={12} strokeWidth={1.75} aria-label="Shared Space" className="cs-sidebar-glyph" />;
}

/** Collab/Pending Invite Card, under the sidebar Spaces folder. Review opens CS3. */
export function PendingInviteCards() {
  const snapshot = useShared((s) => s.snapshot);
  const invites = useMemo(() => (snapshot ? pendingInvites() : []), [snapshot]);
  if (invites.length === 0) return null;
  return (
    <div className="cs-layer" style={{ padding: "2px 4px 0" }}>
      {invites.slice(0, 3).map((inv) => {
        const id = inv.id;
        const name = inv.name;
        const inviter = inv.inviter_name || nameOf(inv.inviter_email);
        const domains = inv.rules?.domains ?? [];
        return (
          <div key={id} className="cs-invite-card">
            <div className="cs-invite-top">
              <SpaceThumbView space={{ name }} thumb={domains[0] ? { kind: "domain", domain: domains[0] } : { kind: "monogram", color: "green" }} />
              <div style={{ display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
                <span className="cs-invite-space sp-trunc">{name}</span>
                <span className="cs-invite-from sp-trunc">{inviter} invited you</span>
              </div>
              <span className="cs-new-dot" aria-label="New" />
            </div>
            <div className="cs-invite-actions">
              <button type="button" className="cs-invite-review" onClick={() => sharedActions.open({ kind: "join", inviteId: id })}>
                Review
              </button>
              <button type="button" className="cs-invite-decline" onClick={() => void sharedActions.decline(id)}>
                Decline
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function nameOf(email: string): string {
  const p = getAppState().people?.[email.toLowerCase()];
  if (p?.name && p.name !== p.email) return p.name;
  const local = email.split("@")[0] ?? email;
  return local.split(/[._-]+/).filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join(" ") || email;
}

/** Thread header: "Shared · N" when the open thread is in the selected shared Space. */
export function SharedThreadBadge({ conversationId }: { conversationId: string }) {
  const spacesOpen = getAppState().spacesOpen;
  const selectedId = useSpaces((s) => s.selectedId);
  const space = useSpaces((s) => s.spaces.find((x) => x.id === s.selectedId) ?? null);
  const reports = useShared((s) => s.reports);
  useShared((s) => s.snapshot);
  if (!spacesOpen || !selectedId || !space?.shared) return null;
  const view = sharedView(space.shared.spaceId);
  const root = reports[space.shared.spaceId]?.roots?.[conversationId];
  if (!view || !root || !view.threads.some((t) => t.rootKey === root)) return null;
  return (
    <span className="cs-layer" style={{ display: "inline-flex" }}>
      <span className="cs-pill is-shared" title={`Everyone in ${space.name} can see this thread`}>
        <Users aria-hidden />
        Shared · {view.members.length}
      </span>
    </span>
  );
}

/** CS5: "Add to Space ▸" and "Exclude from Space" rows for the thread context menu (after Move). */
export function SpaceMenuItems({ conversation, onClose }: { conversation: Conversation; onClose: () => void }) {
  const all = useSpaces((s) => s.spaces);
  const spaces = useMemo(() => liveSpaces(all), [all]);
  const inSpaces = useMemo(() => {
    const app = getAppState();
    const source = { conversations: [conversation], messages: app.messages, people: app.people, gmailLabels: app.gmailLabels, self: selfAddresses(), events: [] };
    const hit = new Set<string>();
    for (const s of spaces) if (matchSpace(s, source).threadIds.has(conversation.id)) hit.add(s.id);
    return hit;
  }, [spaces, conversation]);
  if (spaces.length === 0) return null;
  const selected = getSpacesState().selectedId;
  const sharedIn = spaces.filter((s) => s.shared && inSpaces.has(s.id));
  const excludeFrom = sharedIn.find((s) => s.id === selected) ?? sharedIn[0] ?? null;
  const run = (fn: () => void) => {
    fn();
    onClose();
  };
  return (
    <>
      <MenuSubmenu label="Add to Space" icon={<Layers size={14} strokeWidth={1.75} />}>
        <div className="menu-kicker">Add to Space</div>
        {spaces.map((s) => {
          const here = inSpaces.has(s.id);
          const manual = (s.manualThreads ?? []).includes(conversation.id);
          return (
            <MenuItem
              key={s.id}
              icon={<span className="sidebar-space-mark"><SpaceThumbView space={s} thumb={s.thumb} /></span>}
              hint={here && !manual ? "Matched" : undefined}
              checked={here}
              onClick={() => {
                if (here) return;
                run(() => {
                  if (s.shared) sharedActions.open({ kind: "add", localId: s.id, threadId: conversation.id });
                  else spacesActions.setManualThreads(s.id, (ids) => [...ids, conversation.id]);
                });
              }}
            >
              {s.name}
            </MenuItem>
          );
        })}
        <MenuItem
          icon={<Plus size={14} strokeWidth={1.75} />}
          onClick={() =>
            run(() => {
              const id = spacesActions.create();
              spacesActions.setManualThreads(id, () => [conversation.id]);
              actions().openSpaces();
            })
          }
        >
          New Space…
        </MenuItem>
      </MenuSubmenu>
      {excludeFrom ? (
        <MenuItem
          icon={<Ban size={14} strokeWidth={1.75} />}
          hint={excludeFrom.name}
          onClick={() => run(() => sharedActions.open({ kind: "exclude", localId: excludeFrom.id, threadId: conversation.id }))}
        >
          Exclude from Space
        </MenuItem>
      ) : null}
    </>
  );
}
