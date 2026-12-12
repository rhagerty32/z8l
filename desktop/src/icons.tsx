export function Icon({
  name,
  size = 16,
}: {
  name:
    | "unread"
    | "primary"
    | "imbox"
    | "feed"
    | "paperTrail"
    | "social"
    | "promotions"
    | "updates"
    | "forums"
    | "spaces"
    | "sent"
    | "drafts"
    | "spam"
    | "trash"
    | "archive"
    | "allMail"
    | "pin"
    | "compose"
    | "search"
    | "paperclip"
    | "frame"
    | "inspector"
    | "sidebar"
    | "columns"
    | "unsplit"
    | "tag"
    | "fork"
    | "close"
    | "expand"
    | "chevronUp"
    | "chevronDown"
    | "chevronLeft"
    | "chevronRight"
    | "mailOpen"
    | "snooze"
    | "folder"
    | "schedule"
    | "noReply"
    | "waiting"
    | "todo"
    | "todoList"
    | "todoCircle"
    | "todoCircleCheck"
    | "todoCheck"
    | "undo"
    | "more";
  size?: number;
}) {
  const props = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.75,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  switch (name) {
    case "unread":
      return (
        <svg {...props}>
          <path d="M4 6.5h16v11H4z" />
          <path d="m4 7 8 6 8-6" />
        </svg>
      );
    case "primary":
    case "imbox":
      return (
        <svg {...props}>
          <path d="M4 7h16v12H4z" />
          <path d="M4 7 12 3l8 4" />
        </svg>
      );
    case "feed":
      return (
        <svg {...props}>
          <path d="M5 6h14" />
          <path d="M5 12h14" />
          <path d="M5 18h9" />
          <circle cx="18.2" cy="18" r="1.6" />
        </svg>
      );
    case "paperTrail":
      return (
        <svg {...props}>
          <path d="M5 7h9l3 3v10H5z" />
          <path d="M8 11h6" />
          <path d="M8 15h6" />
        </svg>
      );
    case "social":
      return (
        <svg {...props}>
          <circle cx="9" cy="8" r="3" />
          <circle cx="16" cy="9" r="2.4" />
          <path d="M4 19c.6-3 2.8-5 5-5s4.4 2 5 5" />
          <path d="M14 19c.3-2 1.6-3.4 3.2-3.4 1.4 0 2.5 1 2.8 3.4" />
        </svg>
      );
    case "promotions":
      return (
        <svg {...props}>
          <path d="M12 3 20 12l-8 9-8-9z" />
          <circle cx="12" cy="10" r="1.4" />
        </svg>
      );
    case "updates":
      return (
        <svg {...props}>
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 7 3 9H3c0-2 3-2 3-9" />
          <path d="M10 21h4" />
        </svg>
      );
    case "forums":
      return (
        <svg {...props}>
          <path d="M5 6h9v7H8l-3 3z" />
          <path d="M10 11h9v7l-3-3H10z" />
        </svg>
      );
    case "spaces":
      return (
        <svg {...props}>
          <path d="m12 3 9 5-9 5-9-5z" />
          <path d="m3 12 9 5 9-5" />
          <path d="m3 16 9 5 9-5" />
        </svg>
      );
    case "sent":
      return (
        <svg {...props}>
          <path d="m4 12 16-7-7 16-2-7z" />
        </svg>
      );
    case "drafts":
      return (
        <svg {...props}>
          <path d="M7 3h7l4 4v14H7z" />
          <path d="M14 3v4h4" />
        </svg>
      );
    case "spam":
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="9" />
          <path d="m8 8 8 8" />
        </svg>
      );
    case "trash":
      return (
        <svg {...props}>
          <path d="M4 7h16" />
          <path d="M9 7V5h6v2" />
          <path d="M6 7l1 14h10l1-14" />
        </svg>
      );
    case "allMail":
      return (
        <svg {...props}>
          <path d="M3 7h18" />
          <path d="M4 10h16v9H4z" />
          <path d="m4 10 8 5 8-5" />
        </svg>
      );
    case "archive":
      return (
        <svg {...props}>
          <path d="M4 4h16l-1 4H5z" />
          <path d="M6 8v12h12V8" />
          <path d="M10 12h4" />
        </svg>
      );
    case "pin":
      return (
        <svg {...props}>
          <path d="M15 5 9 11l-3 1 7 7 1-3 6-6z" />
          <path d="m9 15-5 5" />
        </svg>
      );
    case "compose":
      return (
        <svg {...props}>
          <path d="M4 20h4l11-11-4-4L4 16z" />
          <path d="m13 7 4 4" />
        </svg>
      );
    case "search":
      return (
        <svg {...props}>
          <circle cx="11" cy="11" r="6.5" />
          <path d="m16 16 4 4" />
        </svg>
      );
    case "paperclip":
      return (
        <svg {...props}>
          <path d="m8 13 6-6a3 3 0 1 1 4 4l-8 8a4.2 4.2 0 0 1-6-6l8-8" />
        </svg>
      );
    case "frame":
      return (
        <svg {...props}>
          <rect x="3.5" y="5" width="17" height="14" rx="1.75" />
          <circle cx="8.6" cy="9.4" r="1.15" />
          <path d="m4 16.2 5.1-5 3.2 3.2 2.3-2.3L20.5 16" />
        </svg>
      );
    case "columns":
      return (
        <svg {...props}>
          <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
          <path d="M12 4.5v15" />
        </svg>
      );
    case "unsplit":
      return (
        <svg {...props}>
          <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
          <path d="M12 4.5v15" />
          <path d="M8 12h8" />
        </svg>
      );
    case "inspector":
      return (
        <svg {...props}>
          <path
            className="inspector-icon-fill"
            fill="none"
            stroke="none"
            d="M15.5 4.5H19a1.5 1.5 0 0 1 1.5 1.5v12a1.5 1.5 0 0 1-1.5 1.5h-3.5z"
          />
          <rect x="3.5" y="4.5" width="17" height="15" rx="1.5" />
          <path d="M15.5 4.5v15" />
        </svg>
      );
    case "sidebar":
      return (
        <svg {...props} style={{ transform: "scaleX(-1)" }}>
          <path
            className="inspector-icon-fill"
            fill="none"
            stroke="none"
            d="M15.5 4.5H19a1.5 1.5 0 0 1 1.5 1.5v12a1.5 1.5 0 0 1-1.5 1.5h-3.5z"
          />
          <rect x="3.5" y="4.5" width="17" height="15" rx="1.5" />
          <path d="M15.5 4.5v15" />
        </svg>
      );
    case "tag":
      return (
        <svg {...props}>
          <path d="M3 3h6.2l7.3 7.3v.1a2.1 2.1 0 0 1 0 3L12 18.9a2.1 2.1 0 0 1-3 0L3 12.8V3Z" />
          <circle cx="7" cy="7" r="1.1" />
        </svg>
      );
    case "fork":
      return (
        <svg {...props}>
          <circle cx="6" cy="6" r="2.2" />
          <circle cx="18" cy="6" r="2.2" />
          <circle cx="12" cy="18" r="2.2" />
          <path d="M6 8.2v2.3a4 4 0 0 0 4 4h4a4 4 0 0 0 4-4V8.2" />
          <path d="M12 14.5V15.8" />
        </svg>
      );
    case "close":
      return (
        <svg {...props}>
          <path d="m6 6 12 12" />
          <path d="m18 6-12 12" />
        </svg>
      );
    case "expand":
      return (
        <svg {...props}>
          <path d="M9 4H4v5" />
          <path d="M15 4h5v5" />
          <path d="M4 15v5h5" />
          <path d="M20 15v5h-5" />
        </svg>
      );
    case "chevronUp":
      return (
        <svg {...props}>
          <path d="m6 14 6-6 6 6" />
        </svg>
      );
    case "chevronDown":
      return (
        <svg {...props}>
          <path d="m6 10 6 6 6-6" />
        </svg>
      );
    case "chevronLeft":
      return (
        <svg {...props}>
          <path d="m14 6-6 6 6 6" />
        </svg>
      );
    case "chevronRight":
      return (
        <svg {...props}>
          <path d="m10 6 6 6-6 6" />
        </svg>
      );
    case "mailOpen":
      return (
        <svg {...props}>
          <path d="M4 9h16v10H4z" />
          <path d="m4 9 8 6 8-6" />
          <path d="M4 9 12 4l8 5" />
        </svg>
      );
    case "snooze":
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="8" />
          <path d="M12 8v4l3 2" />
        </svg>
      );
    case "folder":
      return (
        <svg {...props}>
          <path d="M3.5 8.2V7.1A1.1 1.1 0 0 1 4.6 6h3.4l1.7 1.6h9.2a1.1 1.1 0 0 1 1.1 1.1v8.2a1.1 1.1 0 0 1-1.1 1.1H4.6a1.1 1.1 0 0 1-1.1-1.1Z" />
        </svg>
      );
    case "schedule":
      return (
        <svg {...props}>
          <path d="M7 4v3" />
          <path d="M17 4v3" />
          <path d="M5 8h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" />
          <path d="M4 12h16" />
        </svg>
      );
    case "waiting":
      return (
        <svg {...props}>
          <path d="M9 17 4 12l5-5" />
          <path d="M4 12h10a4 4 0 0 1 4 4v2" />
        </svg>
      );
    case "todo":
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="8.25" />
          <path className="todo-check" d="m8.2 12.1 2.4 2.4 5.2-5.4" />
        </svg>
      );
    case "todoList":
      return (
        <svg {...props}>
          <path d="M9 6h12" />
          <path d="M9 12h12" />
          <path d="M9 18h12" />
          <circle cx="5" cy="6" r="1.35" fill="currentColor" stroke="none" />
          <circle cx="5" cy="12" r="1.35" fill="currentColor" stroke="none" />
          <circle cx="5" cy="18" r="1.35" fill="currentColor" stroke="none" />
        </svg>
      );
    case "todoCircle":
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="8.25" />
        </svg>
      );
    case "undo":
      return (
        <svg {...props}>
          <path d="M9 14 4 9l5-5" />
          <path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5 5.5 5.5 0 0 1-5.5 5.5H11" />
        </svg>
      );
    case "todoCircleCheck":
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="8.25" />
          <path d="m8.2 12.1 2.4 2.4 5.2-5.4" />
        </svg>
      );
    case "todoCheck":
      return (
        <svg {...props}>
          <path d="m7.5 12.2 2.2 2.1 6.5-6.3" />
        </svg>
      );
    case "noReply":
      return (
        <svg {...props}>
          <path d="M9 17 4 12l5-5" />
          <path d="M4 12h10a4 4 0 0 1 4 4v2" />
          <path d="M19 5 5 19" />
        </svg>
      );
    case "more":
      return (
        <svg {...props}>
          <circle cx="5" cy="12" r="1.35" fill="currentColor" stroke="none" />
          <circle cx="12" cy="12" r="1.35" fill="currentColor" stroke="none" />
          <circle cx="19" cy="12" r="1.35" fill="currentColor" stroke="none" />
        </svg>
      );
  }
}

