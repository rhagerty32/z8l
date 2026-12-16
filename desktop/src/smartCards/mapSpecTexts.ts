import type { SmartCardGalleryEntry } from "./gallerySpec.ts";
import type { MessageSmartCard, SmartCardConfidence, SmartCardDisplay } from "./types.ts";

function normState(state: string): string {
  return state.replace(/\s*·\s*/g, "-").replace(/\s+/g, "-").toLowerCase();
}

function base(state: string): { confidence: SmartCardConfidence; display: SmartCardDisplay } {
  const low = normState(state) === "low-confidence";
  return { confidence: low ? "low" : "high", display: low ? "fallback" : "card" };
}

/** Build a typed smart card from a gallery spec row (Figma example strings). */
export function smartCardFromGallery(entry: SmartCardGalleryEntry): MessageSmartCard {
  const t = entry.texts;
  const b = base(entry.state);
  const state = normState(entry.state);

  switch (entry.kind) {
    case "drive": {
      const note =
        state === "edit-with-note" ? t.find((s) => s.startsWith("Here")) ?? t[9] : undefined;
      return {
        kind: "drive",
        ...b,
        state: state as "edit-with-note" | "comment-no-note" | "view-no-note",
        brandLabel: t[0] ?? "Google Drive",
        eventLabel: t[1] ?? "",
        fileName: t[2] ?? "",
        fileMeta: t[3] ?? "",
        sharerInitials: t[4] ?? "",
        sharerName: t[5] ?? "",
        permission: t[7] ?? "",
        shareScope: t[8] ?? "",
        note,
      };
    }
    case "github": {
      const commented = state === "commented";
      return {
        kind: "github",
        ...b,
        state: state as GithubSmartCardState,
        statusLabel: t[2] ?? "",
        title: t[3] ?? "",
        prNumber: t[4] ?? "",
        repoPath: t[5] ?? "",
        branchLine: t[6] ?? "",
        actorInitials: t[7] ?? "",
        actorName: t[8] ?? "",
        actionLine: commented ? "commented" : (t[9] ?? ""),
        fileCount: commented ? (t[10] ?? "") : (t[10] ?? ""),
        additions: t[commented ? 11 : 11] ?? "",
        deletions: t[commented ? 12 : 12] ?? "",
        commentAuthor: commented ? t[14] : undefined,
        commentTime: commented ? t[15] : undefined,
        commentBody: commented ? t[16] : undefined,
      };
    }
    case "linear": {
      const commented = state === "commented";
      if (commented) {
        const fields: { label: string; value: string }[] = [];
        for (let i = 5; i + 1 < t.length; i += 2) {
          const label = t[i];
          if (label === "CR" || label === "Open issue") break;
          if (label && t[i + 1] && !label.includes("min ago")) fields.push({ label, value: t[i + 1]! });
        }
        return {
          kind: "linear",
          ...b,
          state: "commented",
          headerKind: t[1] ?? "New comment",
          statusPill: t[2] ?? "",
          issueId: t[3] ?? "",
          title: t[4] ?? "",
          fields,
          commentAuthor: t[15] ?? "",
          commentTime: t[16] ?? "",
          commentBody: t[17] ?? "",
        };
      }
      const fields: { label: string; value: string }[] = [];
      for (let i = 10; i + 1 < t.length; i += 2) {
        const label = t[i];
        if (!label || label === "Open issue") break;
        fields.push({ label, value: t[i + 1] ?? "" });
      }
      return {
        kind: "linear",
        ...b,
        state: "status-changed",
        headerKind: t[1] ?? "",
        statusPill: t[2] ?? "",
        issueId: t[3] ?? "",
        title: t[4] ?? "",
        actorInitials: t[5] ?? "",
        actorName: t[6] ?? "",
        moveFrom: t[8] ?? "",
        moveTo: t[9] ?? "",
        fields,
      };
    }
    case "figma": {
      return {
        kind: "figma",
        ...b,
        state: state as "new-comment" | "you-replied",
        fileTitle: t[2] ?? "",
        frameLabel: t[3] ?? "",
        frameName: t[4] ?? "",
        actorInitials: t[6] ?? t[5] ?? "",
        actorName: t[7] ?? "",
        commentTime: t[8] ?? "",
        commentBody: t[9] ?? "",
      };
    }
    case "newsletter": {
      return {
        kind: "newsletter",
        ...b,
        state: state as "default" | "unsubscribed",
        publication: t[0] ?? "",
        channelLabel: t[1] ?? "",
        headline: t[2] ?? "",
        preview: t[3] ?? "",
        authorInitials: t[4] ?? "",
        authorName: t[5] ?? "",
        readTime: t[6] ?? "",
        unsubscribedLabel: state === "unsubscribed" ? (t[10] ?? "Unsubscribed") : undefined,
      };
    }
    case "order": {
      const stepStart = t.findIndex((s) => s === "Ordered" && t.indexOf(s) !== 2);
      const steps =
        stepStart >= 0 ? t.slice(stepStart, stepStart + 4) : ["Ordered", "Shipped", "Out for delivery", "Delivered"];
      const actions = t.filter((s) => s === "View order" || s === "Track package");
      return {
        kind: "order",
        ...b,
        state: state as "ordered" | "shipped" | "delivered",
        retailer: t[0] ?? "",
        orderId: t[1] ?? "",
        statusLabel: t[2] ?? "",
        arrival: t[3] ?? "",
        thumbOverflow: t[4]?.startsWith("+") ? t[4] : undefined,
        total: t[5] ?? "",
        itemCount: t[6] ?? "",
        steps,
        primaryAction: actions[0] ?? "View order",
        secondaryAction: actions[1],
      };
    }
    case "flight": {
      const facts: { label: string; value: string }[] = [];
      for (let i = 10; i + 1 < t.length; i += 2) {
        const label = t[i]!;
        if (label === "Add to calendar" || label === "Check in") break;
        facts.push({ label, value: t[i + 1] ?? "" });
      }
      const tail = t.slice(-2);
      return {
        kind: "flight",
        ...b,
        state: state as "upcoming" | "check-in-open" | "delayed",
        airline: t[0] ?? "",
        dateLabel: t[1] ?? "",
        statusLabel: t[2] ?? "",
        depCode: t[3] ?? "",
        depTime: t[4] ?? "",
        depCity: t[5] ?? "",
        duration: t[6] ?? "",
        arrCode: t[7] ?? "",
        arrTime: t[8] ?? "",
        arrCity: t[9] ?? "",
        facts,
        secondaryAction: tail[0] === "Add to calendar" || tail[0] === "View trip" ? tail[0] : t[t.length - 2],
        primaryAction: tail[1] ?? tail[0] ?? "View trip",
      };
    }
    case "hotel": {
      return {
        kind: "hotel",
        ...b,
        state: state as "confirmed" | "canceled",
        brand: t[0] ?? "",
        statusLabel: t[2] ?? "",
        property: t[3] ?? "",
        checkIn: t[5] ?? "",
        checkOut: t[7] ?? "",
        nights: t[9] ?? "",
        confirmation: t[10] ?? "",
      };
    }
    case "receipt": {
      if (b.display === "fallback") {
        return {
          kind: "receipt",
          ...b,
          state: "low-confidence",
          monogram: { initials: "LO", name: "Little Owl Coffee", typeLabel: "Receipt" },
          amount: "",
          paidLabel: "",
          when: "",
          lines: [],
          fallbackTitle: t[0],
          fallbackSubtitle: t[1],
        };
      }
      return {
        kind: "receipt",
        ...b,
        state: "extracted",
        monogram: { initials: t[0] ?? "", name: t[1] ?? "", typeLabel: t[2] ?? "" },
        amount: t[3] ?? "",
        paidLabel: t[4] ?? "",
        when: t[5] ?? "",
        lines: t.slice(6).filter((s) => !s.startsWith("Extracted") && s !== "·" && s !== "View original" && s !== "Add to Receipts"),
      };
    }
    case "bill": {
      if (b.display === "fallback") {
        return {
          kind: "bill",
          ...b,
          state: "low-confidence",
          monogram: { initials: "FR", name: "Front Range Water", typeLabel: "Bill" },
          dueBadge: "",
          amount: "",
          dueLabel: "",
          dueDate: "",
          accountLine: "",
          periodLine: "",
          fallbackTitle: t[0],
          fallbackSubtitle: t[1],
        };
      }
      const accountLine = t[8] ? `${t[7] ?? ""} ${t[8]}`.trim() : (t[7] ?? "");
      const periodLine = t[10] ? `${t[9] ?? ""} ${t[10]}`.trim() : (t[9] ?? "");
      return {
        kind: "bill",
        ...b,
        state: state as "due" | "overdue" | "paid",
        monogram: { initials: t[0] ?? "", name: t[1] ?? "", typeLabel: t[2] ?? "" },
        dueBadge: t[3] ?? "",
        amount: t[4] ?? "",
        dueLabel: t[5] ?? "",
        dueDate: t[6] ?? "",
        accountLine,
        periodLine,
      };
    }
    case "travel": {
      if (b.display === "fallback") {
        return {
          kind: "travel",
          ...b,
          state: "low-confidence",
          monogram: { initials: "MC", name: "Moab Canyon Tours", typeLabel: "Booking" },
          statusLabel: "",
          title: "",
          dateLine: "",
          meetLine: "",
          guestsLine: "",
          confirmation: "",
          fallbackTitle: t[0],
          fallbackSubtitle: t[1],
        };
      }
      return {
        kind: "travel",
        ...b,
        state: "extracted",
        monogram: { initials: t[0] ?? "", name: t[1] ?? "", typeLabel: t[2] ?? "" },
        statusLabel: t[3] ?? "",
        title: t[4] ?? "",
        dateLine: t[6] ?? "",
        meetLine: t[8] ?? "",
        guestsLine: t[10] ?? "",
        confirmation: t[11] ?? "",
      };
    }
    default:
      throw new Error(`Unknown gallery kind: ${entry.kind}`);
  }
}

type GithubSmartCardState = "review-requested" | "commented" | "merged" | "closed";