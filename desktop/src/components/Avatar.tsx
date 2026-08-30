import { personSwatch } from "../format";
import type { Person } from "../types";

export function Avatar({ person, size = 28 }: { person: Person; size?: number }) {
  const swatch = personSwatch(person.color);
  return (
    <span
      className="avatar"
      style={{
        width: size,
        height: size,
        fontSize: Math.max(10, size * 0.36),
        background: swatch.fill,
        color: swatch.on,
      }}
      title={`${person.name} <${person.email}>`}
    >
      {person.initials}
    </span>
  );
}

export function AvatarStack({ people, size = 22 }: { people: Person[]; size?: number }) {
  const shown = people.slice(0, 3);
  const width = shown.length === 0 ? size : size + (shown.length - 1) * size * 0.64;
  return (
    <span className="avatar-stack" style={{ width, height: size }}>
      {shown.map((person, i) => (
        <span key={person.email} style={{ left: i * size * 0.64, zIndex: shown.length - i }}>
          <Avatar person={person} size={size} />
        </span>
      ))}
    </span>
  );
}
