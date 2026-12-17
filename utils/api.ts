/**
 * Utilitário centralizado para resolução de URL base da API e validação de respostas JSON.
 * Permite operar tanto com funções serverless no Netlify (/api/* -> /.netlify/functions/api/*)
 * quanto com um backend Node/Express externo configurado via VITE_API_BASE_URL.
 */

const normalizeBaseUrl = (raw?: string | null): string => {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  return '';
};

export const getApiBaseUrl = (): string => {
  try {
    const envBase =
      (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_API_BASE_URL) ||
      (typeof process !== 'undefined' && process.env?.VITE_API_BASE_URL) ||
      '';
    const normalizedEnv = normalizeBaseUrl(envBase);
    if (normalizedEnv) return normalizedEnv;

    if (typeof window !== 'undefined' && window.localStorage) {
      const override = normalizeBaseUrl(window.localStorage.getItem('vialivre_api_base_url'));
      if (override) return override;
    }
  } catch {}
  return '';
};

export const apiUrl = (path: string): string => {
  if (!path) return getApiBaseUrl();
  if (/^https?:\/\//i.test(path)) return path;
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const base = getApiBaseUrl();
  return base ? `${base}${normalizedPath}` : normalizedPath;
};

const isHtmlResponse = (text: string, contentType?: string | null): boolean => {
  const ct = (contentType || '').toLowerCase();
  if (ct.includes('text/html')) return true;
  const sample = (text || '').trimStart().slice(0, 80).toLowerCase();
  return sample.startsWith('<!doctype') || sample.startsWith('<html') || sample.startsWith('<head') || sample.startsWith('<body');
};

export async function parseApiError(res: Response): Promise<string> {
  const contentType = res.headers.get('content-type') || '';
  const rawText = await res.text().catch(() => '');

  if (isHtmlResponse(rawText, contentType)) {
    if (res.status === 404) {
      return `HTTP 404: Rota da API indisponível no servidor/Netlify (resposta HTML recebida). Verifique se as funções Netlify (/api/*) e DATABASE_URL estão configuradas.`;
    }
    return `HTTP ${res.status}: O servidor retornou uma página HTML em vez de JSON. Verifique o roteamento da API.`;
  }

  try {
    const parsed = JSON.parse(rawText);
    const msg = parsed?.error || parsed?.message || parsed?.details;
    if (msg) return `HTTP ${res.status}: ${msg}`;
  } catch {}

  const cleanText = rawText.replace(/\s+/g, ' ').trim();
  return cleanText ? `HTTP ${res.status}: ${cleanText.slice(0, 220)}` : `HTTP ${res.status}`;
}

export async function parseJsonResponse<T = any>(res: Response): Promise<T> {
  const contentType = res.headers.get('content-type') || '';
  const rawText = await res.text();

  if (isHtmlResponse(rawText, contentType)) {
    throw new Error(
      'Rota da API retornou HTML em vez de JSON. Verifique o arquivo netlify.toml, as funções em /.netlify/functions/api ou VITE_API_BASE_URL.'
    );
  }

  if (!rawText || !rawText.trim()) {
    return null as T;
  }

  try {
    return JSON.parse(rawText) as T;
  } catch {
    throw new Error(`Resposta JSON inválida recebida da API (HTTP ${res.status}).`);
  }
}

let sseCapabilityPromise: Promise<boolean> | null = null;
let sseCapabilityCheckedAt = 0;
const SSE_CAPABILITY_TTL_MS = 60_000;

export function resetSseCapabilityCache(): void {
  sseCapabilityPromise = null;
  sseCapabilityCheckedAt = 0;
}

export async function canUseSseRealtime(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof EventSource === 'undefined') {
    return false;
  }

  const now = Date.now();
  if (sseCapabilityPromise && now - sseCapabilityCheckedAt < SSE_CAPABILITY_TTL_MS) {
    return sseCapabilityPromise;
  }

  sseCapabilityCheckedAt = now;
  sseCapabilityPromise = (async () => {
    try {
      const healthController = new AbortController();
      const healthTimer = setTimeout(() => healthController.abort(), 3500);
      try {
        const healthRes = await fetch(apiUrl('/api/health'), {
          headers: { Accept: 'application/json' },
          signal: healthController.signal
        });
        if (healthRes.ok) {
          const ct = (healthRes.headers.get('content-type') || '').toLowerCase();
          if (ct.includes('application/json')) {
            const health = await healthRes.json().catch(() => null);
            if (health?.runtime === 'netlify-serverless' || health?.realtimeSse === false) {
              return false;
            }
          }
        }
      } finally {
        clearTimeout(healthTimer);
      }

      const probeController = new AbortController();
      const probeTimer = setTimeout(() => probeController.abort(), 3500);
      try {
        const res = await fetch(apiUrl('/api/events'), {
          method: 'GET',
          headers: { Accept: 'text/event-stream' },
          signal: probeController.signal
        });
        const contentType = (res.headers.get('content-type') || '').toLowerCase();
        const isSse = res.ok && contentType.includes('text/event-stream');
        probeController.abort();
        return isSse;
      } finally {
        clearTimeout(probeTimer);
      }
    } catch {
      return false;
    }
  })();

  return sseCapabilityPromise;
}

