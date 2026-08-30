import { GmailAPIError } from "./gmailApi.js";

const UA = "z8l/0.1";

type PeoplePhoto = { url?: string; default?: boolean };
type PeopleEmail = { value?: string };
type PeopleName = { displayName?: string };

type GooglePersonRecord = {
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
};

function emailsOf(person: GooglePersonRecord): string[] {
  return (person.emailAddresses ?? [])
    .map((entry) => entry.value?.trim().toLowerCase() ?? "")
    .filter((value) => value.includes("@"));
}

function photoURLOf(person: GooglePersonRecord): string | undefined {
  return (person.photos ?? []).find((photo) => photo.default !== true)?.url;
}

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
    const names: Record<string, string> = {};
    for (const person of [...(await this.connections()), ...(await this.otherContacts())]) {
      const name = displayNameOf(person);
      const photo = photoURLOf(person);
      for (const email of emailsOf(person)) {
        if (photo) photos[email] = photo;
        if (name) names[email] = name;
      }
    }
    return { photos, names };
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
      const response = await fetch(parsed, {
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
