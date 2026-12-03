/**
 * Safe numeric coercion helper for values arriving from PostgreSQL (which returns
 * NUMERIC columns as strings), form inputs, or cached JSON state.
 */
export const toNum = (v: unknown): number => {
  if (typeof v === 'number') {
    return Number.isFinite(v) ? v : 0;
  }
  if (v === null || v === undefined || typeof v === 'boolean') {
    return 0;
  }
  if (typeof v === 'string') {
    const trimmed = v.trim();
    if (!trimmed) return 0;

    // Remove currency symbols and whitespace, keeping digits, signs, dots, and commas
    let cleaned = trimmed.replace(/[^\d.,-]/g, '');
    if (!cleaned || cleaned === '-' || cleaned === '.' || cleaned === ',') return 0;

    // If both '.' and ',' are present, the last separator is the decimal separator
    const lastComma = cleaned.lastIndexOf(',');
    const lastDot = cleaned.lastIndexOf('.');
    if (lastComma !== -1 && lastDot !== -1) {
      if (lastComma > lastDot) {
        // Brazilian format: 1.234,56
        cleaned = cleaned.replace(/\./g, '').replace(',', '.');
      } else {
        // US format: 1,234.56
        cleaned = cleaned.replace(/,/g, '');
      }
    } else if (lastComma !== -1) {
      // Only comma present: treat as decimal separator (e.g. 12,50)
      cleaned = cleaned.replace(',', '.');
    }

    const n = Number(cleaned);
    return Number.isFinite(n) ? n : 0;
  }

  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/**
 * Safely sums multiple unknown values by converting each to a finite number first.
 */
export const sumNums = (...values: unknown[]): number => {
  let total = 0;
  for (const val of values) {
    total += toNum(val);
  }
  return Number.isFinite(total) ? total : 0;
};

/**
 * Safely formats any numeric or string value with fixed decimal places.
 */
export const formatFixed = (v: unknown, decimals = 2): string => {
  return toNum(v).toFixed(decimals);
};
