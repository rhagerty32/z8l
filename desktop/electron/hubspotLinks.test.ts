import assert from "node:assert/strict";
import test from "node:test";
import {
  hubSpotFallbackUrl,
  hubSpotRecordUrl,
  parseHubSpotAccount,
  sanitizeHubSpotUiDomain,
} from "./hubspotLinks.js";

test("record URLs use the portal, uiDomain, and object type id", () => {
  const account = { portalId: 1234567, uiDomain: "app.hubspot.com" };
  assert.equal(
    hubSpotRecordUrl(account, "deal", "42"),
    "https://app.hubspot.com/contacts/1234567/record/0-3/42",
  );
  assert.equal(
    hubSpotRecordUrl(account, "contact", "7"),
    "https://app.hubspot.com/contacts/1234567/record/0-1/7",
  );
  assert.equal(
    hubSpotRecordUrl({ portalId: 99, uiDomain: "app-eu1.hubspot.com" }, "company", "5"),
    "https://app-eu1.hubspot.com/contacts/99/record/0-2/5",
  );
  assert.equal(
    hubSpotRecordUrl(account, "email", "9001"),
    "https://app.hubspot.com/contacts/1234567/record/0-49/9001",
  );
});

test("an email deep-links onto its associated record's timeline", () => {
  const account = { portalId: 1234567, uiDomain: "app-na2.hubspot.com" };
  assert.equal(
    hubSpotRecordUrl(account, "deal", "42", "9001"),
    "https://app-na2.hubspot.com/contacts/1234567/record/0-3/42?engagementId=9001",
  );
  // The engagement param never rides on the email object itself.
  assert.equal(
    hubSpotRecordUrl(account, "email", "9001", "9001"),
    "https://app-na2.hubspot.com/contacts/1234567/record/0-49/9001",
  );
});

test("no portal or no id means no record URL, only the fallback", () => {
  assert.equal(hubSpotRecordUrl(null, "deal", "42"), null);
  assert.equal(hubSpotRecordUrl({ portalId: 1, uiDomain: "app.hubspot.com" }, "deal", " "), null);
  assert.equal(hubSpotFallbackUrl(), "https://app.hubspot.com/");
  assert.equal(
    hubSpotFallbackUrl({ portalId: 1, uiDomain: "app-eu1.hubspot.com" }),
    "https://app-eu1.hubspot.com/",
  );
});

test("account-info payloads are validated, hostile uiDomains dropped", () => {
  assert.deepEqual(parseHubSpotAccount({ portalId: 1234567, uiDomain: "app-eu1.hubspot.com" }), {
    portalId: 1234567,
    uiDomain: "app-eu1.hubspot.com",
  });
  assert.deepEqual(parseHubSpotAccount({ portalId: "42" }), {
    portalId: 42,
    uiDomain: "app.hubspot.com",
  });
  assert.equal(parseHubSpotAccount({ portalId: 0 }), null);
  assert.equal(parseHubSpotAccount({ portalId: "nope" }), null);
  assert.equal(parseHubSpotAccount(null), null);
  assert.equal(sanitizeHubSpotUiDomain("evil.example.com"), "app.hubspot.com");
  assert.equal(sanitizeHubSpotUiDomain("https://app.hubspot.com@evil.example"), "app.hubspot.com");
  assert.equal(sanitizeHubSpotUiDomain("APP-NA2.HUBSPOT.COM"), "app-na2.hubspot.com");
});
