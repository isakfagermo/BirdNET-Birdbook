/** Accent/case-insensitive search key; folds Norwegian ø/æ/å so "maar" style typing still matches. */
export function normaliseSearch(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ø/gi, "o")
    .replace(/æ/gi, "ae")
    .toLowerCase()
    .trim();
}
