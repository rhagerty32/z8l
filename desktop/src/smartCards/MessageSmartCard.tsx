import { FileText } from "lucide-react";
import { useState } from "react";
import type { Message } from "../types.ts";
import { SmartCard } from "./SmartCard.tsx";
import { smartCardFootnote } from "./smartCardBody.ts";

export function MessageSmartCardBlock({ message }: { message: Message }) {
  const card = message.smartCard;
  const [forceCard, setForceCard] = useState(false);
  if (!card) return null;
  const display = card.display === "fallback" && !forceCard ? "fallback" : "card";
  const shown = display === "fallback" ? { ...card, display: "fallback" as const } : { ...card, display: "card" as const };
  const note = smartCardFootnote({ ...card, display });
  return (
    <div className="sc-message-block">
      <SmartCard
        card={shown}
        onViewOriginal={() => undefined}
        onShowCardFromFallback={() => setForceCard(true)}
        onDismissFallback={() => undefined}
      />
      {note ? (
        <p className="sc-note-below">
          <FileText width={12} height={12} strokeWidth={1.8} aria-hidden />
          {note}
        </p>
      ) : null}
    </div>
  );
}