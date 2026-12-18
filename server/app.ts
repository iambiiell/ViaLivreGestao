import express from 'express';
import nodemailer from 'nodemailer';
import { GoogleGenAI, Type } from '@google/genai';
import {
  pool,
  ALLOWED_TABLES,
  runQuery,
  initDatabase,
  checkDatabaseHealth,
  fetchAllRows,
  upsertRow,
  updateRowById,
  deleteRowById,
  deleteByField,
  clearTableData,
  authenticateUser,
  lookupUserForReset,
  resetUserPassword,
  resolveRootAdminSystemId,
  restoreBackupData,
  extractBackupTablesMap,
  exportBackupData,
  isDefaultSystemId,
  generateUUID,
  DEFAULT_SYSTEM_UUID
} from './db';

export interface DbBroadcastEvent {
  table: string;
  eventType: 'INSERT' | 'UPDATE' | 'DELETE';
  new?: any;
  old?: any;
  system_id?: string;
}

export interface CreateApiAppOptions {
  isServerless?: boolean;
  onBroadcast?: (event: DbBroadcastEvent) => void;
  getSseClientCount?: () => number;
  onRegisterSseRoute?: (app: express.Express) => void;
}

export function getSmtpConfig() {
  const host = (process.env.SMTP_HOST || '').trim();
  const user = (process.env.SMTP_USER || '').trim();
  const pass = process.env.SMTP_PASS || '';
  const parsedPort = Number(process.env.SMTP_PORT);
  const port = Number.isFinite(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : 587;
  const secure = process.env.SMTP_SECURE === 'true' || port === 465;
  const from = (process.env.SMTP_FROM || '').trim() || user || 'no-reply@vialivre.com.br';
  const configured = Boolean(host && user && pass);
  return { host, user, pass, port, secure, from, configured };
}

function getSystemIdFromRequest(req: express.Request): string | null {
  const headerId = req.headers['x-system-id'];
  const queryId = req.query.system_id;
  const bodyId = req.body?.system_id;
  const candidate =
    (Array.isArray(headerId) ? headerId[0] : headerId) ||
    (Array.isArray(queryId) ? queryId[0] : queryId) ||
    bodyId;
  return candidate ? String(candidate) : null;
}

function getDbErrorStatus(err: any): number {
  if (!pool) return 503;
  const code = String(err?.code || '');
  const msg = String(err?.message || '').toLowerCase();
  if (msg.includes('tabela não permitida') || msg.includes('identificador sql inválido')) return 400;
  if (code === '57014' || msg.includes('timeout')) return 504;
  if (code === '53300' || msg.includes('too many clients') || msg.includes('remaining connection slots')) return 503;
  return 500;
}

const SERVERLESS_MEDIA_COMPACT_BYTES = 3_500_000;
const INLINE_MEDIA_OFFLOAD_THRESHOLD = 16_384;

function compactLargeDataUrlsForServerless(table: string, rows: any[]): { rows: any[]; compacted: boolean } {
  if (!Array.isArray(rows) || rows.length === 0) {
    return { rows, compacted: false };
  }
  const safeTable = String(table).toLowerCase();
  let changed = false;

  const compactedRows = rows.map((row) => {
    if (!row || typeof row !== 'object' || !row.id) return row;
    let rowCopy: Record<string, any> | null = null;
    for (const [col, val] of Object.entries(row)) {
      if (
        typeof val === 'string' &&
        val.length > INLINE_MEDIA_OFFLOAD_THRESHOLD &&
        val.startsWith('data:') &&
        /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(col)
      ) {
        if (!rowCopy) rowCopy = { ...row };
        rowCopy[col] = `/api/media/${safeTable}/${encodeURIComponent(String(row.id))}/${col}`;
        changed = true;
      }
    }
    return rowCopy || row;
  });

  return { rows: compactedRows, compacted: changed };
}

function isAllowedCorsOrigin(origin: string): boolean {
  if (!origin) return false;
  const customOrigins = (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  if (customOrigins.includes(origin)) return true;

  try {
    const parsed = new URL(origin);
    const hostname = parsed.hostname.toLowerCase();
    return (
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname.endsWith('.netlify.app') ||
      hostname.endsWith('.run.app')
    );
  } catch {
    return false;
  }
}

function getValidGeminiApiKey(): string | null {
  const candidate = process.env.GEMINI_API_KEY || process.env.VITE_GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (candidate && typeof candidate === 'string' && candidate.trim()) {
    return candidate.trim();
  }
  return null;
}

export function createApiApp(options: CreateApiAppOptions = {}) {
  const app = express();
  const broadcast = options.onBroadcast || (() => {});
  const getSseClientCount = options.getSseClientCount || (() => 0);

  // Coalescing & short-lived cache for read endpoints to prevent connection slot exhaustion
  const READ_CACHE_TTL_MS = 5000;
  const HEALTH_OK_CACHE_TTL_MS = 10000;
  const HEALTH_ERR_CACHE_TTL_MS = 3000;
  const inFlightTableReads = new Map<string, Promise<any>>();
  const tableReadCache = new Map<string, { expiresAt: number; payload: any }>();
  const staleTableReadCache = new Map<string, any>();
  let healthCache: { expiresAt: number; payload: any } | null = null;
  let inFlightHealthCheck: Promise<any> | null = null;

  const isSlotExhaustedError = (err: any): boolean => {
    const code = String(err?.code || '');
    const msg = String(err?.message || '').toLowerCase();
    return code === '53300' || msg.includes('remaining connection slots') || msg.includes('too many clients');
  };

  const invalidateTableReadCache = (tableName?: string) => {
    if (!tableName) {
      tableReadCache.clear();
      staleTableReadCache.clear();
      return;
    }
    const prefix = `${String(tableName).toLowerCase()}::`;
    for (const key of tableReadCache.keys()) {
      if (key.startsWith(prefix)) {
        tableReadCache.delete(key);
      }
    }
    for (const key of staleTableReadCache.keys()) {
      if (key.startsWith(prefix)) {
        staleTableReadCache.delete(key);
      }
    }
  };

  app.use(express.json({ limit: '50mb' }));
  app.use(express.urlencoded({ extended: true, limit: '50mb' }));

  // Normaliza prefixo caso a função Netlify receba /.netlify/functions/api/* diretamente
  app.use((req, _res, next) => {
    if (req.url.startsWith('/.netlify/functions/api')) {
      const stripped = req.url.replace(/^\/\.netlify\/functions\/api/, '') || '/';
      req.url = stripped.startsWith('/api/') || stripped === '/api' ? stripped : `/api${stripped.startsWith('/') ? stripped : `/${stripped}`}`;
    }
    next();
  });

  // CORS seguro para acesso via VITE_API_BASE_URL (ex: site no Netlify apontando para backend externo)
  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    if (origin && isAllowedCorsOrigin(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept, Authorization, x-system-id, X-Requested-With');
    }
    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }
    next();
  });

  // ==========================================
  // 1. HEALTH CHECK, DATABASE INIT & MOBILE SYNC STATUS
  // ==========================================
  app.get('/api/health', async (_req, res) => {
    try {
      const now = Date.now();
      if (healthCache && healthCache.expiresAt > now) {
        return res.json(healthCache.payload);
      }
      if (!inFlightHealthCheck) {
        inFlightHealthCheck = checkDatabaseHealth().finally(() => {
          inFlightHealthCheck = null;
        });
      }
      const dbHealth = await inFlightHealthCheck;
      const smtp = getSmtpConfig();
      const payload = {
        status: dbHealth.connected ? 'ok' : 'degraded',
        runtime: options.isServerless ? 'netlify-serverless' : 'node-express',
        realtimeSse: !options.isServerless,
        serverTime: new Date().toISOString(),
        database: {
          provider: 'Aiven PostgreSQL',
          host: dbHealth.host,
          database: dbHealth.database,
          schema: 'public',
          connected: dbHealth.connected,
          initialized: dbHealth.initialized,
          tablesCount: dbHealth.tablesCount,
          latencyMs: dbHealth.latencyMs,
          error: dbHealth.error || null
        },
        smtp: {
          configured: smtp.configured,
          port: smtp.port,
          secure: smtp.secure
        }
      };
      healthCache = {
        expiresAt: Date.now() + (dbHealth.connected ? HEALTH_OK_CACHE_TTL_MS : HEALTH_ERR_CACHE_TTL_MS),
        payload
      };
      res.json(payload);
    } catch (err: any) {
      res.status(500).json({
        status: 'degraded',
        runtime: options.isServerless ? 'netlify-serverless' : 'node-express',
        realtimeSse: !options.isServerless,
        error: err?.message || 'Erro ao verificar saúde do servidor.'
      });
    }
  });

  app.post('/api/db/init', async (req, res) => {
    try {
      const force = Boolean(req.body?.force);
      const initialized = await initDatabase(force);
      const health = await checkDatabaseHealth();
      res.json({ success: initialized, ...health });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || 'Erro ao inicializar banco' });
    }
  });

  app.get('/api/mobile/sync/status', async (_req, res) => {
    try {
      const dbHealth = await checkDatabaseHealth();
      res.json({
        online: dbHealth.connected,
        provider: 'Aiven PostgreSQL',
        connectedClients: getSseClientCount(),
        tablesCount: dbHealth.tablesCount,
        latencyMs: dbHealth.latencyMs,
        serverTime: new Date().toISOString()
      });
    } catch (err: any) {
      res.status(500).json({ online: false, error: err?.message || 'Erro ao consultar status de sincronização' });
    }
  });

  // ==========================================
  // 2. REALTIME EVENTS (SSE PERSISTENTE OU FALLBACK SERVERLESS) & BROADCAST
  // ==========================================
  if (options.onRegisterSseRoute) {
    options.onRegisterSseRoute(app);
  } else if (options.isServerless) {
    app.get('/api/events', (_req, res) => {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.status(200).send(`retry: 30000\ndata: ${JSON.stringify({ type: 'connected', mode: 'serverless', time: Date.now() })}\n\n`);
    });
  }

  app.post('/api/events/broadcast', (req, res) => {
    const { table, eventType, payload } = req.body || {};
    broadcast({
      table: table || 'broadcast',
      eventType: eventType || 'UPDATE',
      new: payload || {}
    });
    res.json({ success: true, clients: getSseClientCount() });
  });

  // ==========================================
  // 3. AUTHENTICATION ENDPOINTS (PASSWORD HASHING & TENANT RESOLUTION)
  // ==========================================
  app.post('/api/auth/login', async (req, res) => {
    const { identifier, password } = req.body || {};
    if (!identifier || !password) {
      return res.status(400).json({ error: 'Identificação e senha são obrigatórias.' });
    }

    try {
      const result = await authenticateUser(String(identifier), String(password));
      if (!result.user) {
        return res.status(401).json({ error: result.error || 'Credenciais inválidas.' });
      }
      return res.json({ user: result.user });
    } catch (err: any) {
      console.error('[API/AUTH/LOGIN] Erro:', err?.message || err);
      return res.status(getDbErrorStatus(err)).json({ error: err?.message || 'Erro ao autenticar no servidor.' });
    }
  });

  app.post('/api/auth/lookup', async (req, res) => {
    const { identifier } = req.body || {};
    if (!identifier) {
      return res.status(400).json({ error: 'Informe e-mail, login ou CPF.' });
    }
    try {
      const user = await lookupUserForReset(String(identifier));
      if (!user) {
        return res.status(404).json({ error: 'Usuário não localizado.' });
      }
      return res.json({ user });
    } catch (err: any) {
      return res.status(getDbErrorStatus(err)).json({ error: err?.message || 'Erro ao localizar usuário.' });
    }
  });

  app.post('/api/auth/reset-password', async (req, res) => {
    const { userId, newPassword } = req.body || {};
    if (!userId || !newPassword || String(newPassword).length < 4) {
      return res.status(400).json({ error: 'ID do usuário e nova senha (mínimo 4 caracteres) são obrigatórios.' });
    }
    try {
      const ok = await resetUserPassword(String(userId), String(newPassword));
      if (!ok) {
        return res.status(404).json({ error: 'Usuário não encontrado.' });
      }
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(getDbErrorStatus(err)).json({ error: err?.message || 'Erro ao redefinir senha.' });
    }
  });

  app.post('/api/auth/resolve-system-id', async (req, res) => {
    try {
      const systemId = await resolveRootAdminSystemId(req.body || null);
      return res.json({ system_id: systemId || DEFAULT_SYSTEM_UUID });
    } catch {
      return res.json({ system_id: DEFAULT_SYSTEM_UUID });
    }
  });

  // ==========================================
  // 4. GENERIC DATABASE CRUD API (AIVEN POSTGRESQL PUBLIC SCHEMA)
  // ==========================================
  app.get('/api/media/:table/:id/:column', async (req, res) => {
    try {
      if (!pool) {
        return res.status(503).json({ error: 'Banco de dados PostgreSQL não configurado.' });
      }
      const normTable = String(req.params.table || '').toLowerCase();
      const id = String(req.params.id || '').trim();
      const col = String(req.params.column || '').trim();

      if (!ALLOWED_TABLES.has(normTable) || !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(col) || !id) {
        return res.status(400).json({ error: 'Parâmetros de mídia inválidos.' });
      }

      const result = await runQuery<{ media_val: any }>(
        `SELECT "${col}" AS media_val FROM public."${normTable}" WHERE "id"::text = $1 LIMIT 1`,
        [id]
      );
      const rawVal = result.rows[0]?.media_val;
      if (!rawVal || typeof rawVal !== 'string') {
        return res.status(404).json({ error: 'Mídia não encontrada.' });
      }

      const matches = rawVal.match(/^data:([^;]+);base64,(.+)$/);
      if (matches) {
        const mimeType = matches[1];
        const buf = Buffer.from(matches[2], 'base64');
        res.setHeader('Content-Type', mimeType);
        res.setHeader('Cache-Control', 'public, max-age=3600');
        return res.status(200).send(buf);
      }

      if (/^https?:\/\//i.test(rawVal)) {
        return res.redirect(rawVal);
      }

      return res.status(404).json({ error: 'Formato de mídia não suportado.' });
    } catch (err: any) {
      console.error('[API/MEDIA] Erro ao carregar mídia:', err?.message || err);
      return res.status(getDbErrorStatus(err)).json({ error: err?.message || 'Erro ao carregar mídia' });
    }
  });

  app.get('/api/db/:table', async (req, res) => {
    const rawTable = String(req.params?.table || '').toLowerCase();
    try {
      if (!ALLOWED_TABLES.has(rawTable)) {
        return res.status(400).json({ error: `Tabela não permitida: ${rawTable}` });
      }

      const systemId = getSystemIdFromRequest(req);
      const bypassSystemId = req.query.bypass_system_id === 'true' || req.query.bypassSystemId === 'true';
      const strictSystemId = req.query.strict_system_id === 'true';
      const forceCompactMedia = req.query.compact_media === 'true';

      const readKey = `${rawTable}::${systemId || 'none'}::${bypassSystemId}::${strictSystemId}::${forceCompactMedia}::${JSON.stringify(req.query || {})}`;
      const cached = tableReadCache.get(readKey);
      if (cached && cached.expiresAt > Date.now()) {
        return res.status(200).json(cached.payload);
      }

      let pending = inFlightTableReads.get(readKey);
      if (!pending) {
        pending = (async () => {
          const rows = await fetchAllRows(rawTable, req.query as Record<string, any>, {
            systemId,
            bypassSystemId,
            strictSystemId
          });

          if (forceCompactMedia) {
            const { rows: compacted } = compactLargeDataUrlsForServerless(rawTable, rows);
            return compacted;
          }

          if (options.isServerless) {
            const serialized = JSON.stringify(rows);
            const byteLen = Buffer.byteLength(serialized, 'utf8');
            if (byteLen > SERVERLESS_MEDIA_COMPACT_BYTES) {
              const { rows: compacted, compacted: didCompact } = compactLargeDataUrlsForServerless(rawTable, rows);
              if (didCompact) {
                const compactedBytes = Buffer.byteLength(JSON.stringify(compacted), 'utf8');
                console.log(
                  `[API/SERVERLESS] Compactação automática de mídia em ${rawTable}: ${(byteLen / 1024 / 1024).toFixed(2)}MB -> ${(compactedBytes / 1024).toFixed(1)}KB`
                );
                return compacted;
              }
            }
          }

          return rows;
        })().finally(() => {
          inFlightTableReads.delete(readKey);
        });
        inFlightTableReads.set(readKey, pending);
      }

      const payload = await pending;
      tableReadCache.set(readKey, { expiresAt: Date.now() + READ_CACHE_TTL_MS, payload });
      staleTableReadCache.set(readKey, payload);
      return res.status(200).json(payload);
    } catch (err: any) {
      const systemId = getSystemIdFromRequest(req);
      const bypassSystemId = req.query.bypass_system_id === 'true' || req.query.bypassSystemId === 'true';
      const strictSystemId = req.query.strict_system_id === 'true';
      const forceCompactMedia = req.query.compact_media === 'true';
      const readKey = `${rawTable}::${systemId || 'none'}::${bypassSystemId}::${strictSystemId}::${forceCompactMedia}::${JSON.stringify(req.query || {})}`;

      if (isSlotExhaustedError(err) && staleTableReadCache.has(readKey)) {
        console.warn(`[API] Pool ocupado ao buscar ${rawTable}; servindo último snapshot válido em memória.`);
        res.setHeader('X-Data-Stale', 'true');
        return res.status(200).json(staleTableReadCache.get(readKey));
      }
      console.error(`[API] Error fetching table ${rawTable}:`, err?.message || err);
      return res.status(getDbErrorStatus(err)).json({ error: err?.message || 'Database query failure' });
    }
  });

  app.post('/api/db/:table', async (req, res) => {
    const { table } = req.params;
    const systemId = getSystemIdFromRequest(req);
    const payload = req.body;

    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return res.status(400).json({ error: 'Payload JSON inválido. É esperado um objeto.' });
    }

    try {
      const saved = await upsertRow(table, payload, systemId);
      invalidateTableReadCache(table);
      broadcast({
        table,
        eventType: payload?.id ? 'UPDATE' : 'INSERT',
        new: saved,
        system_id: saved?.system_id || systemId || undefined
      });
      res.json(saved);
    } catch (err: any) {
      console.error(`[API] Error inserting/upserting in ${table}:`, err?.message || err);
      res.status(getDbErrorStatus(err)).json({ error: err?.message || 'Insert error' });
    }
  });

  app.put('/api/db/:table/:id', async (req, res) => {
    const { table, id } = req.params;
    const systemId = getSystemIdFromRequest(req);
    const bypassSystemId = req.query.bypass_system_id === 'true';
    const payload = req.body;

    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return res.status(400).json({ error: 'Payload JSON inválido. É esperado um objeto.' });
    }

    try {
      const updated = await updateRowById(table, id, payload, systemId, bypassSystemId);
      invalidateTableReadCache(table);
      broadcast({
        table,
        eventType: 'UPDATE',
        new: updated,
        system_id: updated?.system_id || systemId || undefined
      });
      res.json(updated);
    } catch (err: any) {
      console.error(`[API] Error updating in ${table}:`, err?.message || err);
      res.status(getDbErrorStatus(err)).json({ error: err?.message || 'Update error' });
    }
  });

  app.delete('/api/db/:table/:id', async (req, res) => {
    const { table, id } = req.params;
    const systemId = getSystemIdFromRequest(req);
    const bypassSystemId = req.query.bypass_system_id === 'true';

    try {
      const success = await deleteRowById(table, id, systemId, bypassSystemId);
      invalidateTableReadCache(table);
      broadcast({
        table,
        eventType: 'DELETE',
        old: { id },
        system_id: systemId || undefined
      });
      res.json({ success, id });
    } catch (err: any) {
      console.error(`[API] Error deleting from ${table}:`, err?.message || err);
      res.status(getDbErrorStatus(err)).json({ error: err?.message || 'Delete error' });
    }
  });

  app.delete('/api/db/:table', async (req, res) => {
    const { table } = req.params;
    const systemId = getSystemIdFromRequest(req);
    const { field, value, case_insensitive } = req.query;

    try {
      if (field && value !== undefined) {
        const success = await deleteByField(
          table,
          String(field),
          String(value),
          case_insensitive === 'true',
          systemId
        );
        invalidateTableReadCache(table);
        broadcast({ table, eventType: 'DELETE', old: { [String(field)]: value } });
        return res.json({ success });
      }

      const success = await clearTableData(table, systemId);
      invalidateTableReadCache(table);
      broadcast({
        table,
        eventType: 'DELETE',
        old: { all: true },
        system_id: systemId || undefined
      });
      res.json({ success });
    } catch (err: any) {
      console.error(`[API] Error clearing/deleting table ${table}:`, err?.message || err);
      res.status(getDbErrorStatus(err)).json({ error: err?.message || 'Clear error' });
    }
  });

  // ==========================================
  // 4B. RESTAURAÇÃO DE BACKUP COMPLETO (.JSON)
  // ==========================================
  app.post('/api/backup/restore', async (req, res) => {
    const body = req.body;
    if (!body || typeof body !== 'object') {
      return res.status(400).json({ error: 'Arquivo/payload de backup inválido.' });
    }

    const rawBackup = body.backup && typeof body.backup === 'object' ? body.backup : body;
    const targetSystemId =
      (typeof body.targetSystemId === 'string' && body.targetSystemId.trim()) ||
      getSystemIdFromRequest(req) ||
      DEFAULT_SYSTEM_UUID;

    const detectedTables = extractBackupTablesMap(rawBackup);
    if (Object.keys(detectedTables).length === 0) {
      return res.status(400).json({
        success: false,
        error: 'Nenhuma tabela ou registro válido encontrado no backup para restauração.'
      });
    }

    try {
      const result = await restoreBackupData(rawBackup, targetSystemId);
      invalidateTableReadCache();
      broadcast({
        table: 'backup_restore',
        eventType: 'UPDATE',
        new: {
          action: 'restore',
          recordsRestored: result.recordsRestored,
          tablesRestored: result.tablesRestored
        },
        system_id: result.targetSystemId
      });
      return res.json(result);
    } catch (err: any) {
      console.error('[API/BACKUP/RESTORE] Erro ao restaurar backup:', err?.message || err);
      return res.status(getDbErrorStatus(err)).json({
        success: false,
        error: err?.message || 'Erro interno ao restaurar backup no PostgreSQL.'
      });
    }
  });

  app.get('/api/backup/export', async (req, res) => {
    const rawSystemId = getSystemIdFromRequest(req);
    const systemId = rawSystemId && !isDefaultSystemId(rawSystemId) ? rawSystemId : DEFAULT_SYSTEM_UUID;
    const isDownload = req.query.download === '1' || req.query.download === 'true';

    try {
      const exported = await exportBackupData(systemId);
      if (isDownload) {
        const safeDate = exported.exportedAt.slice(0, 10);
        const fileName = `vialivre_backup_${safeDate}.json`;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
        return res.send(JSON.stringify(exported.data, null, 2));
      }

      return res.json({
        success: true,
        metadata: {
          exportedAt: exported.exportedAt,
          systemId: exported.systemId,
          tablesCount: exported.tablesCount,
          recordsCount: exported.recordsCount
        },
        data: exported.data
      });
    } catch (err: any) {
      console.error('[API/BACKUP/EXPORT] Erro ao exportar backup:', err?.message || err);
      return res.status(getDbErrorStatus(err)).json({
        success: false,
        error: err?.message || 'Erro ao gerar backup completo no banco de dados.'
      });
    }
  });

  // ==========================================
  // 5. AI UTILITIES
  // ==========================================
  app.post('/api/ai/maintenance-estimate', async (req, res) => {
    const { techReport } = req.body;
    const apiKey = getValidGeminiApiKey();

    if (!techReport?.trim()) {
      return res.json({ cost: 150, partDetails: 'Estimativa padrão / Revisão geral' });
    }

    if (apiKey) {
      try {
        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
        });
        const response = await ai.models.generateContent({
          model: 'gemini-3.8-flash',
          contents: `Você é um engenheiro mecânico de frotas de ônibus e transporte rodoviário.
Analise o relatório técnico abaixo e estime o custo aproximado total (em Reais R$) e liste resumidamente as principais peças e serviços deduzidos.

Relatório Técnico: "${techReport}"

Responda em formato JSON estrito:
{
  "cost": <número em reais>,
  "partDetails": "<resumo das peças e serviços identificados>"
}`,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                cost: { type: Type.NUMBER, description: 'Custo total estimado em Reais' },
                partDetails: { type: Type.STRING, description: 'Lista sucinta de peças ou serviços identificados' }
              },
              required: ['cost', 'partDetails']
            }
          }
        });

        const parsed = JSON.parse(response.text || '{}');
        if (typeof parsed.cost === 'number') {
          return res.json({
            cost: parsed.cost,
            partDetails: parsed.partDetails || 'Manutenção geral realizada'
          });
        }
      } catch {}
    }

    const rep = (techReport || '').toLowerCase();
    let calculatedCost = 250;
    const parts: string[] = [];

    if (rep.includes('motor') || rep.includes('cabeçote') || rep.includes('pistão')) {
      calculatedCost += 1800;
      parts.push('Revisão de componentes do motor');
    }
    if (rep.includes('freio') || rep.includes('pastilha') || rep.includes('disco') || rep.includes('lona')) {
      calculatedCost += 420;
      parts.push('Troca de pastilhas/lonas e retífica de tambor/disco');
    }
    if (rep.includes('óleo') || rep.includes('oleo') || rep.includes('filtro')) {
      calculatedCost += 350;
      parts.push('Troca de óleo de motor 15W40 e kit de filtros');
    }
    if (rep.includes('pneu') || rep.includes('alinhamento') || rep.includes('balanceamento')) {
      calculatedCost += 600;
      parts.push('Geometria completa, alinhamento e rodízio');
    }
    if (rep.includes('embreagem') || rep.includes('câmbio') || rep.includes('cambio')) {
      calculatedCost += 1200;
      parts.push('Inspeção de embreagem e fluido hidráulico');
    }
    if (rep.includes('suspens') || rep.includes('amortecedor') || rep.includes('mola')) {
      calculatedCost += 750;
      parts.push('Troca de amortecedores e buchas da suspensão');
    }
    if (parts.length === 0) {
      parts.push('Revisão preventiva geral e mão de obra');
    }

    return res.json({
      cost: calculatedCost,
      partDetails: parts.join(', ')
    });
  });

  app.post('/api/ai/route-plan', async (req, res) => {
    const { origin, destination } = req.body;
    const apiKey = getValidGeminiApiKey();

    const fallbackDistance = 65;
    const fallbackDuration = 75;

    if (!origin || !destination) {
      return res.json({
        origin: origin || 'Origem',
        destination: destination || 'Destino',
        distance_km: fallbackDistance,
        duration_minutes: fallbackDuration
      });
    }

    if (apiKey) {
      try {
        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
        });
        const response = await ai.models.generateContent({
          model: 'gemini-3.8-flash',
          contents: `Você é um planejador de rotas de transporte intermunicipal e urbano no Brasil.
Calcule a distância rodoviária aproximada em quilômetros (distance_km) e a duração estimada em minutos (duration_minutes) para uma viagem de ônibus entre as cidades:
Origem: "${origin}"
Destino: "${destination}"

Responda em formato JSON estrito:
{
  "distance_km": <número>,
  "duration_minutes": <número>
}`,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                distance_km: { type: Type.NUMBER, description: 'Distância rodoviária em KM' },
                duration_minutes: { type: Type.NUMBER, description: 'Duração aproximada em minutos' }
              },
              required: ['distance_km', 'duration_minutes']
            }
          }
        });

        const parsed = JSON.parse(response.text || '{}');
        if (typeof parsed.distance_km === 'number' && typeof parsed.duration_minutes === 'number') {
          return res.json({
            origin,
            destination,
            distance_km: Math.round(parsed.distance_km),
            duration_minutes: Math.round(parsed.duration_minutes)
          });
        }
      } catch {}
    }

    const baseKm = Math.max(35, Math.min(350, Math.round((origin.length * 7 + destination.length * 8) * 0.8)));
    const baseMinutes = Math.round(baseKm * 1.25 + 15);

    return res.json({
      origin,
      destination,
      distance_km: baseKm,
      duration_minutes: baseMinutes
    });
  });

  // ==========================================
  // 6. FILE UPLOAD & STORAGE IN AIVEN POSTGRESQL
  // ==========================================
  app.post('/api/upload', async (req, res) => {
    const { dataUrl, fileName, bucket } = req.body || {};
    const systemId = getSystemIdFromRequest(req) || DEFAULT_SYSTEM_UUID;

    if (!dataUrl) {
      return res.status(400).json({ error: 'dataUrl is required' });
    }

    const fileId = generateUUID();
    const cleanName = fileName || `file_${Date.now()}`;

    if (pool) {
      try {
        await upsertRow('uploads', {
          id: fileId,
          system_id: systemId,
          bucket: bucket || 'default',
          file_name: cleanName,
          content_type: String(dataUrl).split(';')[0]?.replace('data:', '') || 'application/octet-stream',
          data_url: dataUrl
        }, systemId);
        return res.json({
          id: fileId,
          publicUrl: dataUrl,
          fileUrl: `/api/files/${fileId}`,
          fileName: cleanName
        });
      } catch (err: any) {
        console.warn('[UPLOAD] Fallback para URL direta:', err?.message);
      }
    }

    res.json({
      id: fileId,
      publicUrl: dataUrl,
      fileName: cleanName
    });
  });

  app.get('/api/files/:id', async (req, res) => {
    const { id } = req.params;
    if (!pool) return res.status(404).json({ error: 'Database unavailable' });
    try {
      const result = await runQuery(`SELECT data_url, content_type, file_name FROM public.uploads WHERE id = $1 LIMIT 1`, [id]);
      const row = result.rows[0];
      if (!row || !row.data_url) return res.status(404).json({ error: 'File not found' });

      const matches = String(row.data_url).match(/^data:([^;]+);base64,(.+)$/);
      if (matches) {
        const mimeType = matches[1];
        const buf = Buffer.from(matches[2], 'base64');
        res.setHeader('Content-Type', mimeType);
        return res.send(buf);
      }
      res.redirect(row.data_url);
    } catch {
      res.status(500).json({ error: 'Error loading file' });
    }
  });

  // ==========================================
  // 7. EMAIL DISPATCH API (NODEMAILER / SMTP + FALLBACK)
  // ==========================================
  app.post('/api/email/send', async (req, res) => {
    const {
      to,
      subject,
      text,
      code,
      purpose,
      fileName,
      attachmentDataUrl,
      attachmentText,
      backupData
    } = req.body || {};
    if (!to || !subject) {
      return res.status(400).json({ error: 'to and subject are required' });
    }

    const smtp = getSmtpConfig();

    const attachments: any[] = [];
    if (typeof attachmentText === 'string' && attachmentText.length > 0) {
      attachments.push({
        filename: fileName || 'backup_vialivre.json',
        content: Buffer.from(attachmentText, 'utf8'),
        contentType: 'application/json; charset=utf-8'
      });
    } else if (backupData && typeof backupData === 'object') {
      attachments.push({
        filename: fileName || 'backup_vialivre.json',
        content: Buffer.from(JSON.stringify(backupData, null, 2), 'utf8'),
        contentType: 'application/json; charset=utf-8'
      });
    } else if (attachmentDataUrl && typeof attachmentDataUrl === 'string' && attachmentDataUrl.startsWith('data:')) {
      try {
        const base64Part = attachmentDataUrl.split(',')[1];
        if (base64Part) {
          attachments.push({
            filename: fileName || 'backup_vialivre.json',
            content: Buffer.from(base64Part, 'base64')
          });
        }
      } catch {}
    }

    if (smtp.configured) {
      try {
        const transporter = nodemailer.createTransport({
          host: smtp.host,
          port: smtp.port,
          secure: smtp.secure,
          connectionTimeout: 10000,
          greetingTimeout: 10000,
          socketTimeout: 20000,
          auth: {
            user: smtp.user,
            pass: smtp.pass
          }
        });

        await transporter.sendMail({
          from: smtp.from,
          to,
          subject,
          text: text || '',
          attachments
        });

        console.log(`[EMAIL_SMTP_SENT] Para: ${to} | Assunto: ${subject} | Propósito: ${purpose || 'ALERT'}`);
        return res.json({
          success: true,
          delivered: true,
          provider: 'nodemailer-smtp',
          to,
          subject,
          status: 'sent',
          timestamp: new Date().toISOString()
        });
      } catch (smtpErr: any) {
        const errMessage = smtpErr?.message || 'Falha na conexão com servidor SMTP';
        console.error('[EMAIL_SMTP_ERROR] Falha ao enviar via SMTP:', errMessage);
        return res.status(502).json({
          success: false,
          delivered: false,
          provider: 'smtp-error',
          to,
          subject,
          status: 'failed',
          error: errMessage,
          timestamp: new Date().toISOString()
        });
      }
    }

    console.log(`[EMAIL_DISPATCH_SIMULATED] Para: ${to} | Assunto: ${subject} | Código: ${code || 'N/A'} | Propósito: ${purpose || 'GENERAL'}`);
    return res.json({
      success: true,
      delivered: false,
      provider: 'simulated',
      to,
      subject,
      status: 'simulated',
      reason: 'Servidor SMTP não configurado (defina SMTP_HOST, SMTP_USER e SMTP_PASS nas variáveis de ambiente).',
      timestamp: new Date().toISOString()
    });
  });

  app.post('/api/backup/email', async (req, res) => {
    const { to, fileName, subject, backupData, systemId: bodySystemId } = req.body || {};
    const targetEmail = typeof to === 'string' ? to.trim() : '';
    if (!targetEmail || !targetEmail.includes('@')) {
      return res.status(400).json({
        success: false,
        delivered: false,
        error: 'Informe um e-mail de destino válido para envio do backup.'
      });
    }

    const rawSystemId = bodySystemId || getSystemIdFromRequest(req);
    const systemId = rawSystemId && !isDefaultSystemId(String(rawSystemId)) ? String(rawSystemId) : DEFAULT_SYSTEM_UUID;

    try {
      let tablesPayload: Record<string, any> | null = null;
      let tablesCount = 0;
      let recordsCount = 0;

      if (backupData && typeof backupData === 'object') {
        tablesPayload = backupData as Record<string, any>;
        tablesCount = Object.keys(tablesPayload).length;
        recordsCount = Object.values(tablesPayload).reduce<number>(
          (acc, arr) => acc + (Array.isArray(arr) ? arr.length : 0),
          0
        );
      } else {
        const exported = await exportBackupData(systemId);
        tablesPayload = exported.data;
        tablesCount = exported.tablesCount;
        recordsCount = exported.recordsCount;
      }

      const jsonStr = JSON.stringify(tablesPayload, null, 2);
      const byteSize = Buffer.byteLength(jsonStr, 'utf8');
      const approxSize =
        byteSize >= 1024 * 1024
          ? `${(byteSize / (1024 * 1024)).toFixed(2)} MB`
          : `${(byteSize / 1024).toFixed(2)} KB`;

      const nowStr = new Date().toISOString();
      const resolvedFileName =
        (typeof fileName === 'string' && fileName.trim()) ||
        `vialivre_backup_${nowStr.slice(0, 10)}.json`;
      const resolvedSubject =
        (typeof subject === 'string' && subject.trim()) ||
        `[ViaLivre Gestão] Cópia de Backup do Sistema — ${new Date().toLocaleDateString('pt-BR')}`;

      const emailText = [
        'Prezado(a) Administrador(a),',
        '',
        'Segue em anexo a cópia de segurança completa do banco de dados do sistema ViaLivre Gestão.',
        '',
        `Arquivo: ${resolvedFileName}`,
        `Tamanho: ${approxSize}`,
        `Tabelas incluídas: ${tablesCount}`,
        `Registros exportados: ${recordsCount}`,
        `Gerado em: ${new Date().toLocaleString('pt-BR')}`,
        '',
        'Guarde este arquivo em local seguro. Para restaurar, acesse Sistema > Restaurar Dados e selecione este arquivo .JSON.',
        '',
        'Atenciosamente,',
        'ViaLivre Gestão Corporativa'
      ].join('\n');

      const smtp = getSmtpConfig();
      if (!smtp.configured) {
        console.log(`[BACKUP_EMAIL_SIMULATED] Destino: ${targetEmail} | Arquivo: ${resolvedFileName} (${approxSize})`);
        return res.json({
          success: true,
          delivered: false,
          provider: 'simulated',
          to: targetEmail,
          fileName: resolvedFileName,
          approxSize,
          tablesCount,
          recordsCount,
          status: 'simulated',
          reason: 'Servidor SMTP não configurado no servidor (variáveis SMTP_HOST, SMTP_USER e SMTP_PASS).',
          timestamp: nowStr
        });
      }

      try {
        const transporter = nodemailer.createTransport({
          host: smtp.host,
          port: smtp.port,
          secure: smtp.secure,
          connectionTimeout: 10000,
          greetingTimeout: 10000,
          socketTimeout: 25000,
          auth: {
            user: smtp.user,
            pass: smtp.pass
          }
        });

        await transporter.sendMail({
          from: smtp.from,
          to: targetEmail,
          subject: resolvedSubject,
          text: emailText,
          attachments: [
            {
              filename: resolvedFileName,
              content: Buffer.from(jsonStr, 'utf8'),
              contentType: 'application/json; charset=utf-8'
            }
          ]
        });

        console.log(`[BACKUP_EMAIL_SENT] Para: ${targetEmail} | Arquivo: ${resolvedFileName} (${approxSize})`);
        return res.json({
          success: true,
          delivered: true,
          provider: 'nodemailer-smtp',
          to: targetEmail,
          fileName: resolvedFileName,
          approxSize,
          tablesCount,
          recordsCount,
          status: 'sent',
          timestamp: nowStr
        });
      } catch (smtpErr: any) {
        const errMessage = smtpErr?.message || 'Erro ao enviar e-mail de backup pelo servidor SMTP';
        console.error('[BACKUP_EMAIL_ERROR]', errMessage);
        return res.status(502).json({
          success: false,
          delivered: false,
          provider: 'smtp-error',
          to: targetEmail,
          fileName: resolvedFileName,
          approxSize,
          tablesCount,
          recordsCount,
          status: 'failed',
          error: errMessage,
          timestamp: nowStr
        });
      }
    } catch (err: any) {
      return res.status(getDbErrorStatus(err)).json({
        success: false,
        delivered: false,
        error: err?.message || 'Erro ao preparar backup para envio por e-mail.'
      });
    }
  });

  // Garante resposta JSON 404 para qualquer sub-rota desconhecida em /api/* (nunca HTML)
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Endpoint de API não encontrado.' });
  });

  // Middleware de tratamento seguro para erros de payload JSON (ex: body malformado)
  app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err && (req.path.startsWith('/api') || options.isServerless)) {
      const status = typeof err.status === 'number' ? err.status : 400;
      return res.status(status).json({ error: err.message || 'Requisição inválida.' });
    }
    next(err);
  });

  return app;
}
