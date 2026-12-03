import path from 'path';
import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { prisma } from '../lib/prisma';
import { requireAuth } from '../middleware/auth';
import { createRateLimiter } from '../middleware/rateLimit';
import { extractAttachmentText } from '../services/fileExtractor';
import { runGroqBreakdown, runGroqRebalance } from '../services/aiAgent';

const router = Router();
router.use(requireAuth);

const aiUserLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 12,
  keyGenerator: (req) => req.authUser?.userId || req.ip || 'anon',
  message: 'Has alcanzado el límite temporal de análisis IA. Espera unos minutos e intenta de nuevo.',
});

const ALLOWED_EXTENSIONS = new Set([
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.txt',
  '.md',
  '.csv',
]);

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/octet-stream', // some mobile pickers omit MIME on .md/.txt
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 }, // 5 MB max
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mimeOk =
      file.mimetype.startsWith('text/') ||
      file.mimetype.startsWith('image/') ||
      ALLOWED_MIME_TYPES.has(file.mimetype);
    if (!ALLOWED_EXTENSIONS.has(ext) || !mimeOk) {
      cb(new Error('Tipo de archivo no permitido. Usa PDF, PNG, JPG, WEBP o TXT/MD.'));
      return;
    }
    cb(null, true);
  },
});

function handleAttachmentUpload(req: Request, res: Response, next: NextFunction): void {
  upload.single('attachment')(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }
    if (err instanceof multer.MulterError) {
      res.status(400).json({
        error:
          err.code === 'LIMIT_FILE_SIZE'
            ? 'El archivo supera el límite máximo de 5 MB.'
            : 'Error al procesar el archivo adjunto.',
      });
      return;
    }
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Archivo adjunto inválido.',
    });
  });
}

router.post('/breakdown', aiUserLimiter, handleAttachmentUpload, async (req, res) => {
  try {
    const userId = req.authUser!.userId;
    const {
      subjectName = 'Materia',
      title = '',
      dueDate = new Date().toISOString().slice(0, 10),
      instructionsText = '',
      todayKey = new Date().toISOString().slice(0, 10),
      currentTimeHHmm: rawCurrentTime,
    } = req.body as Record<string, string>;

    const cleanTitle = String(title).trim().slice(0, 200);
    const cleanSubject = String(subjectName).trim().slice(0, 120) || 'Materia';
    const cleanInstructions = String(instructionsText).trim().slice(0, 5000);
    const cleanDueDate = /^\d{4}-\d{2}-\d{2}$/.test(String(dueDate).trim())
      ? String(dueDate).trim()
      : new Date().toISOString().slice(0, 10);
    const cleanTodayKey = /^\d{4}-\d{2}-\d{2}$/.test(String(todayKey).trim())
      ? String(todayKey).trim()
      : new Date().toISOString().slice(0, 10);

    const currentTimeHHmm =
      typeof rawCurrentTime === 'string' && /^\d{2}:\d{2}$/.test(rawCurrentTime.trim())
        ? rawCurrentTime.trim()
        : undefined;

    if (!cleanTitle) {
      res.status(400).json({ error: 'El título de la entrega es obligatorio.' });
      return;
    }

    const [config, classBlocks, microTasks] = await Promise.all([
      prisma.userWellnessConfig.findUnique({ where: { userId } }),
      prisma.classBlock.findMany({ where: { userId } }),
      prisma.microTask.findMany({ where: { userId, status: 'pending' } }),
    ]);

    const extractedFile = req.file ? await extractAttachmentText(req.file) : undefined;

    const dayNames = ['', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie'];
    const scheduleSummary = classBlocks
      .map((b) => `${dayNames[b.dayOfWeek] || b.dayOfWeek} ${b.startTime}-${b.endTime} (${b.label})`)
      .join(', ');

    const loadByDate = new Map<string, number>();
    for (const t of microTasks) {
      loadByDate.set(t.scheduledDate, (loadByDate.get(t.scheduledDate) ?? 0) + t.estimatedMinutes);
    }
    const existingLoadSummary = Array.from(loadByDate.entries())
      .map(([d, mins]) => `${d}: ${mins}m`)
      .join(', ');

    const proposal = await runGroqBreakdown({
      todayKey: cleanTodayKey,
      currentTimeHHmm,
      subjectName: cleanSubject,
      title: cleanTitle,
      dueDate: cleanDueDate,
      instructionsText: cleanInstructions,
      extractedFile,
      scheduleSummary,
      leisureStart: config?.leisureStart ?? '17:00',
      leisureEnd: config?.leisureEnd ?? '18:00',
      curfewAlertTime: config?.curfewAlertTime ?? '22:30',
      dailyCapacityMinutes: config?.dailyCapacityMinutes ?? 180,
      existingLoadSummary,
    });

    await prisma.telemetryEvent.create({
      data: {
        userId,
        eventType: 'ai_breakdown',
        metaJson: JSON.stringify({
          provider: proposal.provider,
          model: proposal.modelUsed,
          hasFile: Boolean(req.file),
          steps: proposal.microTasks.length,
        }),
      },
    });

    res.json({ proposal });
  } catch (err) {
    console.error('AI breakdown error:', err);
    res.status(502).json({
      error: 'El agente Groq no respondió a tiempo. Puedes usar el modo local sin conexión.',
    });
  }
});

router.post('/rebalance', aiUserLimiter, async (req, res) => {
  try {
    const userId = req.authUser!.userId;
    const rawToday = (req.body as { todayKey?: string })?.todayKey;
    const todayKey =
      typeof rawToday === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawToday.trim())
        ? rawToday.trim()
        : new Date().toISOString().slice(0, 10);

    const [config, deliveries, microTasks] = await Promise.all([
      prisma.userWellnessConfig.findUnique({ where: { userId } }),
      prisma.delivery.findMany({ where: { userId } }),
      prisma.microTask.findMany({ where: { userId, status: 'pending' } }),
    ]);

    const deliveryDueMap = new Map(deliveries.map((d) => [d.id, d.dueDate]));
    const pendingTasks = microTasks
      .filter((t) => t.scheduledDate >= todayKey && t.estimatedMinutes > 0)
      .map((t) => ({
        id: t.id,
        title: t.title,
        scheduledDate: t.scheduledDate,
        dueDate: deliveryDueMap.get(t.deliveryId) ?? todayKey,
        estimatedMinutes: t.estimatedMinutes,
      }));

    const result = await runGroqRebalance({
      todayKey,
      dailyCapacityMinutes: config?.dailyCapacityMinutes ?? 180,
      pendingTasks,
      leisureStart: config?.leisureStart ?? '17:00',
      leisureEnd: config?.leisureEnd ?? '18:00',
      curfewAlertTime: config?.curfewAlertTime ?? '22:30',
    });

    res.json(result);
  } catch (err) {
    console.error('AI rebalance error:', err);
    res.status(502).json({ error: 'No se pudo calcular rebalanceo con Groq.' });
  }
});

export default router;
