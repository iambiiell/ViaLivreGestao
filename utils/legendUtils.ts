import { matchesNormalizedSearch } from './search';

export type LegendDayKey = 'weekdays' | 'saturday' | 'sunday';
export type LegendDirectionKey = 'ida' | 'volta';

export type DirectionalDayTimes = Record<LegendDayKey, { ida: string[]; volta: string[] }>;

export function createEmptyDirectionalDayTimes(): DirectionalDayTimes {
  return {
    weekdays: { ida: [], volta: [] },
    saturday: { ida: [], volta: [] },
    sunday: { ida: [], volta: [] },
  };
}

/**
 * Ordena legendas em ordem alfabética pela abreviação ou símbolo (pt-BR, case-insensitive).
 * Usa a descrição (texto) apenas como critério de desempate caso dois símbolos sejam equivalentes.
 */
export function sortLegendsAlphabetically<T extends { symbol: string; text?: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const aSym = (a.symbol || '').trim();
    const bSym = (b.symbol || '').trim();

    const symCmp = aSym.localeCompare(bSym, 'pt-BR', {
      sensitivity: 'base',
      numeric: true,
    });
    if (symCmp !== 0) return symCmp;

    return (a.text || '').trim().localeCompare((b.text || '').trim(), 'pt-BR', {
      sensitivity: 'base',
      numeric: true,
    });
  });
}

export function getLegendTimesList(entry: { times?: string[]; time?: string }): string[] {
  if (Array.isArray(entry.times) && entry.times.length > 0) {
    return entry.times.map((t) => String(t).trim()).filter(Boolean);
  }
  if (entry.time && String(entry.time).trim()) {
    return [String(entry.time).trim()];
  }
  return [];
}

export function matchesLegendDirection(
  entryDirection: string | undefined | null,
  targetDirection: LegendDirectionKey,
  simultaneousDepartures = false
): boolean {
  if (simultaneousDepartures) return true;
  if (!entryDirection) return true;
  const normalized = String(entryDirection).trim().toLowerCase();
  if (normalized === 'both' || normalized === 'ambos') return true;
  return normalized === targetDirection;
}

export function legendMatchesQuery(
  legend: { symbol?: string | null; text?: string | null },
  query: string,
  exactSymbol = ''
): boolean {
  const sym = (legend.symbol || '').trim().toLowerCase();
  const q = (query || '').trim();
  const exact = (exactSymbol || '').trim().toLowerCase();

  if (exact && sym !== exact) return false;
  if (q) {
    return matchesNormalizedSearch(q, legend.symbol, legend.text);
  }
  return true;
}
