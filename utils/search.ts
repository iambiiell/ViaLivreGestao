/**
 * Utilitário centralizado para normalização e consulta de registros em todo o sistema.
 * Ignora acentos, letras maiúsculas/minúsculas, pontos, traços, barras, parênteses e demais caracteres especiais.
 */

export function normalizeSearchFold(value: unknown): string {
  if (value === undefined || value === null) return '';
  return String(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function normalizeSearchAlnum(value: unknown): string {
  return normalizeSearchFold(value).replace(/[^a-z0-9]+/g, '');
}

export function normalizeSearchSpaced(value: unknown): string {
  return normalizeSearchFold(value)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function flattenFieldValues(input: unknown, out: string[]): void {
  if (input === undefined || input === null || input === false) return;
  if (Array.isArray(input)) {
    for (const item of input) {
      flattenFieldValues(item, out);
    }
    return;
  }
  if (typeof input === 'object') {
    for (const val of Object.values(input as Record<string, unknown>)) {
      if (typeof val === 'string' || typeof val === 'number') {
        flattenFieldValues(val, out);
      }
    }
    return;
  }
  const str = String(input).trim();
  if (str) out.push(str);
}

/**
 * Verifica se uma consulta corresponde a um ou mais campos de um registro.
 * Ignora pontos, traços, barras, espaços extras, acentos e demais caracteres especiais.
 */
export function matchesNormalizedSearch(query: string, ...fields: Array<unknown>): boolean {
  if (!query || !String(query).trim()) return true;

  const rawQuery = String(query).trim();
  const cleanQuery = normalizeSearchAlnum(rawQuery);
  const spacedQuery = normalizeSearchSpaced(rawQuery);

  const flatValues: string[] = [];
  for (const field of fields) {
    flattenFieldValues(field, flatValues);
  }
  if (flatValues.length === 0) return false;

  const combinedRaw = flatValues.join(' ');
  const combinedClean = normalizeSearchAlnum(combinedRaw);

  // Se o usuário digitou apenas símbolos/pontuação
  if (!cleanQuery) {
    return normalizeSearchFold(combinedRaw).includes(normalizeSearchFold(rawQuery));
  }

  // 1. Correspondência contígua ignorando pontuação e acentos (ex: "12345678000190" em "12.345.678/0001-90", "abc1234" em "ABC-1234")
  if (combinedClean.includes(cleanQuery)) {
    return true;
  }

  // 2. Correspondência por qualquer campo individualmente
  for (const val of flatValues) {
    if (normalizeSearchAlnum(val).includes(cleanQuery)) {
      return true;
    }
  }

  // 3. Correspondência multi-termo fora de ordem (ex: "cidade barra" encontra "Viação Cidade Alta" + "Barra Mansa")
  if (spacedQuery) {
    const tokens = spacedQuery.split(/\s+/).filter(Boolean);
    if (tokens.length > 1) {
      return tokens.every((token) => combinedClean.includes(token));
    }
  }

  return false;
}

/**
 * Monta string auxiliar com múltiplos campos de busca para opções e listas.
 */
export function buildSearchText(...fields: Array<unknown>): string {
  const flat: string[] = [];
  for (const f of fields) {
    flattenFieldValues(f, flat);
  }
  return flat.join(' ');
}
