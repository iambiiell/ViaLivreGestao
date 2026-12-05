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
 * Ordena legendas em ordem alfabética (pt-BR, case-insensitive).
 * Prioriza o texto/descrição da legenda (ex.: "Atendimento...", "Passa pelo Centro...", "Via..."),
 * usando o símbolo como critério de desempate ou quando não houver descrição.
 */
export function sortLegendsAlphabetically<T extends { symbol: string; text?: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const aText = (a.text || '').trim();
    const bText = (b.text || '').trim();
    const aPrimary = aText || (a.symbol || '').trim();
    const bPrimary = bText || (b.symbol || '').trim();

    const textCmp = aPrimary.localeCompare(bPrimary, 'pt-BR', {
      sensitivity: 'base',
      numeric: true,
    });
    if (textCmp !== 0) return textCmp;

    return (a.symbol || '').trim().localeCompare((b.symbol || '').trim(), 'pt-BR', {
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
