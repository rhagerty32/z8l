export type AddressBook = { to: string[]; cc: string[]; bcc: string[] };

function uniquedEmails(emails: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of emails) {
    const key = raw.trim().toLowerCase();
    if (!key.includes("@") || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}

export function isHubSpotLoggingAddress(email: string) {
  return email.trim().toLowerCase().endsWith("@bcc.hubspot.com");
}

function replyAllBook(room: string[], primary?: string | null): AddressBook {
  const people = uniquedEmails(room);
  const first = primary?.trim().toLowerCase();
  const primaryInRoom = first && people.includes(first) ? first : null;
  if (primaryInRoom) {
    return { to: [primaryInRoom], cc: people.filter((email) => email !== primaryInRoom), bcc: [] };
  }
  return { to: people, cc: [], bcc: [] };
}

/** Reply-all fields the composer shows, or the user's To/Cc/Bcc once they have edited them. */
export function threadReplyBook(opts: {
  customized: boolean;
  stored?: Partial<AddressBook> | null;
  room: string[];
  primary?: string | null;
}): AddressBook {
  if (opts.customized) {
    return {
      to: uniquedEmails(opts.stored?.to ?? []),
      cc: uniquedEmails(opts.stored?.cc ?? []),
      bcc: uniquedEmails(opts.stored?.bcc ?? []),
    };
  }
  return replyAllBook(opts.room, opts.primary);
}

/**
 * One address in one field. HubSpot's BCC logging address is stripped from To and Cc
 * and only kept in Bcc, including the configured tracking address at send time.
 */
export function partitionRecipientLanes(book: AddressBook, extraBcc: string | null = null): AddressBook {
  const extraKey = extraBcc?.trim().toLowerCase() || null;
  const isHub = (email: string) => isHubSpotLoggingAddress(email) || email === extraKey;

  const toIn = uniquedEmails(book.to);
  const ccIn = uniquedEmails(book.cc);
  const bccIn = uniquedEmails(book.bcc);

  const to = toIn.filter((email) => !isHub(email));
  const toSet = new Set(to);
  const cc = ccIn.filter((email) => !isHub(email) && !toSet.has(email));
  const ccSet = new Set(cc);
  const userBcc = bccIn.filter((email) => !isHub(email) && !toSet.has(email) && !ccSet.has(email));
  const hub = uniquedEmails([...toIn, ...ccIn, ...bccIn, ...(extraKey ? [extraKey] : [])]).filter(isHub);
  return { to, cc, bcc: [...userBcc, ...hub] };
}

export function visibleHubSpotLogRecipients(lanes: AddressBook): Pick<AddressBook, "to" | "cc" | "bcc"> {
  const drop = (emails: string[]) => emails.filter((email) => !isHubSpotLoggingAddress(email));
  return { to: drop(lanes.to), cc: drop(lanes.cc), bcc: drop(lanes.bcc) };
}
