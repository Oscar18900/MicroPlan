import 'dotenv/config';
import cors from 'cors';
import express from 'express';
import { prisma } from './lib/prisma';
import authRoutes from './routes/auth';
import syncRoutes from './routes/sync';
import aiRoutes from './routes/ai';
import telemetryRoutes from './routes/telemetry';

const app = express();
const port = Number(process.env.PORT || 4000);

app.disable('x-powered-by');
app.set('trust proxy', 1);

const DEFAULT_ALLOWED_ORIGINS = [
  'https://micro-plan.vercel.app',
  'https://localhost',
  'http://localhost',
  'capacitor://localhost',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];

const extraOrigins = (process.env.CORS_ORIGINS || '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

const allowedOrigins = new Set([...DEFAULT_ALLOWED_ORIGINS, ...extraOrigins]);

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow requests without Origin header (health checks, server-to-server, native apps)
      if (!origin) {
        callback(null, true);
        return;
      }
      if (allowedOrigins.has(origin)) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  })
);

// Baseline HTTP security headers
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

app.use(express.json({ limit: '1mb' }));

app.get('/', (_req, res) => {
  res.json({
    ok: true,
    service: 'microplan-backend',
    health: '/api/health',
  });
});

app.get('/api/health', async (_req, res) => {
  let dbOk = false;
  try {
    await prisma.$queryRaw`SELECT 1`;
    dbOk = true;
  } catch {
    dbOk = false;
  }

  res.json({
    ok: true,
    dbOk,
    service: 'microplan-backend',
    groqConfigured: Boolean(process.env.GROQ_API_KEY),
    groqModel: process.env.GROQ_MODEL || 'openai/gpt-oss-120b',
    googleClientId: process.env.GOOGLE_CLIENT_ID?.trim() || null,
  });
});

app.use('/api/auth', authRoutes);
app.use('/api', syncRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/telemetry', telemetryRoutes);

app.use(
  (
    err: unknown,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction
  ) => {
    const status =
      typeof err === 'object' && err !== null && 'status' in err
        ? Number((err as { status?: number }).status)
        : 500;
    if (status === 400 || status === 413) {
      if (!res.headersSent) {
        res.status(status).json({
          error: status === 413 ? 'La carga excede el límite permitido.' : 'Solicitud JSON inválida.',
        });
      }
      return;
    }
    console.error('Unhandled backend error:', err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Error interno del servidor.' });
    }
  }
);

app.listen(port, '0.0.0.0', () => {
  console.log(`MicroPlan Backend running on http://0.0.0.0:${port}`);
});
