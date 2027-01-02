// UTC RFC 3339 serialization is deliberately based on the source fraction rather
// than Date's millisecond precision. Dates without an offset are not instants.
export function utcTimestamp(value: string): string | undefined {
  const parts = /^(\d{4}-\d{2}-\d{2})[Tt](\d{2}:\d{2}:\d{2})(\.\d+)?([Zz]|[+-]\d{2}:\d{2})$/.exec(value);
  if (!parts) return undefined;
  const [, date, time, fraction = '', offset] = parts;
  if (!date || !time || !offset) return undefined;
  const wallTime = new Date(`${date}T${time}Z`);
  if (Number.isNaN(wallTime.getTime()) || wallTime.toISOString().slice(0, 19) !== `${date}T${time}`) return undefined;
  const parsed = new Date(`${date}T${time}${offset.toUpperCase()}`);
  if (Number.isNaN(parsed.getTime())) return undefined;
  const iso = parsed.toISOString();
  // RFC 3339 has a four-digit calendar year; an extreme offset could cross that boundary.
  if (!/^\d{4}-/.test(iso)) return undefined;
  return iso.slice(0, 19) + fraction + 'Z';
}

// A datetime-local input has the browser's local wall-clock semantics, like
// the existing form submission. Invalid or empty draft values have no instant.
export function localInputTimestamp(value: string): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(value)) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}
