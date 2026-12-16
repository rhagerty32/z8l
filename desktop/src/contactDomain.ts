/** Mail hosts that are not a company site. A Gmail address does not imply gmail.com. */
const PUBLIC_HOSTS = [
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "msn.com",
  "yahoo.com",
  "yahoo.co.uk",
  "ymail.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
  "pm.me",
  "fastmail.com",
  "hey.com",
  "zoho.com",
  "gmx.com",
  "gmx.net",
  "mail.com",
  "yandex.com",
  "qq.com",
  "163.com",
  "comcast.net",
  "verizon.net",
  "att.net",
  "sbcglobal.net",
  "cox.net",
  "linkedin.com",
  "lnkd.in",
  "twitter.com",
  "x.com",
  "facebook.com",
  "instagram.com",
  "tiktok.com",
  "youtube.com",
  "youtu.be",
  "calendly.com",
  "google.com",
  "goo.gl",
];

function publicHost(host: string): boolean {
  return PUBLIC_HOSTS.some((item) => host === item || host.endsWith(`.${item}`));
}

/** The company host on an address. Empty for a public mailbox such as Gmail. */
export function companyDomain(email: string): string {
  const at = email.lastIndexOf("@");
  if (at < 0) return "";
  let host = email.slice(at + 1).trim().toLowerCase().replace(/\.$/, "");
  if (!host.includes(".") || /\s/.test(host)) return "";
  const labels = host.split(".");
  if (labels.length > 2 && ["mail", "email", "smtp", "mx", "outbound"].includes(labels[0] ?? "")) {
    host = labels.slice(1).join(".");
  }
  if (publicHost(host)) return "";
  return host;
}

/** `https://` site for a company address. Empty when the domain is not a company. */
export function websiteFromEmail(email: string): string {
  const host = companyDomain(email);
  return host ? `https://${host}` : "";
}

function hostOfWebsite(website: string | undefined): string {
  const value = website?.trim();
  if (!value) return "";
  try {
    const url = new URL(value.includes("://") ? value : `https://${value}`);
    return url.hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  } catch {
    return "";
  }
}

/**
 * Host for a face when Google has no photo. A signature website wins.
 * A public host (Gmail, LinkedIn) does not.
 */
export function iconHost(email: string, website?: string): string {
  const fromSite = hostOfWebsite(website);
  if (fromSite && !publicHost(fromSite)) return fromSite;
  return companyDomain(email);
}
