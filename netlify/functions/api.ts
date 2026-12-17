import serverless from 'serverless-http';
import zlib from 'zlib';
import { createApiApp } from '../../server/app';

const app = createApiApp({ isServerless: true });

const serverlessHandler = serverless(app, {
  binary: ['image/*', 'application/pdf', 'application/octet-stream']
});

const LAMBDA_MAX_SAFE_BYTES = 5_600_000;

function normalizeNetlifyPath(event: any): string {
  const rawPath = String(event?.path || '/');
  if (rawPath.startsWith('/.netlify/functions/api')) {
    const stripped = rawPath.replace(/^\/\.netlify\/functions\/api/, '') || '/';
    return stripped.startsWith('/api/') || stripped === '/api'
      ? stripped
      : `/api${stripped.startsWith('/') ? stripped : `/${stripped}`}`;
  }
  if (rawPath.startsWith('/api/') || rawPath === '/api') {
    return rawPath;
  }
  return `/api${rawPath.startsWith('/') ? rawPath : `/${rawPath}`}`;
}

function normalizeHeadersCaseInsensitive(rawHeaders: Record<string, any> | undefined): Record<string, any> {
  const normalized: Record<string, any> = {};
  if (!rawHeaders || typeof rawHeaders !== 'object') {
    return { 'content-type': 'application/json; charset=utf-8' };
  }

  let hasContentType = false;
  for (const [k, v] of Object.entries(rawHeaders)) {
    if (v === undefined) continue;
    const lower = k.toLowerCase();
    if (lower === 'content-type') {
      hasContentType = true;
      normalized['content-type'] = v;
    } else {
      normalized[lower] = v;
    }
  }

  if (!hasContentType) {
    normalized['content-type'] = 'application/json; charset=utf-8';
  }
  return normalized;
}

function acceptsGzip(eventHeaders: Record<string, any> | undefined): boolean {
  if (!eventHeaders || typeof eventHeaders !== 'object') return false;
  for (const [k, v] of Object.entries(eventHeaders)) {
    if (k.toLowerCase() === 'accept-encoding' && typeof v === 'string') {
      return v.toLowerCase().includes('gzip');
    }
  }
  return false;
}

export const handler = async (event: any, context: any) => {
  if (context && typeof context === 'object') {
    context.callbackWaitsForEmptyEventLoop = false;
  }

  try {
    const normalizedEvent = {
      ...event,
      path: normalizeNetlifyPath(event)
    };
    const response: any = await serverlessHandler(normalizedEvent, context);
    const headers = normalizeHeadersCaseInsensitive(response?.headers);
    let body = response?.body ?? '';
    let isBase64Encoded = Boolean(response?.isBase64Encoded);
    const statusCode = typeof response?.statusCode === 'number' ? response.statusCode : 200;

    const contentType = String(headers['content-type'] || '').toLowerCase();
    const isSse = contentType.includes('text/event-stream');

    if (
      !isBase64Encoded &&
      !isSse &&
      typeof body === 'string' &&
      body.length > 262_144 &&
      acceptsGzip(event?.headers)
    ) {
      try {
        const rawBytes = Buffer.byteLength(body, 'utf8');
        const gz = zlib.gzipSync(Buffer.from(body, 'utf8'), { level: 6 });
        if (gz.length < rawBytes) {
          body = gz.toString('base64');
          isBase64Encoded = true;
          headers['content-encoding'] = 'gzip';
          headers['vary'] = headers['vary'] ? `${headers['vary']}, Accept-Encoding` : 'Accept-Encoding';
          delete headers['content-length'];
          delete headers['etag'];
        }
      } catch {}
    }

    if (typeof body === 'string' && Buffer.byteLength(body, 'utf8') > LAMBDA_MAX_SAFE_BYTES) {
      console.error('[Netlify Function /api] Resposta excedeu limite seguro do Lambda:', Buffer.byteLength(body, 'utf8'));
      return {
        statusCode: 413,
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify({
          error: 'Payload muito grande para resposta única serverless. Utilize paginação ou compact_media=true.'
        })
      };
    }

    return {
      statusCode,
      headers,
      isBase64Encoded,
      body
    };
  } catch (err: any) {
    console.error('[Netlify Function /api] Erro inesperado:', err?.message || err);
    return {
      statusCode: 500,
      headers: {
        'content-type': 'application/json; charset=utf-8'
      },
      body: JSON.stringify({
        error: err?.message || 'Erro interno na função Netlify ao acessar o PostgreSQL.'
      })
    };
  }
};
