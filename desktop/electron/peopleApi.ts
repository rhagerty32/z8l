import { GmailAPIError } from "./gmailApi.js";
import { timedFetch } from "./fetchTimeout.js";

const UA = "z8l/0.1";

type PeoplePhoto = { url?: string; default?: boolean };
type PeopleEmail = { value?: string };
type PeopleName = { displayName?: string };

export type GooglePersonRecord = {
  names?: PeopleName[];
  emailAddresses?: PeopleEmail[];
  photos?: PeoplePhoto[];
};

type PeopleListResponse = {
  connections?: GooglePersonRecord[];
  otherContacts?: GooglePersonRecord[];
  nextPageToken?: string;
};

export type PeopleUserInfo = {
  email?: string;
  picture?: string;
};

export type PeopleDirectory = {
  photos: Record<string, string>;
  names: Record<string, string>;
  /** Emails whose name comes from a saved Google contact, not from "Other contacts". */
  saved: string[];
};

/**
 * Names by email. A saved contact's name always wins over an "Other contacts" name,
 * whichever order the two lists are read in.
 */
export function directoryNames(
  connections: GooglePersonRecord[],
  otherContacts: GooglePersonRecord[],
): { names: Record<string, string>; saved: string[] } {
  const names: Record<string, string> = {};
  const saved = new Set<string>();
  for (const person of connections) {
    const name = displayNameOf(person);
    if (!name) continue;
    for (const email of emailsOf(person)) {
      names[email] = name;
      saved.add(email);
    }
  }
  for (const person of otherContacts) {
    const name = displayNameOf(person);
    if (!name) continue;
    for (const email of emailsOf(person)) {
      if (!saved.has(email)) names[email] = name;
    }
  }
  return { names, saved: [...saved] };
}

function emailsOf(person: GooglePersonRecord): string[] {
  return (person.emailAddresses ?? [])
    .map((entry) => entry.value?.trim().toLowerCase() ?? "")
    .filter((value) => value.includes("@"));
}

function photoURLOf(person: GooglePersonRecord): string | undefined {
  for (const photo of person.photos ?? []) {
    if (photo.default === true) continue;
    const url = photo.url;
    if (!url || url.includes("default-user") || url.includes("/AAAAAAAAAAI/")) continue;
    return url;
  }
  return undefined;
}

/** The non-default photo for this exact address in a People search result. */
export function photoFromSearch(results: { person?: GooglePersonRecord }[], email: string): string | undefined {
  const key = email.trim().toLowerCase();
  for (const row of results) {
    const person = row.person;
    if (!person || !emailsOf(person).includes(key)) continue;
    const photo = photoURLOf(person);
    if (photo) return photo;
  }
  return undefined;
}

let searchPausedUntil = 0;

function displayNameOf(person: GooglePersonRecord): string {
  return person.names?.[0]?.displayName?.trim() ?? "";
}

export class PeopleAPIClient {
  constructor(private accessToken: string) {}

  async userInfo(): Promise<PeopleUserInfo> {
    return this.get("https://openidconnect.googleapis.com/v1/userinfo");
  }

  async directory(): Promise<PeopleDirectory> {
    const photos: Record<string, string> = {};
    const connections = await this.connections();
    const otherContacts = await this.otherContacts();
    for (const person of [...connections, ...otherContacts]) {
      const photo = photoURLOf(person);
      if (!photo) continue;
      for (const email of emailsOf(person)) photos[email] = photo;
    }
    return { photos, ...directoryNames(connections, otherContacts) };
  }

  /**
   * A photo for one address from saved contacts, then from Other contacts.
   * `stop` means the People API refused the search. `none` means both searches succeeded with no photo.
   */
  async lookupPhoto(email: string): Promise<{ kind: "hit"; url: string } | { kind: "none" } | { kind: "stop" }> {
    const key = email.trim().toLowerCase();
    if (!key.includes("@")) return { kind: "none" };
    if (Date.now() < searchPausedUntil) return { kind: "stop" };
    const endpoints = [
      "https://people.googleapis.com/v1/people:searchContacts",
      "https://people.googleapis.com/v1/otherContacts:search",
    ];
    let okCount = 0;
    for (const url of endpoints) {
      let page: { results?: { person?: GooglePersonRecord }[] };
      try {
        page = await this.get(url, { query: key, readMask: "emailAddresses,photos", pageSize: "10" });
      } catch (error) {
        if (error instanceof GmailAPIError && (error.isUnauthorized || error.status === 403)) {
          searchPausedUntil = Date.now() + 60 * 60 * 1000;
          return { kind: "stop" };
        }
        return { kind: "stop" };
      }
      okCount += 1;
      const photo = photoFromSearch(page.results ?? [], key);
      if (photo) return { kind: "hit", url: photo };
    }
    return okCount === endpoints.length ? { kind: "none" } : { kind: "stop" };
  }

  private connections(): Promise<GooglePersonRecord[]> {
    return this.list(
      "https://people.googleapis.com/v1/people/me/connections",
      { personFields: "emailAddresses,photos,names", pageSize: "1000" },
      "connections",
    );
  }

  private otherContacts(): Promise<GooglePersonRecord[]> {
    return this.list(
      "https://people.googleapis.com/v1/otherContacts",
      { readMask: "emailAddresses,photos,names", pageSize: "1000" },
      "otherContacts",
    );
  }

  private async list(
    url: string,
    query: Record<string, string>,
    key: "connections" | "otherContacts",
  ): Promise<GooglePersonRecord[]> {
    const records: GooglePersonRecord[] = [];
    let pageToken: string | undefined;
    for (let pages = 0; pages < 4; pages += 1) {
      const next = { ...query };
      if (pageToken) next.pageToken = pageToken;
      let page: PeopleListResponse;
      try {
        page = await this.get(url, next);
      } catch (error) {
        if (error instanceof GmailAPIError && (error.isUnauthorized || error.status === 403)) {
          return records;
        }
        throw error;
      }
      records.push(...(page[key] ?? []));
      pageToken = page.nextPageToken;
      if (!pageToken) break;
    }
    return records;
  }

  private async get<T>(url: string, query: Record<string, string> = {}): Promise<T> {
    const parsed = new URL(url);
    for (const [key, value] of Object.entries(query)) {
      parsed.searchParams.set(key, value);
    }
    let attempt = 0;
    while (true) {
      const response = await timedFetch(parsed, {
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          "User-Agent": UA,
        },
      });
      const text = await response.text();
      if (response.ok) return JSON.parse(text) as T;
      if ((response.status === 429 || response.status === 503) && attempt < 4) {
        attempt += 1;
        await sleep(400 * attempt);
        continue;
      }
      let message = text || `HTTP ${response.status}`;
      try {
        const envelope = JSON.parse(text) as { error?: { message?: string } };
        if (envelope.error?.message) message = envelope.error.message;
      } catch {
        /* keep text */
      }
      throw new GmailAPIError(response.status, message);
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
