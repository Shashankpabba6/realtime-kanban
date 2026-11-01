/**
 * Fractional indexing: generate a string key that sorts strictly between two others.
 *
 * Keys are base-62 digit strings read as a fraction 0.k1k2k3... and compared byte-wise
 * (the columns use COLLATE "C" so Postgres sorts them the same way JavaScript does).
 * A key never ends in "0", which keeps every key unique and guarantees there is always
 * room between any two keys. Same idea as Figma's / rocicorp's fractional-indexing.
 */
export const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

function midpoint(a: string, b: string | null): string {
  if (b !== null && a >= b) throw new Error(`${a} >= ${b}`);
  if (a.endsWith("0") || (b && b.endsWith("0"))) throw new Error("keys must not end in 0");
  if (b !== null) {
    // strip the shared prefix (treating a as padded with zeros)
    let n = 0;
    while ((a[n] ?? "0") === b[n]) n++;
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
  }
  const da = a ? DIGITS.indexOf(a[0]!) : 0;
  const db = b !== null ? DIGITS.indexOf(b[0]!) : DIGITS.length;
  if (db - da > 1) {
    return DIGITS[Math.round(0.5 * (da + db))]!;
  }
  // adjacent digits: keep a's first digit and recurse on the rest
  if (b !== null && b.length > 1) return b.slice(0, 1);
  return DIGITS[da]! + midpoint(a.slice(1), null);
}

/** Key strictly between `before` (or the start) and `after` (or the end). */
export function keyBetween(before: string | null, after: string | null): string {
  return midpoint(before ?? "", after);
}

/** n evenly spread keys, e.g. for seeding a column. */
export function initialKeys(n: number): string[] {
  const out: string[] = [];
  let prev: string | null = null;
  for (let i = 0; i < n; i++) {
    prev = keyBetween(prev, null);
    out.push(prev);
  }
  return out;
}
