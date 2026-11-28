/**
 * Plate handling.
 *
 * Cameras misread similar-looking characters (O and 0, I and 1, ...), so every
 * lookup uses a "plate key": the plate uppercased, stripped of spaces and
 * punctuation, with look-alike characters folded together. The plate as read
 * is kept separately for display.
 */
const CONFUSABLES: Record<string, string> = {
  O: '0', Q: '0', D: '0',
  I: '1', L: '1',
  Z: '2',
  S: '5',
  B: '8',
  G: '6',
};

/** Uppercase and strip anything that is not a letter or digit. */
export function normalizePlate(raw: string): string {
  return (raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Matching key: normalized plate with look-alike characters folded. */
export function plateKey(raw: string): string {
  return normalizePlate(raw)
    .split('')
    .map((c) => CONFUSABLES[c] ?? c)
    .join('');
}

/** Display form: uppercase with single spaces; UK-style "AB12 CDE" when it fits. */
export function displayPlate(raw: string): string {
  const n = normalizePlate(raw);
  if (/^[A-Z]{2}[0-9]{2}[A-Z]{3}$/.test(n)) return `${n.slice(0, 4)} ${n.slice(4)}`;
  return (raw ?? '').toUpperCase().trim().replace(/[^A-Z0-9 -]/g, '').replace(/\s+/g, ' ');
}

export function isPlausiblePlate(raw: string): boolean {
  const n = normalizePlate(raw);
  return n.length >= 2 && n.length <= 10;
}
