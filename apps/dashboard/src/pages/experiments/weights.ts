/** Keep the existing split until the number of variants changes. */
export function experimentWeights(variants: readonly { weight?: number }[]): number[] {
  const weights = variants.map(v => v.weight ?? 0);
  if (weights.every(value => value > 0) && weights.reduce((sum, value) => sum + value, 0) === 100) return weights;
  return variants.map((_, i) => Math.floor(100 / variants.length) + (i < 100 % variants.length ? 1 : 0));
}
