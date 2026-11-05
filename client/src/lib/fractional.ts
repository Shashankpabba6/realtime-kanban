// Copy of server/src/fractional.ts, used only to place a card optimistically while the
// move request is in flight. The server recomputes the real key and its answer wins.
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

