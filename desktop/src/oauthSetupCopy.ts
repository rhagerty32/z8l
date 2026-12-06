const DEV_MESSAGE =
  "Add a Desktop OAuth client ID to desktop/.env (GOOGLE_CLIENT_ID). Copy desktop/.env.example, then restart npm run dev.";

const RELEASE_MESSAGE = "This build has no Google client ID, so sign-in cannot start.";

/** Dev builds point at desktop/.env. A downloaded app has no checkout, so it says the build is missing the id. */
export function missingGoogleClientMessage(): string {
  return import.meta.env.DEV ? DEV_MESSAGE : RELEASE_MESSAGE;
}

export function missingGoogleClientNote(): string {
  return import.meta.env.DEV
    ? "Add GOOGLE_CLIENT_ID to desktop/.env. Copy desktop/.env.example to get started."
    : "Sign-in is unavailable in this build.";
}
