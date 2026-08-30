export function Icon({
  name,
  size = 16,
}: {
  name:
    | "unread"
    | "primary"
    | "social"
    | "promotions"
    | "updates"
    | "forums"
    | "sent"
    | "drafts"
    | "spam"
    | "trash"
    | "archive"
    | "pin"
    | "compose"
    | "search"
    | "paperclip"
    | "inspector"
    | "tag"
    | "fork"
    | "close"
    | "chevronUp"
    | "chevronDown"
    | "chevronRight";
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
      return (
        <svg {...props}>
          <path d="M4 7h16v12H4z" />
          <path d="M4 7 12 3l8 4" />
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
    case "inspector":
      return (
        <svg {...props}>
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
    case "chevronRight":
      return (
        <svg {...props}>
          <path d="m10 6 6 6-6 6" />
        </svg>
      );
  }
}
