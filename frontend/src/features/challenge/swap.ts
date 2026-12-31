/**
 * If `shown` is `truth` with exactly two characters swapped (e.g. "₹18,500" -> "₹81,500"),
 * returns their positions. Otherwise null.
 */
export function findSwappedPair(truth: string, shown: string): [number, number] | null {
  if (truth.length !== shown.length) return null;
  const diff: number[] = [];
  for (let i = 0; i < truth.length; i++) {
    if (truth[i] !== shown[i]) diff.push(i);
  }
  if (diff.length !== 2) return null;
  const [i, j] = diff as [number, number];
  return truth[i] === shown[j] && truth[j] === shown[i] ? [i, j] : null;
}