export function SplitSlotIcon({
  kind,
  index,
  stack,
  size = 12,
}: {
  kind: "row" | "row3" | "stack" | "grid";
  index: number;
  stack?: "top" | "bottom";
  size?: number;
}) {
  const props = {
    width: size,
    height: size,
    viewBox: "0 0 16 16",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.4,
    "aria-hidden": true as const,
  };
  const fill = (active: boolean) => (active ? "currentColor" : "none");
  if (kind === "row") {
    return (
      <svg {...props}>
        <rect x="1.5" y="3.5" width="13" height="9" rx="1.4" />
        <path d="M8 3.5v9" />
        <rect x="2.4" y="4.4" width="4.8" height="7.2" rx="0.6" fill={fill(index === 0)} stroke="none" />
        <rect x="8.8" y="4.4" width="4.8" height="7.2" rx="0.6" fill={fill(index === 1)} stroke="none" />
      </svg>
    );
  }
  if (kind === "row3") {
    return (
      <svg {...props}>
        <rect x="1.5" y="3.5" width="13" height="9" rx="1.4" />
        <path d="M6 3.5v9" />
        <path d="M10 3.5v9" />
        <rect x="2.3" y="4.4" width="3" height="7.2" rx="0.5" fill={fill(index === 0)} stroke="none" />
        <rect x="6.5" y="4.4" width="3" height="7.2" rx="0.5" fill={fill(index === 1)} stroke="none" />
        <rect x="10.7" y="4.4" width="3" height="7.2" rx="0.5" fill={fill(index === 2)} stroke="none" />
      </svg>
    );
  }
  if (kind === "stack") {
    const top = stack !== "bottom";
    return (
      <svg {...props}>
        <rect x="1.5" y="2.5" width="13" height="11" rx="1.4" />
        <path d="M1.5 8h13" />
        {top ? <path d="M8 8v5.5" /> : <path d="M8 2.5v5.5" />}
        {top ? (
          <>
            <rect x="2.4" y="3.4" width="11.2" height="3.8" rx="0.5" fill={fill(index === 0)} stroke="none" />
            <rect x="2.4" y="8.8" width="4.8" height="3.8" rx="0.5" fill={fill(index === 1)} stroke="none" />
            <rect x="8.8" y="8.8" width="4.8" height="3.8" rx="0.5" fill={fill(index === 2)} stroke="none" />
          </>
        ) : (
          <>
            <rect x="2.4" y="3.4" width="4.8" height="3.8" rx="0.5" fill={fill(index === 1)} stroke="none" />
            <rect x="8.8" y="3.4" width="4.8" height="3.8" rx="0.5" fill={fill(index === 2)} stroke="none" />
            <rect x="2.4" y="8.8" width="11.2" height="3.8" rx="0.5" fill={fill(index === 0)} stroke="none" />
          </>
        )}
      </svg>
    );
  }
  return (
    <svg {...props}>
      <rect x="1.5" y="2.5" width="13" height="11" rx="1.4" />
      <path d="M8 2.5v11" />
      <path d="M1.5 8h13" />
      <rect x="2.4" y="3.4" width="4.8" height="3.8" rx="0.5" fill={fill(index === 0)} stroke="none" />
      <rect x="8.8" y="3.4" width="4.8" height="3.8" rx="0.5" fill={fill(index === 1)} stroke="none" />
      <rect x="2.4" y="8.8" width="4.8" height="3.8" rx="0.5" fill={fill(index === 2)} stroke="none" />
      <rect x="8.8" y="8.8" width="4.8" height="3.8" rx="0.5" fill={fill(index === 3)} stroke="none" />
    </svg>
  );
}

