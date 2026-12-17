/** Google authorization URLs. Pure, so the scope rules can be tested without Electron. */

export type AuthorizationArgs = {
  clientID: string;
  redirectURI: string;
  state: string;
  challenge: string;
  scopes: string[];
  /**
   * Incremental consent for a signed-in user: ask for only the new scope, keep what was granted
   * before (`include_granted_scopes`), and pin the account so the picker is skipped.
   */
  incremental?: { loginHint: string };
};

export function buildAuthorizationURL(args: AuthorizationArgs): string {
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", args.clientID);
  url.searchParams.set("redirect_uri", args.redirectURI);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", args.scopes.join(" "));
  url.searchParams.set("state", args.state);
  url.searchParams.set("code_challenge", args.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("include_granted_scopes", "true");
  if (args.incremental) {
    url.searchParams.set("login_hint", args.incremental.loginHint);
    url.searchParams.set("prompt", "consent");
  } else {
    url.searchParams.set("prompt", "consent select_account");
  }
  return url.toString();
}

const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";

/**
 * Desktop folder picker. Google requires this in the system browser, with only the drive.file
 * scope. Other scopes on this URL make the picker refuse the request.
 */
export function buildDriveFolderPickerURL(args: {
  clientID: string;
  redirectURI: string;
  state: string;
  challenge: string;
  loginHint: string;
}): string {
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", args.clientID);
  url.searchParams.set("redirect_uri", args.redirectURI);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", DRIVE_FILE_SCOPE);
  url.searchParams.set("state", args.state);
  url.searchParams.set("code_challenge", args.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("access_type", "online");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("login_hint", args.loginHint);
  url.searchParams.set("trigger_onepick", "true");
  url.searchParams.set("allow_folder_selection", "true");
  url.searchParams.set("mimetypes", "application/vnd.google-apps.folder");
  return url.toString();
}
