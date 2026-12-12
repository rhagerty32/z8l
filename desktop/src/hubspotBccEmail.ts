/** HubSpot inbox logging BCC (`*@bcc.hubspot.com`). Never show it as a thread participant. */
export function isHubSpotLoggingBccEmail(email: string): boolean {
  return email.trim().toLowerCase().endsWith("@bcc.hubspot.com");
}