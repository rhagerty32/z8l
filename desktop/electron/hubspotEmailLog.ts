export type HubSpotEmailLogInput = {
  subject: string;
  text: string;
  html?: string;
  from: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
};

export function hubSpotEmailLogProperties(payload: HubSpotEmailLogInput): Record<string, string> {
  const to = payload.to.filter(Boolean).join(";");
  const cc = (payload.cc ?? []).filter(Boolean).join(";");
  const bcc = (payload.bcc ?? []).filter(Boolean).join(";");
  return {
    hs_timestamp: Date.now().toString(),
    hs_email_direction: "EMAIL",
    hs_email_status: "SENT",
    hs_email_subject: payload.subject || "(no subject)",
    hs_email_text: payload.text.slice(0, 65000),
    ...(payload.html ? { hs_email_html: payload.html.slice(0, 65000) } : {}),
    hs_email_from_email: payload.from,
    hs_email_to_email: to,
    ...(cc ? { hs_email_cc_email: cc } : {}),
    ...(bcc ? { hs_email_bcc_email: bcc } : {}),
  };
}