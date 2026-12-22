import { useEffect, useState, type MouseEvent as ReactMouseEvent } from "react";
import { useAppPrefs } from "../appPrefs";
import { iconHost } from "../contactDomain";
import { ensureDomainIcon, useSpaces } from "../spaces/spacesStore";
import type { Person } from "../types";

export function Avatar({
  person,
  size = 28,
  onClick,
  title,
  logo,
}: {
  person: Person;
  size?: number;
  onClick?: (event: ReactMouseEvent<HTMLButtonElement>) => void;
  title?: string;
  /** A product mark, used in place of the photo or the letter. */
  logo?: string;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const googleSrc = person.pictureURL && failed !== person.pictureURL ? person.pictureURL : undefined;
  const host = iconHost(person.displayEmail || person.email, person.website);
  const domainIcon = useSpaces((state) => (host ? state.domainIcons[host] : undefined));
  useEffect(() => {
    if (!googleSrc && host) ensureDomainIcon(host);
  }, [googleSrc, host]);
  const mark = !googleSrc && domainIcon && failed !== domainIcon ? domainIcon : undefined;
  const src = logo || googleSrc || mark;
  const fillMark = useAppPrefs().avatarMarkFill;
  const label = title ?? `${person.name} <${person.email}>`;
  const style = {
    width: size,
    height: size,
    minWidth: size,
    maxWidth: size,
    minHeight: size,
    maxHeight: size,
    // Two initials have to fit the diameter. A fixed 11px floor overflows the 16px chip.
    fontSize: size <= 18 ? Math.max(7, Math.round(size * 0.46)) : Math.max(11, Math.round(size * 0.36)),
  };
  const brand = Boolean(logo) || Boolean(mark && src === mark);
  const faceClass = brand ? (fillMark && !logo ? "avatar is-logo is-fill" : "avatar is-logo") : "avatar";
  const inner = src ? (
    <img
      src={src}
      alt=""
      width={size}
      height={size}
      className={brand ? "is-mark" : undefined}
      referrerPolicy="no-referrer"
      draggable={false}
      onError={() => setFailed(src)}
    />
  ) : (
    person.initials
  );
  const face = onClick ? (
    <button type="button" className={`${faceClass} avatar-btn`} style={style} title={label} onClick={onClick}>
      {inner}
    </button>
  ) : (
    <span className={faceClass} style={style} title={label}>
      {inner}
    </span>
  );
  return <span className="avatar-wrap">{face}</span>;
}

export function AvatarStack({
  people,
  size = 22,
  onPersonClick,
}: {
  people: Person[];
  size?: number;
  onPersonClick?: (person: Person, event: ReactMouseEvent<HTMLButtonElement>) => void;
}) {
  const shown = people.slice(0, 3);
  const width = shown.length === 0 ? size : size + (shown.length - 1) * size * 0.64;
  return (
    <span className="avatar-stack" style={{ width, height: size }}>
      {shown.map((person, i) => (
        <span
          key={person.email}
          data-person-email={person.email}
          style={{ left: i * size * 0.64, zIndex: shown.length - i }}
        >
          <Avatar
            person={person}
            size={size}
            title={onPersonClick ? `Profile · ${person.name}` : undefined}
            onClick={onPersonClick ? (event) => onPersonClick(person, event) : undefined}
          />
        </span>
      ))}
    </span>
  );
}

export function PinnedAvatarCluster({
  people,
  diameter = 56,
}: {
  people: Person[];
  diameter?: number;
}) {
  const shown = people.slice(0, 3);
  const place = (person: Person, size: number, x: number, y: number, z: number) => (
    <span
      key={person.email}
      className="avatar-cluster-item"
      style={{
        left: diameter * 0.5 - size * 0.5 + x,
        top: diameter * 0.5 - size * 0.5 + y,
        zIndex: z,
      }}
    >
      <Avatar person={person} size={size} />
    </span>
  );

  return (
    <span
      className={shown.length > 1 ? "avatar-cluster is-overlap" : "avatar-cluster"}
      style={{ width: diameter, height: diameter }}
    >
      {shown.length === 0 ? null : shown.length === 1 ? (
        place(shown[0]!, diameter, 0, 0, 1)
      ) : shown.length === 2 ? (
        <>
          {place(shown[0]!, diameter * 0.66, -diameter * 0.18, diameter * 0.16, 1)}
          {place(shown[1]!, diameter * 0.66, diameter * 0.18, -diameter * 0.16, 2)}
        </>
      ) : (
        <>
          {place(shown[0]!, diameter * 0.52, 0, -diameter * 0.22, 3)}
          {place(shown[1]!, diameter * 0.52, -diameter * 0.22, diameter * 0.18, 2)}
          {place(shown[2]!, diameter * 0.52, diameter * 0.22, diameter * 0.18, 1)}
        </>
      )}
    </span>
  );
}
