/**
 * Copybook cover colours (ADR-055). Each course keeps one colour everywhere
 * (its cover, its tags in the week), picked from its id so it never changes.
 * All pass WCAG AA with white text.
 */
export const COVER_COLOURS = [
  '#2E7D5B', // green
  '#2B5FA8', // blue
  '#B23A3A', // red
  '#A85A12', // orange
  '#6A4C9C', // purple
  '#1F7378', // teal
  '#6E6227', // ochre
  '#A3466F', // plum
] as const;

export function coverColour(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return COVER_COLOURS[hash % COVER_COLOURS.length]!;
}
