function normalize(value: string): string {
  return value.replace(/\s+/g, ' ').trim().normalize('NFKC').toLocaleLowerCase();
}

// Written labels explain ordinary controls. Symbols and icon-only controls
// can need their accessible name; explicit distinct details opt in.
export function actionHintText(name: string, visibleText: string, explicit = ''): string | null {
  const text = explicit || name;
  const visible = normalize(visibleText);
  const normalized = normalize(text);
  if (!normalized || visible === normalized) return null;
  if (!explicit && /[\p{L}\p{N}]/u.test(visible)) return null;
  if (explicit && visible && visible.includes(normalized)) return null;
  return text;
}
