const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export const fmt = (cents: number | null | undefined): string =>
  cents === null || cents === undefined ? '—' : usd.format(cents / 100);

/** "12.5", "$1,234.56" -> cents. "" -> undefined. Throws on junk. */
export function toCents(input: string): number | undefined {
  const t = input.replace(/[$,\s]/g, '');
  if (t === '') return undefined;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) throw new Error(`"${input}" is not a dollar amount`);
  return Math.round(Number(t) * 100);
}

export const toDollars = (cents: number | null | undefined): string =>
  cents === null || cents === undefined ? '' : (cents / 100).toFixed(2);
