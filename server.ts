import express from 'express';
import http from 'http';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { createApiApp, DbBroadcastEvent, getSmtpConfig } from './server/app';
import { pool, initDatabase } from './server/db';

const PORT = Number(process.env.PORT || 3000);

// Server-Sent Events (SSE) manager for instant multi-device real-time synchronization
type SSEClient = express.Response;
const sseClients = new Set<SSEClient>();

function broadcastDbEvent(event: DbBroadcastEvent) {
  const data = `data: ${JSON.stringify(event)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(data);
    } catch {
      sseClients.delete(client);
    }
  }
}

const app = createApiApp({
  isServerless: false,
  onBroadcast: broadcastDbEvent,
  getSseClientCount: () => sseClients.size,
  onRegisterSseRoute: (expressApp) => {
    expressApp.get('/api/events', (req, res) => {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      res.write(`data: ${JSON.stringify({ type: 'connected', time: Date.now() })}\n\n`);
      sseClients.add(res);

      req.on('close', () => {
        sseClients.delete(res);
      });
    });
  }
});

async function startServer() {
  // Garante que rejeições/exceções assíncronas transitórias (DB/SMTP/Socket) não derrubem o servidor
  process.on('unhandledRejection', (reason: any) => {
    console.warn('[ViaLivre] Promessa rejeitada tratada globalmente:', reason?.message || reason);
  });
  process.on('uncaughtException', (err: any) => {
    console.error('[ViaLivre] Exceção não capturada tratada:', err?.message || err);
    if (err?.code === 'EADDRINUSE' || err?.code === 'EACCES') {
      process.exit(1);
    }
  });

  // Inicializa tabelas no Aiven PostgreSQL automaticamente sem bloquear o boot
  initDatabase().catch((err) => {
    console.warn('[Aiven PostgreSQL] Inicialização adiada:', err?.message || err);
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: { server: httpServer },
        ...(hmrDisabled ? { watch: null } : {})
      },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*all', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.on('error', (err: any) => {
    console.error('[ViaLivre] Erro no servidor HTTP:', err?.message || err);
    if (err?.code === 'EADDRINUSE') {
      process.exit(1);
    }
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    const smtp = getSmtpConfig();
    console.log(`[ViaLivre] Full-Stack Server running on port ${PORT}`);
    console.log(`[ViaLivre] Backend conectado ao Aiven PostgreSQL via pg (${pool ? 'DATABASE_URL configurada' : 'aguardando DATABASE_URL'})`);
    console.log(`[ViaLivre] Serviço SMTP: ${smtp.configured ? `configurado (porta ${smtp.port})` : 'modo simulado (aguardando SMTP_HOST/SMTP_USER/SMTP_PASS)'}`);
  });

  const gracefulShutdown = async (signal: string) => {
    console.log(`[ViaLivre] Recebido ${signal}. Encerrando conexões com PostgreSQL...`);
    for (const client of sseClients) {
      try {
        client.end();
      } catch {}
    }
    sseClients.clear();
    httpServer.close(async () => {
      if (pool) {
        try {
          await pool.end();
        } catch {}
      }
      process.exit(0);
    });
    setTimeout(async () => {
      if (pool) {
        try {
          await pool.end();
        } catch {}
      }
      process.exit(0);
    }, 3000);
  };

  process.once('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.once('SIGINT', () => gracefulShutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('[ViaLivre] Falha crítica ao iniciar servidor:', err);
  process.exit(1);
});
