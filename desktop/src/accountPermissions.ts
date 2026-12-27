/** Google grants that Settings › Account can list. Drive is incremental and is not in the sign-in set. */

export const GMAIL_MODIFY_SCOPE = "https://www.googleapis.com/auth/gmail.modify";
export const GMAIL_SETTINGS_SCOPE = "https://www.googleapis.com/auth/gmail.settings.basic";
export const CONTACTS_READ_SCOPE = "https://www.googleapis.com/auth/contacts.readonly";
export const CALENDAR_EVENTS_SCOPE = "https://www.googleapis.com/auth/calendar.events";
export const CALENDAR_READ_SCOPE = "https://www.googleapis.com/auth/calendar.readonly";
export const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";

export const ACCOUNT_PREVIEW_SCOPES = [
  "openid",
  "email",
  "profile",
  GMAIL_MODIFY_SCOPE,
  GMAIL_SETTINGS_SCOPE,
  CONTACTS_READ_SCOPE,
  "https://www.googleapis.com/auth/contacts.other.readonly",
  CALENDAR_EVENTS_SCOPE,
  DRIVE_FILE_SCOPE,
] as const;

export type AccountPermissionId = "mail" | "filters" | "contacts" | "calendar" | "drive";

export type AccountPermissionRow = {
  id: AccountPermissionId;
  title: string;
  detail: string;
  granted: boolean;
};

function hasScope(scopes: readonly string[], scope: string): boolean {
  return scopes.includes(scope);
}

function calendarGranted(scopes: readonly string[]): boolean {
  return (
    hasScope(scopes, CALENDAR_EVENTS_SCOPE) ||
    hasScope(scopes, CALENDAR_READ_SCOPE) ||
    hasScope(scopes, "https://www.googleapis.com/auth/calendar")
  );
}

export function accountPermissionRows(scopes: readonly string[]): AccountPermissionRow[] {
  return [
    {
      id: "mail",
      title: "Gmail",
      detail: "Read and send your email",
      granted: hasScope(scopes, GMAIL_MODIFY_SCOPE),
    },
    {
      id: "filters",
      title: "Filters",
      detail: "Manage filters and auto-replies",
      granted: hasScope(scopes, GMAIL_SETTINGS_SCOPE),
    },
    {
      id: "contacts",
      title: "Contacts",
      detail: "Show names and photos of people you email",
      granted: hasScope(scopes, CONTACTS_READ_SCOPE),
    },
    {
      id: "calendar",
      title: "Calendar",
      detail: "See events and reply to invites",
      granted: calendarGranted(scopes),
    },
    {
      id: "drive",
      title: "Drive",
      detail: "Save attachments to Google Drive",
      granted: hasScope(scopes, DRIVE_FILE_SCOPE),
    },
  ];
}

export function accountPermissionSummary(rows: readonly AccountPermissionRow[]): string {
  const allowed = rows.filter((row) => row.granted).length;
  return `${allowed} of ${rows.length} allowed`;
}
