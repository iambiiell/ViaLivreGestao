import serverless from 'serverless-http';
import { createApiApp } from '../../server/app';

const app = createApiApp({ isServerless: true });

const serverlessHandler = serverless(app);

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
    return {
      ...response,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        ...(response?.headers || {})
      }
    };
  } catch (err: any) {
    console.error('[Netlify Function /api] Erro inesperado:', err?.message || err);
    return {
      statusCode: 500,
      headers: {
        'Content-Type': 'application/json; charset=utf-8'
      },
      body: JSON.stringify({
        error: err?.message || 'Erro interno na função Netlify ao acessar o PostgreSQL.'
      })
    };
  }
};
