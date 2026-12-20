const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** TickTick all-day due stamp: `yyyy-MM-dd'T'HH:mm:ssZ` with a numeric offset. */
export function ticktickAllDayDueDate(day: string, timeZoneOffsetMinutes = -new Date(`${day}T00:00:00`).getTimezoneOffset()): string {
  if (!DAY.test(day)) return "";
  const sign = timeZoneOffsetMinutes >= 0 ? "+" : "-";
  const abs = Math.abs(timeZoneOffsetMinutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, "0");
  const mm = String(abs % 60).padStart(2, "0");
  return `${day}T00:00:00${sign}${hh}${mm}`;
}

export function ticktickLocalTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}
