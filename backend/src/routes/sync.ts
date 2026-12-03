import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { buildUserSnapshot } from '../lib/snapshot';
import { requireAuth } from '../middleware/auth';
import { createRateLimiter } from '../middleware/rateLimit';

const router = Router();
router.use(requireAuth);

const syncUserLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 60,
  keyGenerator: (req) => req.authUser?.userId || req.ip || 'anon',
  message: 'Demasiadas sincronizaciones seguidas. Intenta en unos segundos.',
});

const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
const timeRegex = /^\d{2}:\d{2}$/;

const AttachmentMetaSchema = z.object({
  fileName: z.string().max(255),
  fileType: z.string().max(120),
  fileSizeBytes: z.number().int().min(0).max(20_000_000),
  extractedExcerpt: z.string().max(1000).optional(),
});

export const SyncSnapshotSchema = z.object({
  user: z.object({
    name: z.string().min(1).max(100),
    career: z.string().max(150),
    semester: z.string().max(40),
    xp: z.number().int().min(0).max(10_000_000),
    level: z.number().int().min(1).max(10_000),
    currentStreak: z.number().int().min(0).max(10_000),
    bestStreak: z.number().int().min(0).max(10_000),
    lastStreakDate: z.string().regex(dateRegex).nullable(),
    onboardingCompleted: z.boolean(),
  }),
  config: z
    .object({
      sleepGoalHours: z.number().min(4).max(12),
      curfewAlertTime: z.string().regex(timeRegex),
      bedtimeLimitTime: z.string().regex(timeRegex),
      shieldRigidity: z.enum(['soft', 'balanced', 'strict']),
      emergencyMinutes: z.number().int().min(15).max(120),
      emergencyWeeklyQuota: z.number().int().min(0).max(14),
      emergencyUsedThisWeek: z.number().int().min(0).max(14),
      emergencyWeekStart: z.string().regex(dateRegex),
      dailyCapacityMinutes: z.number().int().min(30).max(720),
      leisureDays: z.array(z.number().int().min(1).max(7)).max(7),
      leisureStart: z.string().regex(timeRegex),
      leisureEnd: z.string().regex(timeRegex),
      leisureTags: z.array(z.string().max(40)).max(20),
    })
    .nullable(),
  subjects: z
    .array(
      z.object({
        id: z.string().min(1).max(100),
        name: z.string().min(1).max(120),
        colorHex: z.string().regex(/^#[0-9a-fA-F]{6}$/),
      })
    )
    .max(50),
  classBlocks: z
    .array(
      z.object({
        id: z.string().min(1).max(100),
        subjectId: z.string().min(1).max(100),
        dayOfWeek: z.number().int().min(1).max(5),
        startTime: z.string().regex(timeRegex),
        endTime: z.string().regex(timeRegex),
        label: z.string().max(120),
      })
    )
    .max(150),
  deliveries: z
    .array(
      z.object({
        id: z.string().min(1).max(100),
        subjectId: z.string().min(1).max(100),
        title: z.string().min(1).max(200),
        inferredType: z.string().max(30),
        dueDate: z.string().regex(dateRegex),
        instructionsText: z.string().max(5000),
        attachmentMeta: AttachmentMetaSchema.nullable().optional(),
        createdVia: z.string().max(20),
        status: z.string().max(30),
        completionBonusAwarded: z.boolean().optional(),
        createdAt: z.string().max(64),
      })
    )
    .max(100),
  microTasks: z
    .array(
      z.object({
        id: z.string().min(1).max(100),
        deliveryId: z.string().min(1).max(100),
        title: z.string().min(1).max(250),
        scheduledDate: z.string().regex(dateRegex),
        scheduledSlot: z.union([z.literal(''), z.string().regex(timeRegex)]).default(''),
        estimatedMinutes: z.number().int().min(0).max(480),
        usePomodoro: z.boolean().optional(),
        blocksCount: z.number().int().min(0).max(20),
        status: z.string().max(30),
        completedVia: z.string().max(20).nullable(),
        completedAt: z.string().max(64).nullable(),
        rationale: z.string().max(400).nullable().optional(),
      })
    )
    .max(500),
  focusSessions: z
    .array(
      z.object({
        id: z.string().min(1).max(100),
        microTaskId: z.string().max(100).nullable(),
        plannedMinutes: z.number().int().min(1).max(240),
        actualMinutes: z.number().int().min(0).max(240),
        completed: z.boolean(),
        exitInterruptionsCount: z.number().int().min(0).max(500),
        ambientSound: z.string().max(30),
        startedAt: z.string().max(64),
        endedAt: z.string().max(64),
      })
    )
    .max(1000),
  sleepLogs: z
    .array(
      z.object({
        id: z.string().min(1).max(100),
        date: z.string().regex(dateRegex),
        sleptHours: z.number().min(0).max(24),
        respectedCurfew: z.boolean(),
        usedEmergency: z.boolean(),
        emergencyMinutesUsed: z.number().int().min(0).max(240),
        xpAwarded: z.boolean().optional(),
      })
    )
    .max(366),
  badgeUnlocks: z
    .array(
      z.object({
        id: z.string().min(1).max(100),
        badgeCode: z.string().max(40),
        unlockedAt: z.string().max(64),
      })
    )
    .max(20),
});

router.get('/bootstrap', async (req, res) => {
  const snapshot = await buildUserSnapshot(req.authUser!.userId);
  if (!snapshot) {
    res.status(404).json({ error: 'Usuario no encontrado.' });
    return;
  }
  res.json({ snapshot });
});

router.put('/sync/snapshot', syncUserLimiter, async (req, res) => {
  const parsed = SyncSnapshotSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Formato de sincronización inválido.' });
    return;
  }

  const userId = req.authUser!.userId;
  const payload = parsed.data;

  await prisma.$transaction(async (tx) => {
    // Update mutable user profile & progress fields (never role/email/passwordHash)
    await tx.user.update({
      where: { id: userId },
      data: {
        name: payload.user.name,
        career: payload.user.career,
        semester: payload.user.semester,
        xp: payload.user.xp,
        level: payload.user.level,
        currentStreak: payload.user.currentStreak,
        bestStreak: payload.user.bestStreak,
        lastStreakDate: payload.user.lastStreakDate,
        onboardingCompleted: payload.user.onboardingCompleted,
      },
    });

    if (payload.config) {
      await tx.userWellnessConfig.upsert({
        where: { userId },
        update: {
          sleepGoalHours: payload.config.sleepGoalHours,
          curfewAlertTime: payload.config.curfewAlertTime,
          bedtimeLimitTime: payload.config.bedtimeLimitTime,
          shieldRigidity: payload.config.shieldRigidity,
          emergencyMinutes: payload.config.emergencyMinutes,
          emergencyWeeklyQuota: payload.config.emergencyWeeklyQuota,
          emergencyUsedThisWeek: payload.config.emergencyUsedThisWeek,
          emergencyWeekStart: payload.config.emergencyWeekStart,
          dailyCapacityMinutes: payload.config.dailyCapacityMinutes,
          leisureDaysJson: JSON.stringify(payload.config.leisureDays),
          leisureStart: payload.config.leisureStart,
          leisureEnd: payload.config.leisureEnd,
          leisureTagsJson: JSON.stringify(payload.config.leisureTags),
        },
        create: {
          userId,
          sleepGoalHours: payload.config.sleepGoalHours,
          curfewAlertTime: payload.config.curfewAlertTime,
          bedtimeLimitTime: payload.config.bedtimeLimitTime,
          shieldRigidity: payload.config.shieldRigidity,
          emergencyMinutes: payload.config.emergencyMinutes,
          emergencyWeeklyQuota: payload.config.emergencyWeeklyQuota,
          emergencyUsedThisWeek: payload.config.emergencyUsedThisWeek,
          emergencyWeekStart: payload.config.emergencyWeekStart,
          dailyCapacityMinutes: payload.config.dailyCapacityMinutes,
          leisureDaysJson: JSON.stringify(payload.config.leisureDays),
          leisureStart: payload.config.leisureStart,
          leisureEnd: payload.config.leisureEnd,
          leisureTagsJson: JSON.stringify(payload.config.leisureTags),
        },
      });
    }

    // Replace user-owned collections cleanly inside transaction
    await tx.microTask.deleteMany({ where: { userId } });
    await tx.delivery.deleteMany({ where: { userId } });
    await tx.classBlock.deleteMany({ where: { userId } });
    await tx.subject.deleteMany({ where: { userId } });
    await tx.focusSession.deleteMany({ where: { userId } });
    await tx.sleepLog.deleteMany({ where: { userId } });
    await tx.badgeUnlock.deleteMany({ where: { userId } });

    if (payload.subjects.length > 0) {
      await tx.subject.createMany({
        data: payload.subjects.map((s) => ({ ...s, userId })),
      });
    }

    const validSubjectIds = new Set(payload.subjects.map((s) => s.id));

    const validBlocks = payload.classBlocks.filter((b) => validSubjectIds.has(b.subjectId));
    if (validBlocks.length > 0) {
      await tx.classBlock.createMany({
        data: validBlocks.map((b) => ({ ...b, userId })),
      });
    }

    const validDeliveries = payload.deliveries.filter((d) => validSubjectIds.has(d.subjectId));
    if (validDeliveries.length > 0) {
      await tx.delivery.createMany({
        data: validDeliveries.map((d) => ({
          id: d.id,
          userId,
          subjectId: d.subjectId,
          title: d.title,
          inferredType: d.inferredType,
          dueDate: d.dueDate,
          instructionsText: d.instructionsText,
          attachmentMetaJson: d.attachmentMeta ? JSON.stringify(d.attachmentMeta) : null,
          createdVia: d.createdVia,
          status: d.status,
          completionBonusAwarded: Boolean(d.completionBonusAwarded),
          createdAt: d.createdAt,
        })),
      });
    }

    const validDeliveryIds = new Set(validDeliveries.map((d) => d.id));
    const validTasks = payload.microTasks.filter((t) => validDeliveryIds.has(t.deliveryId));
    if (validTasks.length > 0) {
      await tx.microTask.createMany({
        data: validTasks.map((t) => ({
          id: t.id,
          deliveryId: t.deliveryId,
          userId,
          title: t.title,
          scheduledDate: t.scheduledDate,
          scheduledSlot: t.scheduledSlot,
          estimatedMinutes: t.estimatedMinutes,
          usePomodoro: t.usePomodoro ?? t.estimatedMinutes > 0,
          blocksCount: t.blocksCount,
          status: t.status,
          completedVia: t.completedVia,
          completedAt: t.completedAt,
          rationale: t.rationale ?? null,
        })),
      });
    }

    if (payload.focusSessions.length > 0) {
      await tx.focusSession.createMany({
        data: payload.focusSessions.map((f) => ({ ...f, userId })),
      });
    }

    if (payload.sleepLogs.length > 0) {
      await tx.sleepLog.createMany({
        data: payload.sleepLogs.map((l) => ({
          ...l,
          xpAwarded: Boolean(l.xpAwarded),
          userId,
        })),
      });
    }

    if (payload.badgeUnlocks.length > 0) {
      await tx.badgeUnlock.createMany({
        data: payload.badgeUnlocks.map((b) => ({ ...b, userId })),
      });
    }

    await tx.telemetryEvent.create({
      data: {
        userId,
        eventType: 'sync_snapshot',
        metaJson: JSON.stringify({
          deliveries: validDeliveries.length,
          microTasks: validTasks.length,
          focusSessions: payload.focusSessions.length,
        }),
      },
    });
  });

  const snapshot = await buildUserSnapshot(userId);
  res.json({ ok: true, snapshot });
});

export default router;
