import { useState } from "react";
import { Check } from "lucide-react";

/** The sign-in code, in a monospace face, with one control that copies it. */
export function OtpCopy({ code, size }: { code: string; size: "list" | "thread" }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={size === "list" ? "otp-copy is-list" : "otp-copy is-thread"}
      aria-label={copied ? `${code} copied` : `Copy code ${code}`}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        event.preventDefault();
        void navigator.clipboard.writeText(code).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1400);
        });
      }}
    >
      <span className="otp-copy-code">{code}</span>
      <span className={copied ? "otp-copy-label is-copied" : "otp-copy-label"}>
        <span className="otp-copy-label-word" aria-hidden>
          Copy
        </span>
        <Check className="otp-copy-label-mark" size={size === "list" ? 12 : 14} strokeWidth={2.4} aria-hidden />
      </span>
    </button>
  );
}
