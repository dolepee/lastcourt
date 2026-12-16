/** Parse a human XLM amount into integer stroops without floating point arithmetic. */
export function parseXlmToStroops(input: string): number | null {
  const value = input.trim();
  if (!/^\d{1,7}(\.\d{1,7})?$/.test(value)) return null;
  const [whole, frac = ''] = value.split('.');
  const stroops = Number(whole) * 10_000_000 + Number(frac.padEnd(7, '0') || '0');
  if (!Number.isSafeInteger(stroops) || stroops <= 0) return null;
  return stroops;
}

export function stroopsToXlm(stroops: number): string {
  const whole = Math.floor(stroops / 10_000_000);
  const frac = String(stroops % 10_000_000).padStart(7, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : String(whole);
}

/** Stellar payment amount: always 7 decimal places. */
export function stroopsToAmount(stroops: number): string {
  const whole = Math.floor(stroops / 10_000_000);
  const frac = String(stroops % 10_000_000).padStart(7, '0');
  return `${whole}.${frac}`;
}
