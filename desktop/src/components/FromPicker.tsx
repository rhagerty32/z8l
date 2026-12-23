import { ChevronDown } from "lucide-react";
import { useEffect, useState } from "react";
import { desktopAPI, type SendAsWire } from "../desktopApi";
import { preferredFromEmail, setPreferredFromEmail } from "../sendAs";

function identityTitle(identity: SendAsWire): string {
  return identity.name ? `${identity.name} <${identity.email}>` : identity.email;
}

export function useSendAsIdentities(): SendAsWire[] {
  const [identities, setIdentities] = useState<SendAsWire[]>([]);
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
  return identities;
}

/** Send-as From picker. Hidden unless the account has more than one identity. */
export function FromPicker() {
  const identities = useSendAsIdentities();
  const [value, setValue] = useState<string>(() => preferredFromEmail() ?? "");

  if (identities.length < 2) return null;
  const fallback = identities.find((i) => i.isDefault) ?? identities[0]!;
  const current = identities.some((i) => i.email === value) ? value : fallback.email;
  const currentIdentity = identities.find((i) => i.email === current) ?? fallback;
  const tooltip = identityTitle(currentIdentity);

  return (
    <label className="composer-from-picker" title={tooltip}>
      <span className="composer-from-label">From</span>
      <span className="composer-from-value">{current}</span>
      <ChevronDown size={12} strokeWidth={2} className="composer-from-chevron" aria-hidden />
      <select
        aria-label="Send from"
        title={tooltip}
        value={current}
        onChange={(event) => {
          setValue(event.target.value);
          setPreferredFromEmail(event.target.value);
        }}
      >
        {identities.map((identity) => (
          <option key={identity.email} value={identity.email} title={identityTitle(identity)}>
            {identityTitle(identity)}
          </option>
        ))}
      </select>
    </label>
  );
}