/** Sprocket from repo-root HUBS.svg; orange fill swapped for currentColor. */
export function HubSpotIcon({
  size = 16,
  className,
}: {
  size?: number;
  strokeWidth?: number;
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
}) {
  return (
    <svg
      className={className ? `hubspot-sprocket ${className}` : "hubspot-sprocket"}
      width={size}
      height={size}
      viewBox="0 0 1547 1623"
      fill="currentColor"
      overflow="visible"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden
    >
      <path d="m1188.5 534v-193.3c50.5-23.6 85.6-74.8 85.6-133.9v-4.5c0-81.5-66.5-148.4-148.1-148.4h-4.5c-81.9 0-148.4 66.9-148.4 148.4v4.5c0 59.1 35.1 110.3 85.6 133.9v193.3c-75.2 11.6-143.6 42.7-200.1 87.9l-529.5-412.5c3.4-13.4 6-27.3 6-41.5 0-92.7-74.8-167.9-167.2-167.9-92.4 0-167.5 74.8-167.5 167.2-0.4 92.7 74.4 167.9 167.1 167.9 30 0 58-8.6 82.3-22.5l521 405.8c-44.2 66.9-70.4 147.3-70.4 233.7 0 90.1 28.8 173.9 77.1 242.7l-158.6 158.6c-12.7-3.8-25.4-6.4-39.2-6.4-76 0-137.7 61.7-137.7 137.6 0 75.9 61.7 137.7 137.7 137.7 75.9 0 137.6-61.8 137.6-137.7 0-13.8-2.6-26.9-6.8-39.2l157.1-157.1c71.1 54.6 159.7 87.1 256.2 87.1 233.4 0 423-189.6 423-423.3 0-212-155.6-386.7-358.3-418.1zm-64.7 635c-120.1 0-216.9-97.2-216.9-216.9 0-120 96.8-217.3 216.9-217.3 119.7 0 216.9 97.3 216.9 217.3 0 119.7-97.2 216.9-216.9 216.9z" />
    </svg>
  );
}
