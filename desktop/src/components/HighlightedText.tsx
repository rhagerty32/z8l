import { createContext, useContext, type ReactNode } from "react";
import { splitHighlight } from "../searchHighlight";

const SearchTermsContext = createContext<readonly string[]>([]);

export function SearchTermsProvider({ terms, children }: { terms: readonly string[]; children: ReactNode }) {
  return <SearchTermsContext.Provider value={terms}>{children}</SearchTermsContext.Provider>;
}

export function useSearchTerms(): readonly string[] {
  return useContext(SearchTermsContext);
}

/** Yellow marks, the same treatment as find in a thread. */
export function HighlightedText({ text, terms }: { text: string; terms: readonly string[] }): ReactNode {
  if (!text || terms.length === 0) return text;
  const parts = splitHighlight(text, terms);
  if (!parts.some((part) => part.mark)) return text;
  return parts.map((part, index) =>
    part.mark ? (
      <mark key={index} className="thread-find">
        {part.value}
      </mark>
    ) : (
      <span key={index}>{part.value}</span>
    ),
  );
}
