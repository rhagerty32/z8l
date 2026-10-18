/** Rows in the account switcher. No mailbox data lives here. */

export type AccountChoiceAction = "stay" | "sample" | "google" | "manage";

export type AccountChoice = {
  id: string;
  label: string;
  detail: string;
  checked: boolean;
  action: AccountChoiceAction;
};

export function accountChoices(input: {
  uiPreview: boolean;
  dataMode: "dummy" | "real";
  accountName: string;
  accountEmail: string;
  google: { displayName: string; email: string } | null;
}): AccountChoice[] {
  const rows: AccountChoice[] = [];
  const google = input.google;
  const onGoogle = input.dataMode === "real" && Boolean(google);

  if (onGoogle && google) {
    rows.push({
      id: "google",
      label: google.displayName || "Google",
      detail: google.email,
      checked: true,
      action: "stay",
    });
    rows.push({
      id: "sample",
      label: "Sample mailbox",
      detail: "Local mail on this machine",
      checked: false,
      action: "sample",
    });
  } else {
    rows.push({
      id: "current",
      label: input.accountName || "Sample mailbox",
      detail: input.accountEmail || "Local mail on this machine",
      checked: true,
      action: "stay",
    });
    if (google && !input.uiPreview) {
      rows.push({
        id: "google",
        label: google.displayName || "Google",
        detail: google.email,
        checked: false,
        action: "google",
      });
    } else {
      rows.push({
        id: "connect",
        label: "Connect Google",
        detail: input.uiPreview ? "Sign-in stays off in preview" : "Switch to a Gmail account",
        checked: false,
        action: "manage",
      });
    }
  }

  rows.push({
    id: "manage",
    label: "Manage accounts",
    detail: "",
    checked: false,
    action: "manage",
  });
  return rows;
}
