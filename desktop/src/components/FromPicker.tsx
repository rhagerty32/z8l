import { useEffect, useState } from "react";
import { desktopAPI, type SendAsWire } from "../desktopApi";
import { preferredFromEmail, setPreferredFromEmail } from "../sendAs";

/** Send-as From picker. Hidden unless the account has more than one identity. */
export function FromPicker() {
  const [identities, setIdentities] = useState<SendAsWire[]>([]);
  const [value, setValue] = useState<string>(() => preferredFromEmail() ?? "");

  useEffect(() => {
    let live = true;
    void desktopAPI()
      ?.sendAsIdentities?.()
      .then((list) => {
        if (live) setIdentities(list ?? []);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  if (identities.length < 2) return null;
  const fallback = identities.find((i) => i.isDefault) ?? identities[0]!;
  const current = identities.some((i) => i.email === value) ? value : fallback.email;

  return (
    <label className="composer-from-picker">
      <span>From</span>
      <select
        aria-label="Send from"
        value={current}
        onChange={(event) => {
          setValue(event.target.value);
          setPreferredFromEmail(event.target.value);
        }}
      >
        {identities.map((identity) => (
          <option key={identity.email} value={identity.email}>
            {identity.name ? `${identity.name} <${identity.email}>` : identity.email}
          </option>
        ))}
      </select>
    </label>
  );
}
