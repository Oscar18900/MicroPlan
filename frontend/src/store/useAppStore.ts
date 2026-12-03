import { create } from 'zustand';
import { db, enqueueOfflineMutation, getSetting, setSetting } from '../db/database';
import { loadBuapDemoDataset } from '../db/seed';
import {
  computeLevelFromXp,
  computeSafeEmergencyCap,
  evaluateBadgesProgress,
  evaluateDailyStreakProgress,
  XP_REWARDS,
} from '../services/gamification';
import {
  addDaysYYYYMMDD,
  DAY_NAMES_FULL,
  evaluateLeisureConflict,
  findClassOverlap,
  getClockOverride,
  getCurrentHHmm,
  getTodayKey,
  getWeekStartMonday,
  isWithinNocturnalCurfewWindow,
  resolveFocusMinutes,
  setClockOverride,
  timeToMinutes,
  type ClockOverride,
} from '../services/timeService';
import { findFreeSlotForDay } from '../services/localAiPlanner';
import { audioEngine } from '../services/audioEngine';
import { sendLocalNotification } from '../services/notifications';
import { hashOfflinePassword, verifyOfflinePassword } from '../services/offlineCrypto';
import {
  FIXED_ACTIVITY_COLOR,
  FIXED_ACTIVITY_SUBJECT_PREFIX,
  type ActiveFocusTimerState,
  type AiBreakdownResponse,
  type AmbientSoundType,
  type AppTab,
  type AttachmentMeta,
  type BadgeCode,
  type BadgeUnlock,
  type ClassBlock,
  type Delivery,
  type FocusSession,
  type LeisureConflictInfo,
  type MicroTask,
  type RebalanceMove,
  type SleepLog,
  type Subject,
  type ToastMessage,
  type User,
  type UserWellnessConfig,
} from '../types/domain';

import {
  apiBootstrap,
  apiGoogleLogin,
  apiHealth,
  ApiHttpError,
  apiLogin,
  apiRegister,
  apiSyncSnapshot,
  getAuthToken,
  setAuthToken,
  type ServerSnapshot,
} from '../services/apiClient';

export const DEV_ALLOW_LAB_FOR_ALL = false;

export function canAccessLab(user: User | null): boolean {
  return DEV_ALLOW_LAB_FOR_ALL || user?.role === 'admin';
}

export type PlanSubView =
  | 'list'
  | 'new_delivery'
  | 'analyzing_ai'
  | 'review_ai'
  | 'subjects'
  | 'rebalance';

export type ProfileSubView = 'main' | 'schedule' | 'badges';

export interface PendingAiDraft {
  subjectId: string;
  subjectName: string;
  title: string;
  dueDate: string;
  instructionsText: string;
  attachmentMeta?: AttachmentMeta;
  attachmentFile?: File;
  proposal: AiBreakdownResponse;
}

const CURFEW_DISMISSED_STORAGE_KEY = 'microplan_curfew_dismissed_date';
const NEW_DELIVERY_DRAFT_STORAGE_KEY = 'microplan_new_delivery_draft';

function readCurfewDismissedDate(): string | null {
  try {
    return sessionStorage.getItem(CURFEW_DISMISSED_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeCurfewDismissedDate(dateKey: string | null): void {
  try {
    if (dateKey) {
      sessionStorage.setItem(CURFEW_DISMISSED_STORAGE_KEY, dateKey);
    } else {
      sessionStorage.removeItem(CURFEW_DISMISSED_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota errors
  }
}

function clearNewDeliveryDraftStorage(): void {
  try {
    sessionStorage.removeItem(NEW_DELIVERY_DRAFT_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

interface AppState {
  hydrated: boolean;
  isOnline: boolean;
  backendConnected: boolean;
  googleClientId: string | null;
  pendingSyncCount: number;
  user: User | null;
  config: UserWellnessConfig | null;
  subjects: Subject[];
  classBlocks: ClassBlock[];
  deliveries: Delivery[];
  microTasks: MicroTask[];
  focusSessions: FocusSession[];
  sleepLogs: SleepLog[];
  badgeUnlocks: BadgeUnlock[];
  activeTimer: ActiveFocusTimerState | null;

  // UI navigation & modal states
  activeTab: AppTab;
  planSubView: PlanSubView;
  profileSubView: ProfileSubView;
  pendingAiDraft: PendingAiDraft | null;
  autoExpandDeliveryId: string | null;
  showShieldModal: boolean;
  lastAwaySeconds: number | null;
  pendingNavigationTab: AppTab | null;
  leisureConflict: LeisureConflictInfo | null;
  showCompleteModal: boolean;
  lastCompletedXp: number;
  lastCompletedTaskId: string | null;
  showCurfewModal: boolean;
  curfewDismissedDate: string | null;
  curfewSnoozedUntilMs: number | null;
  showDevTools: boolean;
  clockOverride: ClockOverride;
  toasts: ToastMessage[];

  // Actions
  hydrate: () => Promise<void>;
  setOnlineStatus: (online: boolean) => void;
  pushToast: (text: string, tone?: ToastMessage['tone']) => void;
  dismissToast: (id: string) => void;
  setActiveTab: (tab: AppTab, bypassShield?: boolean) => void;
  setPlanSubView: (view: PlanSubView) => void;
  setProfileSubView: (view: ProfileSubView) => void;
  setPendingAiDraft: (draft: PendingAiDraft | null) => void;
  clearAutoExpandDeliveryId: () => void;
  setShowDevTools: (open: boolean) => void;
  setShowCurfewModal: (open: boolean) => void;
  snoozeCurfew15Min: () => void;
  setShowCompleteModal: (open: boolean) => void;
  setShowShieldModal: (open: boolean) => void;
  setLeisureConflict: (info: LeisureConflictInfo | null) => void;

  // Auth
  refreshBackendHealth: () => Promise<void>;
  registerLocal: (name: string, email: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  loginLocal: (email: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  loginWithGoogleCredential: (idToken: string) => Promise<{ ok: boolean; error?: string }>;
  logout: () => Promise<void>;
  syncWithBackend: () => Promise<void>;

  // Onboarding
  updateOnboardingProfile: (data: {
    career: string;
    semester: string;
    sleepGoalHours: 7.0 | 7.5 | 8.0;
    curfewAlertTime: string;
    bedtimeLimitTime: string;
  }) => Promise<void>;
  saveOnboardingSubjects: (
    subjectsInput: Array<{ name: string; colorHex: string; shift: 'morning' | 'afternoon' | 'mixed' }>
  ) => Promise<void>;
  saveOnboardingLeisure: (data: {
    leisureStart: string;
    leisureEnd: string;
    leisureDays: number[];
    leisureTags: string[];
  }) => Promise<void>;
  completeOnboarding: () => Promise<void>;

  // Subjects & Schedule
  addSubject: (name: string, colorHex: string) => Promise<Subject | null>;
  ensureFixedActivitySubject: () => Promise<Subject | null>;
  deleteSubject: (subjectId: string) => Promise<void>;
  addClassBlock: (block: Omit<ClassBlock, 'id' | 'userId'>) => Promise<{ ok: boolean; error?: string }>;
  addClassBlocks: (
    blocks: Array<Omit<ClassBlock, 'id' | 'userId'>>
  ) => Promise<{ ok: boolean; error?: string }>;
  updateClassBlock: (
    blockId: string,
    block: Omit<ClassBlock, 'id' | 'userId'>
  ) => Promise<{ ok: boolean; error?: string }>;
  deleteClassBlock: (blockId: string) => Promise<void>;

  // Deliveries & MicroTasks
  confirmAiDelivery: (draft: PendingAiDraft) => Promise<void>;
  createManualDelivery: (input: {
    subjectId: string;
    title: string;
    dueDate: string;
    instructionsText: string;
    initialTaskTitle?: string;
  }) => Promise<void>;
  addManualMicroTask: (deliveryId: string, title: string, minutes: number, scheduledDate: string) => Promise<void>;
  toggleMicroTaskComplete: (microTaskId: string, via?: 'direct' | 'focus') => Promise<void>;
  deleteDelivery: (deliveryId: string) => Promise<void>;
  applyRebalanceMoves: (moves: RebalanceMove[]) => Promise<void>;
  rescheduleOverdueTasksToToday: () => Promise<void>;

  // Focus & Shield
  openFocusWithTask: (microTaskId: string | null, plannedMinutes?: number) => Promise<void>;
  setFocusDuration: (minutes: number) => Promise<void>;
  setFocusShield: (enabled: boolean) => Promise<void>;
  setFocusSound: (sound: AmbientSoundType) => Promise<void>;
  unlinkFocusMicroTask: () => Promise<void>;
  startOrResumeFocus: (bypassLeisure?: boolean, overrideMinutes?: number) => Promise<void>;
  pauseFocus: () => Promise<void>;
  resetFocus: () => Promise<void>;
  completeFocusBlock: (completedEarly?: boolean) => Promise<void>;
  discardFocusBlock: () => Promise<void>;
  pauseFocusAndGoHome: () => Promise<void>;
  triggerShieldWarning: (awaySeconds?: number) => Promise<void>;
  startRegenerativeBreak: () => Promise<void>;
  extendFocusPlus25: () => Promise<void>;

  // Wellness & Profile
  recordSleepCheckin: (sleptHours: number) => Promise<void>;
  rescheduleTodayAndSleep: () => Promise<void>;
  activateEmergencyMode: () => Promise<{ ok: boolean; error?: string }>;
  updateWellnessConfig: (partial: Partial<UserWellnessConfig>) => Promise<void>;

  // DevTools / Time Sim
  updateClockSim: (partial: Partial<ClockOverride>) => Promise<void>;
  loadDemoDataset: () => Promise<void>;
  resetAllLocalData: () => Promise<void>;
  simulateSyncFlush: () => Promise<void>;
}

function defaultWellnessConfig(userId: string): UserWellnessConfig {
  return {
    userId,
    sleepGoalHours: 7.5,
    curfewAlertTime: '22:30',
    bedtimeLimitTime: '23:00',
    shieldRigidity: 'balanced',
    emergencyMinutes: 45,
    emergencyWeeklyQuota: 2,
    emergencyUsedThisWeek: 0,
    emergencyWeekStart: getWeekStartMonday(getTodayKey()),
    dailyCapacityMinutes: 180,
    leisureDays: [1, 2, 3, 4, 5],
    leisureStart: '17:00',
    leisureEnd: '18:00',
    leisureTags: ['Paseo', 'Gym', 'Videojuegos'],
  };
}

function defaultTimer(userId: string): ActiveFocusTimerState {
  return {
    id: 'current',
    userId,
    mode: 'focus',
    plannedMinutes: 25,
    durationSec: 25 * 60,
    startedAt: null,
    pausedRemainingSec: 25 * 60,
    microTaskId: null,
    microTaskTitle: null,
    shieldEnabled: true,
    ambientSound: 'silence',
    interruptionsCount: 0,
  };
}

async function reloadUserStateFromDb(userId: string) {
  const [
    user,
    configRaw,
    subjects,
    classBlocks,
    deliveries,
    microTasks,
    focusSessions,
    sleepLogs,
    badgeUnlocks,
    activeTimerRaw,
    pendingSyncCount,
  ] = await Promise.all([
    db.users.get(userId),
    db.wellnessConfigs.get(userId),
    db.subjects.where('userId').equals(userId).toArray(),
    db.classBlocks.where('userId').equals(userId).toArray(),
    db.deliveries.where('userId').equals(userId).toArray(),
    db.microTasks.where('userId').equals(userId).toArray(),
    db.focusSessions.where('userId').equals(userId).toArray(),
    db.sleepLogs.where('userId').equals(userId).toArray(),
    db.badgeUnlocks.where('userId').equals(userId).toArray(),
    db.activeTimer.get('current'),
    db.syncQueue.where('synced').equals(0).count(),
  ]);

  let config = configRaw ?? null;
  if (user && !config) {
    config = defaultWellnessConfig(userId);
    await db.wellnessConfigs.put(config);
  }

  // Weekly reset for emergency quota if week changed
  if (config) {
    const currentWeekStart = getWeekStartMonday(getTodayKey());
    if (config.emergencyWeekStart !== currentWeekStart) {
      config = {
        ...config,
        emergencyWeekStart: currentWeekStart,
        emergencyUsedThisWeek: 0,
      };
      await db.wellnessConfigs.put(config);
    }
  }

  let activeTimer = activeTimerRaw && activeTimerRaw.userId === userId ? activeTimerRaw : null;
  if (user && !activeTimer) {
    activeTimer = defaultTimer(userId);
    await db.activeTimer.put(activeTimer);
  }

  return {
    user: user ?? null,
    config,
    subjects,
    classBlocks,
    deliveries,
    microTasks,
    focusSessions,
    sleepLogs,
    badgeUnlocks,
    activeTimer,
    pendingSyncCount,
  };
}

async function awardXpAndEvaluateBadges(
  userId: string,
  xpDelta: number,
  streakUpdate?: { nextStreak: number; bestStreak: number; lastStreakDate: string }
): Promise<{ newlyUnlocked: BadgeCode[]; updatedUser: User | null }> {
  const user = await db.users.get(userId);
  if (!user) return { newlyUnlocked: [], updatedUser: null };

  const newXp = Math.max(0, user.xp + xpDelta);
  const { level } = computeLevelFromXp(newXp);
  const patch: Partial<User> = { xp: newXp, level };
  if (streakUpdate) {
    patch.currentStreak = streakUpdate.nextStreak;
    patch.bestStreak = streakUpdate.bestStreak;
    patch.lastStreakDate = streakUpdate.lastStreakDate;
  }
  await db.users.update(userId, patch);

  const [updatedUser, sleepLogs, focusSessions, deliveries, badgeUnlocks] = await Promise.all([
    db.users.get(userId),
    db.sleepLogs.where('userId').equals(userId).toArray(),
    db.focusSessions.where('userId').equals(userId).toArray(),
    db.deliveries.where('userId').equals(userId).toArray(),
    db.badgeUnlocks.where('userId').equals(userId).toArray(),
  ]);

  const newlyUnlocked: BadgeCode[] = [];
  if (updatedUser) {
    const progress = evaluateBadgesProgress({
      user: updatedUser,
      sleepLogs,
      focusSessions,
      deliveries,
      unlockedBadges: badgeUnlocks,
    });
    const existingSet = new Set(badgeUnlocks.map((b) => b.badgeCode));
    for (const item of progress) {
      if (item.unlocked && !existingSet.has(item.def.code)) {
        newlyUnlocked.push(item.def.code);
        await db.badgeUnlocks.put({
          id: `bg_${userId}_${item.def.code}`,
          userId,
          badgeCode: item.def.code,
          unlockedAt: new Date().toISOString(),
        });
      }
    }
  }

  return { newlyUnlocked, updatedUser: updatedUser ?? null };
}

async function applyServerSnapshotToDexie(snapshot: ServerSnapshot): Promise<void> {
  const userId = snapshot.user.id;
  await db.transaction(
    'rw',
    [
      db.users,
      db.wellnessConfigs,
      db.subjects,
      db.classBlocks,
      db.deliveries,
      db.microTasks,
      db.focusSessions,
      db.sleepLogs,
      db.badgeUnlocks,
    ],
    async () => {
      await db.users.put(snapshot.user);
      if (snapshot.config) {
        await db.wellnessConfigs.put(snapshot.config);
      }
      await db.subjects.where('userId').equals(userId).delete();
      await db.classBlocks.where('userId').equals(userId).delete();
      await db.deliveries.where('userId').equals(userId).delete();
      await db.microTasks.where('userId').equals(userId).delete();
      await db.focusSessions.where('userId').equals(userId).delete();
      await db.sleepLogs.where('userId').equals(userId).delete();
      await db.badgeUnlocks.where('userId').equals(userId).delete();

      if (snapshot.subjects.length) await db.subjects.bulkPut(snapshot.subjects);
      if (snapshot.classBlocks.length) await db.classBlocks.bulkPut(snapshot.classBlocks);
      if (snapshot.deliveries.length) await db.deliveries.bulkPut(snapshot.deliveries);
      if (snapshot.microTasks.length) await db.microTasks.bulkPut(snapshot.microTasks);
      if (snapshot.focusSessions.length) await db.focusSessions.bulkPut(snapshot.focusSessions);
      if (snapshot.sleepLogs.length) await db.sleepLogs.bulkPut(snapshot.sleepLogs);
      if (snapshot.badgeUnlocks.length) await db.badgeUnlocks.bulkPut(snapshot.badgeUnlocks);
    }
  );
  await setSetting('currentUserId', userId);
}

export const useAppStore = create<AppState>((set, get) => ({
  hydrated: false,
  isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
  backendConnected: false,
  googleClientId: (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) || null,
  pendingSyncCount: 0,
  user: null,
  config: null,
  subjects: [],
  classBlocks: [],
  deliveries: [],
  microTasks: [],
  focusSessions: [],
  sleepLogs: [],
  badgeUnlocks: [],
  activeTimer: null,

  activeTab: 'dashboard',
  planSubView: 'list',
  profileSubView: 'main',
  pendingAiDraft: null,
  autoExpandDeliveryId: null,
  showShieldModal: false,
  lastAwaySeconds: null,
  pendingNavigationTab: null,
  leisureConflict: null,
  showCompleteModal: false,
  lastCompletedXp: 0,
  lastCompletedTaskId: null,
  showCurfewModal: false,
  curfewDismissedDate: readCurfewDismissedDate(),
  curfewSnoozedUntilMs: null,
  showDevTools: false,
  clockOverride: getClockOverride(),
  toasts: [],

  hydrate: async () => {
    // Probe backend health (non-blocking for offline-first)
    try {
      const health = await apiHealth();
      set({
        backendConnected: health.ok,
        googleClientId:
          health.googleClientId ||
          (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) ||
          null,
      });
    } catch {
      set({ backendConnected: false });
    }

    const token = getAuthToken();
    if (token && (typeof navigator === 'undefined' || navigator.onLine)) {
      try {
        const { snapshot } = await apiBootstrap();
        await applyServerSnapshotToDexie(snapshot);
        const data = await reloadUserStateFromDb(snapshot.user.id);
        set({ hydrated: true, backendConnected: true, ...data });
        return;
      } catch (err) {
        if (err instanceof ApiHttpError && err.status === 401) {
          setAuthToken(null);
          await setSetting('currentUserId', null);
        }
      }
    }

    const activeUserId = await getSetting('currentUserId');
    if (!activeUserId) {
      set({ hydrated: true, user: null });
      return;
    }
    const data = await reloadUserStateFromDb(activeUserId);
    set({ hydrated: true, ...data });
  },

  setOnlineStatus: (online) => {
    const sim = get().clockOverride.simulateOffline;
    const effectiveOnline = sim ? false : online;
    set({ isOnline: effectiveOnline });
    if (effectiveOnline) {
      void get().syncWithBackend();
    }
  },

  syncWithBackend: async () => {
    const { user, clockOverride } = get();
    const token = getAuthToken();
    const online = typeof navigator !== 'undefined' ? navigator.onLine : true;
    if (!user || !token || !online || clockOverride.simulateOffline) return;

    try {
      const current = await reloadUserStateFromDb(user.id);
      if (!current.user) return;
      await apiSyncSnapshot({
        user: current.user,
        config: current.config,
        subjects: current.subjects,
        classBlocks: current.classBlocks,
        deliveries: current.deliveries,
        microTasks: current.microTasks,
        focusSessions: current.focusSessions,
        sleepLogs: current.sleepLogs,
        badgeUnlocks: current.badgeUnlocks,
      });
      await db.syncQueue.where('synced').equals(0).modify({ synced: 1 });
      const pendingSyncCount = await db.syncQueue.where('synced').equals(0).count();
      set({ pendingSyncCount, backendConnected: true });
    } catch {
      set({ backendConnected: false });
    }
  },

  pushToast: (text, tone = 'info') => {
    const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    set((s) => ({ toasts: [...s.toasts.slice(-2), { id, text, tone }] }));
    setTimeout(() => {
      get().dismissToast(id);
    }, 4200);
  },

  dismissToast: (id) => {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },

  setActiveTab: (tab, bypassShield = false) => {
    const { activeTab, activeTimer } = get();
    const isTimerRunning =
      activeTimer &&
      activeTimer.mode === 'focus' &&
      activeTimer.startedAt !== null &&
      activeTimer.shieldEnabled;

    if (!bypassShield && activeTab === 'focus' && tab !== 'focus' && isTimerRunning) {
      set({ pendingNavigationTab: tab, showShieldModal: true });
      return;
    }

    set({
      activeTab: tab,
      planSubView: tab === 'plan' ? get().planSubView : 'list',
      profileSubView: tab === 'profile' ? get().profileSubView : 'main',
    });
  },

  setPlanSubView: (view) => set({ planSubView: view }),
  setProfileSubView: (view) => set({ profileSubView: view }),
  setPendingAiDraft: (draft) => set({ pendingAiDraft: draft }),
  clearAutoExpandDeliveryId: () => set({ autoExpandDeliveryId: null }),
  setShowDevTools: (open) => set({ showDevTools: open }),
  setShowCurfewModal: (open) => {
    if (open) {
      set({ showCurfewModal: true, curfewSnoozedUntilMs: null });
    } else {
      const todayKey = getTodayKey();
      writeCurfewDismissedDate(todayKey);
      set({
        showCurfewModal: false,
        curfewDismissedDate: todayKey,
        curfewSnoozedUntilMs: null,
      });
    }
  },
  snoozeCurfew15Min: () =>
    set({
      showCurfewModal: false,
      curfewSnoozedUntilMs: Date.now() + 15 * 60 * 1000,
    }),
  setShowCompleteModal: (open) => set({ showCompleteModal: open }),
  setShowShieldModal: (open) =>
    set({
      showShieldModal: open,
      ...(open ? {} : { lastAwaySeconds: null, pendingNavigationTab: null }),
    }),
  setLeisureConflict: (info) => set({ leisureConflict: info }),

  registerLocal: async (name, email, password) => {
    const cleanEmail = email.trim().toLowerCase();
    try {
      const { token, snapshot } = await apiRegister(name.trim(), cleanEmail, password);
      setAuthToken(token);
      await applyServerSnapshotToDexie(snapshot);
      const data = await reloadUserStateFromDb(snapshot.user.id);
      set({ ...data, backendConnected: true, activeTab: 'dashboard' });
      return { ok: true };
    } catch (err) {
      if (err instanceof ApiHttpError) {
        return { ok: false, error: err.message };
      }
      // Offline fallback: register locally in IndexedDB
      const existing = await db.users.where('email').equals(cleanEmail).first();
      if (existing) {
        return { ok: false, error: 'Ya existe una cuenta registrada con ese correo.' };
      }
      const userId = `usr_${Date.now().toString(36)}`;
      const passwordHash = await hashOfflinePassword(password);
      const newUser: User = {
        id: userId,
        name: name.trim(),
        email: cleanEmail,
        passwordHash,
        authProvider: 'local',
        role: 'student',
        career: '',
        semester: '4°–6°',
        xp: 0,
        level: 1,
        currentStreak: 0,
        bestStreak: 0,
        lastStreakDate: null,
        onboardingCompleted: false,
        createdAt: new Date().toISOString(),
      };
      await db.users.put(newUser);
      await db.wellnessConfigs.put(defaultWellnessConfig(userId));
      await db.activeTimer.put(defaultTimer(userId));
      await enqueueOfflineMutation(userId, 'user', 'create', { email: cleanEmail });
      await setSetting('currentUserId', userId);
      const data = await reloadUserStateFromDb(userId);
      set({ ...data, backendConnected: false, activeTab: 'dashboard' });
      return { ok: true };
    }
  },

  loginLocal: async (email, password) => {
    const cleanEmail = email.trim().toLowerCase();
    try {
      const { token, snapshot } = await apiLogin(cleanEmail, password);
      setAuthToken(token);
      await applyServerSnapshotToDexie(snapshot);
      const data = await reloadUserStateFromDb(snapshot.user.id);
      set({ ...data, backendConnected: true, activeTab: 'dashboard' });
      return { ok: true };
    } catch (err) {
      if (err instanceof ApiHttpError) {
        return { ok: false, error: err.message };
      }
      // Offline fallback: check local IndexedDB cache
      const user = await db.users.where('email').equals(cleanEmail).first();
      if (!user) {
        return { ok: false, error: 'No encontramos una cuenta local ni conexión con el servidor.' };
      }
      if (!(await verifyOfflinePassword(password, user.passwordHash))) {
        return { ok: false, error: 'Contraseña incorrecta.' };
      }
      await setSetting('currentUserId', user.id);
      const data = await reloadUserStateFromDb(user.id);
      set({ ...data, backendConnected: false, activeTab: 'dashboard' });
      return { ok: true };
    }
  },

  refreshBackendHealth: async () => {
    try {
      const health = await apiHealth();
      set({
        backendConnected: health.ok,
        googleClientId:
          health.googleClientId ||
          (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) ||
          null,
      });
    } catch {
      set({ backendConnected: false });
    }
  },

  loginWithGoogleCredential: async (idToken) => {
    try {
      const { token, snapshot } = await apiGoogleLogin(idToken);
      setAuthToken(token);
      await applyServerSnapshotToDexie(snapshot);
      const data = await reloadUserStateFromDb(snapshot.user.id);
      set({ ...data, backendConnected: true, activeTab: 'dashboard' });
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'No pudimos iniciar sesión con Google.',
      };
    }
  },

  logout: async () => {
    audioEngine.stop();
    setAuthToken(null);
    clearNewDeliveryDraftStorage();
    writeCurfewDismissedDate(null);
    await setSetting('currentUserId', null);
    set({
      user: null,
      config: null,
      subjects: [],
      classBlocks: [],
      deliveries: [],
      microTasks: [],
      focusSessions: [],
      sleepLogs: [],
      badgeUnlocks: [],
      activeTimer: null,
      pendingAiDraft: null,
      curfewDismissedDate: null,
      curfewSnoozedUntilMs: null,
      showCurfewModal: false,
      activeTab: 'dashboard',
    });
  },

  updateOnboardingProfile: async (data) => {
    const { user, config } = get();
    if (!user || !config) return;
    await db.users.update(user.id, { career: data.career, semester: data.semester });
    await db.wellnessConfigs.update(user.id, {
      sleepGoalHours: data.sleepGoalHours,
      curfewAlertTime: data.curfewAlertTime,
      bedtimeLimitTime: data.bedtimeLimitTime,
    });
    const refreshed = await reloadUserStateFromDb(user.id);
    set(refreshed);
    void get().syncWithBackend();
  },

  saveOnboardingSubjects: async (subjectsInput) => {
    const { user } = get();
    if (!user) return;
    const existing = await db.subjects.where('userId').equals(user.id).toArray();
    if (existing.length === 0 && subjectsInput.length > 0) {
      const createdSubjects: Subject[] = [];
      const createdBlocks: ClassBlock[] = [];

      const findNonOverlappingSlot = (
        day: 1 | 2 | 3 | 4 | 5,
        preferredShift: 'morning' | 'afternoon' | 'mixed'
      ) => {
        const hours =
          preferredShift === 'afternoon'
            ? [14, 16, 18, 8, 10, 12]
            : [8, 10, 12, 14, 16, 18];
        for (const h of hours) {
          const startTime = `${String(h).padStart(2, '0')}:00`;
          const endTime = `${String(h + 2).padStart(2, '0')}:00`;
          if (!findClassOverlap({ dayOfWeek: day, startTime, endTime }, createdBlocks)) {
            return { startTime, endTime };
          }
        }
        return null;
      };

      subjectsInput.forEach((s, idx) => {
        const subId = `sub_${user.id}_${Date.now().toString(36)}_${idx}`;
        createdSubjects.push({ id: subId, userId: user.id, name: s.name, colorHex: s.colorHex });
        const day1 = ((idx % 5) + 1) as 1 | 2 | 3 | 4 | 5;
        const day2 = (((idx + 2) % 5) + 1) as 1 | 2 | 3 | 4 | 5;
        const slot1 = findNonOverlappingSlot(day1, s.shift);
        if (slot1) {
          createdBlocks.push({
            id: `cb_${subId}_a`,
            userId: user.id,
            subjectId: subId,
            dayOfWeek: day1,
            startTime: slot1.startTime,
            endTime: slot1.endTime,
            label: s.name,
          });
        }
        const slot2 = findNonOverlappingSlot(day2, s.shift);
        if (slot2) {
          createdBlocks.push({
            id: `cb_${subId}_b`,
            userId: user.id,
            subjectId: subId,
            dayOfWeek: day2,
            startTime: slot2.startTime,
            endTime: slot2.endTime,
            label: s.name,
          });
        }
      });
      await db.subjects.bulkPut(createdSubjects);
      await db.classBlocks.bulkPut(createdBlocks);
    }
    const refreshed = await reloadUserStateFromDb(user.id);
    set(refreshed);
  },

  saveOnboardingLeisure: async (data) => {
    const { user } = get();
    if (!user) return;
    await db.wellnessConfigs.update(user.id, {
      leisureStart: data.leisureStart,
      leisureEnd: data.leisureEnd,
      leisureDays: data.leisureDays,
      leisureTags: data.leisureTags,
    });
    const refreshed = await reloadUserStateFromDb(user.id);
    set(refreshed);
    void get().syncWithBackend();
  },

  completeOnboarding: async () => {
    const { user } = get();
    if (!user) return;
    await db.users.update(user.id, { onboardingCompleted: true });
    const refreshed = await reloadUserStateFromDb(user.id);
    set({ ...refreshed, activeTab: 'dashboard' });
    void get().syncWithBackend();
  },

  addSubject: async (name, colorHex) => {
    const { user } = get();
    if (!user || !name.trim()) return null;
    const subject: Subject = {
      id: `sub_${user.id}_${Date.now().toString(36)}`,
      userId: user.id,
      name: name.trim(),
      colorHex,
    };
    await db.subjects.put(subject);
    await enqueueOfflineMutation(user.id, 'subject', 'create', { ...subject });
    const refreshed = await reloadUserStateFromDb(user.id);
    set(refreshed);
    void get().syncWithBackend();
    return subject;
  },

  ensureFixedActivitySubject: async () => {
    const { user } = get();
    if (!user) return null;
    const fixedId = `${FIXED_ACTIVITY_SUBJECT_PREFIX}${user.id}`;
    const existing = await db.subjects.get(fixedId);
    if (existing) return existing;

    const fixedSubject: Subject = {
      id: fixedId,
      userId: user.id,
      name: 'Trabajo / Actividad fija',
      colorHex: FIXED_ACTIVITY_COLOR,
    };
    await db.subjects.put(fixedSubject);
    await enqueueOfflineMutation(user.id, 'subject', 'create', { ...fixedSubject });
    const refreshed = await reloadUserStateFromDb(user.id);
    set(refreshed);
    void get().syncWithBackend();
    return fixedSubject;
  },

  deleteSubject: async (subjectId) => {
    const { user } = get();
    if (!user) return;
    await db.transaction(
      'rw',
      [db.subjects, db.classBlocks, db.deliveries, db.microTasks],
      async () => {
        const subjectDeliveries = await db.deliveries
          .where('subjectId')
          .equals(subjectId)
          .toArray();
        const deliveryIds = subjectDeliveries.map((d) => d.id);
        for (const delId of deliveryIds) {
          await db.microTasks.where('deliveryId').equals(delId).delete();
        }
        await db.deliveries.where('subjectId').equals(subjectId).delete();
        await db.classBlocks.where('subjectId').equals(subjectId).delete();
        await db.subjects.delete(subjectId);
      }
    );
    await enqueueOfflineMutation(user.id, 'subject', 'delete', { id: subjectId });
    const refreshed = await reloadUserStateFromDb(user.id);
    set(refreshed);
    void get().syncWithBackend();
  },

  addClassBlock: async (block) => {
    return get().addClassBlocks([block]);
  },

  addClassBlocks: async (blocks) => {
    const { user } = get();
    if (!user) return { ok: false, error: 'Sin sesión activa.' };
    if (blocks.length === 0) return { ok: false, error: 'Selecciona al menos un día.' };

    const existingBlocks = await db.classBlocks.where('userId').equals(user.id).toArray();
    const pendingToCreate: ClassBlock[] = [];

    for (const block of blocks) {
      const startMins = timeToMinutes(block.startTime);
      const endMins = timeToMinutes(block.endTime);
      if (endMins <= startMins) {
        return { ok: false, error: 'La hora de fin debe ser posterior a la hora de inicio.' };
      }
      if (endMins - startMins < 30) {
        return { ok: false, error: 'Cada bloque debe durar al menos 30 minutos.' };
      }

      const conflict = findClassOverlap(block, [...existingBlocks, ...pendingToCreate]);
      if (conflict) {
        const dayName = DAY_NAMES_FULL[block.dayOfWeek] ?? `Día ${block.dayOfWeek}`;
        return {
          ok: false,
          error: `Empalme el ${dayName}: choca con "${conflict.label}" (${conflict.startTime}–${conflict.endTime}).`,
        };
      }

      pendingToCreate.push({
        ...block,
        id: `cb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        userId: user.id,
      });
    }

    await db.classBlocks.bulkPut(pendingToCreate);
    await enqueueOfflineMutation(user.id, 'classBlock', 'create', {
      count: pendingToCreate.length,
    });
    const refreshed = await reloadUserStateFromDb(user.id);
    set(refreshed);
    void get().syncWithBackend();
    return { ok: true };
  },

  updateClassBlock: async (blockId, block) => {
    const { user } = get();
    if (!user) return { ok: false, error: 'Sin sesión activa.' };

    const startMins = timeToMinutes(block.startTime);
    const endMins = timeToMinutes(block.endTime);
    if (endMins <= startMins) {
      return { ok: false, error: 'La hora de fin debe ser posterior a la hora de inicio.' };
    }
    if (endMins - startMins < 30) {
      return { ok: false, error: 'Cada bloque debe durar al menos 30 minutos.' };
    }

    const existingBlocks = await db.classBlocks.where('userId').equals(user.id).toArray();
    const conflict = findClassOverlap(block, existingBlocks, blockId);
    if (conflict) {
      const dayName = DAY_NAMES_FULL[block.dayOfWeek] ?? `Día ${block.dayOfWeek}`;
      return {
        ok: false,
        error: `Empalme el ${dayName}: choca con "${conflict.label}" (${conflict.startTime}–${conflict.endTime}).`,
      };
    }

    await db.classBlocks.put({
      ...block,
      id: blockId,
      userId: user.id,
    });
    await enqueueOfflineMutation(user.id, 'classBlock', 'update', { id: blockId });
    const refreshed = await reloadUserStateFromDb(user.id);
    set(refreshed);
    void get().syncWithBackend();
    return { ok: true };
  },

  deleteClassBlock: async (blockId) => {
    const { user } = get();
    if (!user) return;
    await db.classBlocks.delete(blockId);
    await enqueueOfflineMutation(user.id, 'classBlock', 'delete', { id: blockId });
    const refreshed = await reloadUserStateFromDb(user.id);
    set(refreshed);
    void get().syncWithBackend();
  },

  confirmAiDelivery: async (draft) => {
    const { user } = get();
    if (!user) return;
    const deliveryId = `del_${Date.now().toString(36)}`;
    const delivery: Delivery = {
      id: deliveryId,
      userId: user.id,
      subjectId: draft.subjectId,
      title: draft.title.trim(),
      inferredType: draft.proposal.inferredType,
      dueDate: draft.dueDate,
      instructionsText: draft.instructionsText,
      attachmentMeta: draft.attachmentMeta,
      createdVia: 'ai',
      status: 'active',
      createdAt: new Date().toISOString(),
    };

    const tasks: MicroTask[] = draft.proposal.microTasks.map((m, idx) => ({
      id: `mt_${deliveryId}_${idx + 1}`,
      deliveryId,
      userId: user.id,
      title: m.title.trim(),
      scheduledDate: m.dayDate,
      scheduledSlot: m.suggestedTimeSlot,
      estimatedMinutes: m.estimatedMinutes,
      blocksCount: m.estimatedMinutes >= 45 ? 2 : 1,
      status: 'pending',
      completedVia: null,
      completedAt: null,
      rationale: m.rationale,
    }));

    await db.deliveries.put(delivery);
    await db.microTasks.bulkPut(tasks);
    await enqueueOfflineMutation(user.id, 'delivery', 'create', { deliveryId, count: tasks.length });
    await awardXpAndEvaluateBadges(user.id, 0);

    const refreshed = await reloadUserStateFromDb(user.id);
    set({ ...refreshed, pendingAiDraft: null, planSubView: 'list' });
    void get().syncWithBackend();
  },

  createManualDelivery: async (input) => {
    const { user } = get();
    if (!user) return;
    const deliveryId = `del_${Date.now().toString(36)}`;
    const today = getTodayKey();
    const delivery: Delivery = {
      id: deliveryId,
      userId: user.id,
      subjectId: input.subjectId,
      title: input.title.trim(),
      inferredType: 'practice',
      dueDate: input.dueDate,
      instructionsText: input.instructionsText,
      createdVia: 'manual',
      status: 'active',
      completionBonusAwarded: false,
      createdAt: new Date().toISOString(),
    };
    await db.deliveries.put(delivery);

    if (input.initialTaskTitle?.trim()) {
      await db.microTasks.put({
        id: `mt_${deliveryId}_1`,
        deliveryId,
        userId: user.id,
        title: input.initialTaskTitle.trim(),
        scheduledDate: today,
        scheduledSlot: '16:00',
        estimatedMinutes: 0,
        usePomodoro: false,
        blocksCount: 0,
        status: 'pending',
        completedVia: null,
        completedAt: null,
      });
    }

    await enqueueOfflineMutation(user.id, 'delivery', 'create', { deliveryId, manual: true });
    const refreshed = await reloadUserStateFromDb(user.id);
    set({ ...refreshed, planSubView: 'list', autoExpandDeliveryId: deliveryId });
    void get().syncWithBackend();
  },

  addManualMicroTask: async (deliveryId, title, minutes, scheduledDate) => {
    const { user, config, classBlocks, microTasks } = get();
    if (!user || !title.trim()) return;
    const usePomodoro = minutes > 0;

    let scheduledSlot = '';
    if (usePomodoro) {
      if (config) {
        const takenSlotsByDate = new Map<string, Array<{ start: number; end: number }>>();
        for (const mt of microTasks) {
          if (mt.status === 'pending' && mt.scheduledDate === scheduledDate && mt.estimatedMinutes > 0) {
            const start = timeToMinutes(mt.scheduledSlot || '16:00');
            const arr = takenSlotsByDate.get(scheduledDate) ?? [];
            arr.push({ start, end: start + mt.estimatedMinutes });
            takenSlotsByDate.set(scheduledDate, arr);
          }
        }
        scheduledSlot = findFreeSlotForDay(scheduledDate, minutes, config, classBlocks, takenSlotsByDate);
      } else {
        scheduledSlot = '16:00';
      }
    }

    const task: MicroTask = {
      id: `mt_${deliveryId}_${Date.now().toString(36)}`,
      deliveryId,
      userId: user.id,
      title: title.trim(),
      scheduledDate,
      scheduledSlot,
      estimatedMinutes: minutes,
      usePomodoro,
      blocksCount: usePomodoro ? Math.max(1, Math.round(minutes / 25)) : 0,
      status: 'pending',
      completedVia: null,
      completedAt: null,
    };
    await db.microTasks.put(task);
    await db.deliveries.update(deliveryId, { status: 'active' });
    await enqueueOfflineMutation(user.id, 'microTask', 'create', { id: task.id });
    const refreshed = await reloadUserStateFromDb(user.id);
    set(refreshed);
    void get().syncWithBackend();
  },

  toggleMicroTaskComplete: async (microTaskId, via = 'direct') => {
    const { user, microTasks, focusSessions, deliveries } = get();
    if (!user) return;
    const target = microTasks.find((m) => m.id === microTaskId);
    if (!target) return;

    const completing = target.status !== 'completed';
    const nextStatus = completing ? 'completed' : 'pending';
    await db.microTasks.update(microTaskId, {
      status: nextStatus,
      completedVia: completing ? via : null,
      completedAt: completing ? new Date().toISOString() : null,
    });

    // Check if all tasks of parent delivery are now completed (grant +25 XP bonus only once)
    const parentDelivery = deliveries.find((d) => d.id === target.deliveryId);
    const siblings = await db.microTasks.where('deliveryId').equals(target.deliveryId).toArray();
    const allDone = siblings.length > 0 && siblings.every((s) => s.status === 'completed');
    const shouldAwardDeliveryBonus =
      completing && allDone && !parentDelivery?.completionBonusAwarded;

    await db.deliveries.update(target.deliveryId, {
      status: allDone ? 'completed' : 'active',
      ...(shouldAwardDeliveryBonus ? { completionBonusAwarded: true } : {}),
    });

    let xpDelta = 0;
    if (completing && via === 'direct') {
      xpDelta += XP_REWARDS.DIRECT_MICROTASK;
    } else if (!completing && target.completedVia === 'direct') {
      xpDelta -= XP_REWARDS.DIRECT_MICROTASK;
    }
    if (shouldAwardDeliveryBonus) {
      xpDelta += XP_REWARDS.DELIVERY_COMPLETED;
    }

    const today = getTodayKey();
    const updatedTasks = await db.microTasks.where('userId').equals(user.id).toArray();
    const streakUpdate = completing
      ? evaluateDailyStreakProgress({
          user,
          todayKey: today,
          microTasks: updatedTasks,
          focusSessions,
          respectedSleep: true,
        })
      : undefined;

    await awardXpAndEvaluateBadges(user.id, xpDelta, streakUpdate);
    await enqueueOfflineMutation(user.id, 'microTask', 'update', {
      id: microTaskId,
      status: nextStatus,
    });

    const refreshed = await reloadUserStateFromDb(user.id);
    set(refreshed);
    void get().syncWithBackend();
  },

  deleteDelivery: async (deliveryId) => {
    const { user } = get();
    if (!user) return;
    await db.deliveries.delete(deliveryId);
    await db.microTasks.where('deliveryId').equals(deliveryId).delete();
    await enqueueOfflineMutation(user.id, 'delivery', 'delete', { id: deliveryId });
    const refreshed = await reloadUserStateFromDb(user.id);
    set(refreshed);
    void get().syncWithBackend();
  },

  applyRebalanceMoves: async (moves) => {
    const { user } = get();
    if (!user || moves.length === 0) return;
    await db.transaction('rw', db.microTasks, async () => {
      for (const m of moves) {
        await db.microTasks.update(m.microTaskId, {
          scheduledDate: m.toDate,
          scheduledSlot: m.toSlot,
          status: 'pending',
        });
      }
    });
    await enqueueOfflineMutation(user.id, 'rebalance', 'update', { count: moves.length });
    const refreshed = await reloadUserStateFromDb(user.id);
    set({ ...refreshed, planSubView: 'list' });
    void get().syncWithBackend();
  },

  rescheduleOverdueTasksToToday: async () => {
    const { user, microTasks, config, classBlocks } = get();
    if (!user) return;
    const today = getTodayKey();
    const overdue = microTasks.filter(
      (m) => m.status === 'pending' && m.scheduledDate < today
    );
    if (overdue.length === 0) return;

    const takenSlotsByDate = new Map<string, Array<{ start: number; end: number }>>();
    for (const mt of microTasks) {
      if (mt.status === 'pending' && mt.scheduledDate === today && mt.estimatedMinutes > 0) {
        const start = timeToMinutes(mt.scheduledSlot || '16:00');
        const arr = takenSlotsByDate.get(today) ?? [];
        arr.push({ start, end: start + mt.estimatedMinutes });
        takenSlotsByDate.set(today, arr);
      }
    }

    await db.transaction('rw', db.microTasks, async () => {
      for (const t of overdue) {
        const slot =
          t.estimatedMinutes > 0 && config
            ? findFreeSlotForDay(today, t.estimatedMinutes, config, classBlocks, takenSlotsByDate)
            : '';
        await db.microTasks.update(t.id, {
          scheduledDate: today,
          scheduledSlot: slot,
        });
      }
    });

    await enqueueOfflineMutation(user.id, 'microTask', 'update', {
      rescheduledOverdueCount: overdue.length,
    });
    const refreshed = await reloadUserStateFromDb(user.id);
    set(refreshed);
    void get().syncWithBackend();
  },

  openFocusWithTask: async (microTaskId, plannedMinutes) => {
    const { user, microTasks, activeTimer, clockOverride } = get();
    if (!user) return;
    const task = microTaskId ? microTasks.find((t) => t.id === microTaskId) : null;
    const mins =
      plannedMinutes ??
      (task && task.estimatedMinutes > 0 ? resolveFocusMinutes(task.estimatedMinutes) : 25);
    const durationSec = clockOverride.fastFocusSeconds ?? mins * 60;

    const nextTimer: ActiveFocusTimerState = {
      ...(activeTimer ?? defaultTimer(user.id)),
      userId: user.id,
      mode: 'focus',
      plannedMinutes: mins,
      durationSec,
      startedAt: null,
      pausedRemainingSec: durationSec,
      microTaskId: task?.id ?? null,
      microTaskTitle: task?.title ?? null,
      interruptionsCount: 0,
    };
    await db.activeTimer.put(nextTimer);
    set({ activeTimer: nextTimer, activeTab: 'focus' });
  },

  setFocusDuration: async (minutes) => {
    const { activeTimer, clockOverride } = get();
    if (!activeTimer || activeTimer.startedAt !== null) return;
    const isBreak = minutes === 5;
    const durationSec = clockOverride.fastFocusSeconds ?? minutes * 60;
    const updated: ActiveFocusTimerState = {
      ...activeTimer,
      mode: isBreak ? 'break' : 'focus',
      plannedMinutes: minutes,
      durationSec,
      pausedRemainingSec: durationSec,
    };
    await db.activeTimer.put(updated);
    set({ activeTimer: updated });
  },

  setFocusShield: async (enabled) => {
    const { activeTimer } = get();
    if (!activeTimer) return;
    const updated = { ...activeTimer, shieldEnabled: enabled };
    await db.activeTimer.put(updated);
    set({ activeTimer: updated });
  },

  setFocusSound: async (sound) => {
    const { activeTimer } = get();
    if (!activeTimer) return;
    const updated = { ...activeTimer, ambientSound: sound };
    await db.activeTimer.put(updated);
    if (activeTimer.startedAt !== null) {
      audioEngine.start(sound);
    }
    set({ activeTimer: updated });
  },

  unlinkFocusMicroTask: async () => {
    const { activeTimer } = get();
    if (!activeTimer) return;
    const updated = { ...activeTimer, microTaskId: null, microTaskTitle: null };
    await db.activeTimer.put(updated);
    set({ activeTimer: updated });
  },

  startOrResumeFocus: async (bypassLeisure = false, overrideMinutes?: number) => {
    const { activeTimer, config, clockOverride, user, sleepLogs } = get();
    if (!activeTimer || !user) return;

    // Enforce strict curfew if configured (unless emergency was activated today)
    if (config?.shieldRigidity === 'strict' && activeTimer.mode === 'focus') {
      const todayKey = getTodayKey();
      const usedEmergencyToday = sleepLogs.some((s) => s.date === todayKey && s.usedEmergency);
      if (
        !usedEmergencyToday &&
        isWithinNocturnalCurfewWindow(getCurrentHHmm(), config.curfewAlertTime)
      ) {
        set({ showCurfewModal: true });
        return;
      }
    }

    const effectivePlannedMinutes = overrideMinutes ?? activeTimer.plannedMinutes;

    // Check Protected Leisure conflict before starting a fresh or overridden focus block
    if (!bypassLeisure && activeTimer.mode === 'focus') {
      const conflict = evaluateLeisureConflict(effectivePlannedMinutes, config);
      if (conflict) {
        set({ leisureConflict: conflict });
        return;
      }
    }

    const baseRemaining = overrideMinutes
      ? clockOverride.fastFocusSeconds ?? overrideMinutes * 60
      : activeTimer.pausedRemainingSec ??
        clockOverride.fastFocusSeconds ??
        activeTimer.durationSec;

    const updated: ActiveFocusTimerState = {
      ...activeTimer,
      plannedMinutes: effectivePlannedMinutes,
      durationSec: overrideMinutes ? baseRemaining : activeTimer.durationSec,
      startedAt: Date.now(),
      pausedRemainingSec: null,
    };
    await db.activeTimer.put(updated);
    audioEngine.start(updated.ambientSound);
    set({ activeTimer: updated, leisureConflict: null });
  },

  pauseFocus: async () => {
    const { activeTimer } = get();
    if (!activeTimer || activeTimer.startedAt === null) return;
    const elapsed = Math.floor((Date.now() - activeTimer.startedAt) / 1000);
    const remaining = Math.max(0, activeTimer.durationSec - elapsed);
    const updated: ActiveFocusTimerState = {
      ...activeTimer,
      startedAt: null,
      pausedRemainingSec: remaining,
    };
    await db.activeTimer.put(updated);
    audioEngine.stop();
    set({ activeTimer: updated });
  },

  resetFocus: async () => {
    const { activeTimer, clockOverride } = get();
    if (!activeTimer) return;
    const durationSec = clockOverride.fastFocusSeconds ?? activeTimer.plannedMinutes * 60;
    const updated: ActiveFocusTimerState = {
      ...activeTimer,
      startedAt: null,
      durationSec,
      pausedRemainingSec: durationSec,
      interruptionsCount: 0,
    };
    await db.activeTimer.put(updated);
    audioEngine.stop();
    set({ activeTimer: updated });
  },

  completeFocusBlock: async (completedEarly = false) => {
    const { activeTimer, user, microTasks, clockOverride } = get();
    if (!activeTimer || !user) return;
    audioEngine.stop();

    if (activeTimer.mode === 'break') {
      const nextDur = clockOverride.fastFocusSeconds ?? 25 * 60;
      const resetBreak: ActiveFocusTimerState = {
        ...activeTimer,
        mode: 'focus',
        plannedMinutes: 25,
        durationSec: nextDur,
        startedAt: null,
        pausedRemainingSec: nextDur,
      };
      await db.activeTimer.put(resetBreak);
      set({ activeTimer: resetBreak });
      sendLocalNotification('Pausa terminada', '¿Listo para el siguiente bloque de enfoque?');
      return;
    }

    const elapsedSec =
      activeTimer.startedAt !== null
        ? Math.floor((Date.now() - activeTimer.startedAt) / 1000)
        : activeTimer.durationSec - (activeTimer.pausedRemainingSec ?? 0);

    const eligibleForXp =
      !completedEarly ||
      clockOverride.fastFocusSeconds !== null ||
      elapsedSec >= activeTimer.durationSec * 0.5;
    const earnedXp = eligibleForXp ? XP_REWARDS.FOCUS_BLOCK : 0;

    const actualMinutes = completedEarly
      ? Math.max(1, Math.round(elapsedSec / 60))
      : activeTimer.plannedMinutes;

    const session: FocusSession = {
      id: `fs_${Date.now().toString(36)}`,
      userId: user.id,
      microTaskId: activeTimer.microTaskId,
      plannedMinutes: activeTimer.plannedMinutes,
      actualMinutes,
      completed: true,
      exitInterruptionsCount: activeTimer.interruptionsCount,
      ambientSound: activeTimer.ambientSound,
      startedAt: new Date(Date.now() - actualMinutes * 60000).toISOString(),
      endedAt: new Date().toISOString(),
    };
    await db.focusSessions.put(session);

    const today = getTodayKey();
    const allSessions = await db.focusSessions.where('userId').equals(user.id).toArray();
    const streakUpdate = evaluateDailyStreakProgress({
      user,
      todayKey: today,
      microTasks,
      focusSessions: allSessions,
      respectedSleep: true,
    });

    await awardXpAndEvaluateBadges(user.id, earnedXp, streakUpdate);
    await enqueueOfflineMutation(user.id, 'focusSession', 'create', { ...session });

    const nextDuration = clockOverride.fastFocusSeconds ?? activeTimer.plannedMinutes * 60;
    const linkedId = activeTimer.microTaskId;
    const resetTimer: ActiveFocusTimerState = {
      ...activeTimer,
      startedAt: null,
      durationSec: nextDuration,
      pausedRemainingSec: nextDuration,
      interruptionsCount: 0,
    };
    await db.activeTimer.put(resetTimer);

    const refreshed = await reloadUserStateFromDb(user.id);
    set({
      ...refreshed,
      showCompleteModal: true,
      lastCompletedXp: earnedXp,
      lastCompletedTaskId: linkedId,
    });
    void get().syncWithBackend();
    if (earnedXp > 0) {
      sendLocalNotification('¡Bloque Focus completado!', `+${earnedXp} XP ganados. Tu racha está protegida.`);
    }
  },

  discardFocusBlock: async () => {
    const { activeTimer, clockOverride } = get();
    if (!activeTimer) return;
    audioEngine.stop();
    const dur = clockOverride.fastFocusSeconds ?? activeTimer.plannedMinutes * 60;
    const resetTimer: ActiveFocusTimerState = {
      ...activeTimer,
      startedAt: null,
      durationSec: dur,
      pausedRemainingSec: dur,
      interruptionsCount: 0,
    };
    await db.activeTimer.put(resetTimer);
    const pendingTab = get().pendingNavigationTab;
    set({
      activeTimer: resetTimer,
      showShieldModal: false,
      pendingNavigationTab: null,
      activeTab: pendingTab ?? 'dashboard',
    });
  },

  pauseFocusAndGoHome: async () => {
    await get().pauseFocus();
    const targetTab = get().pendingNavigationTab ?? 'dashboard';
    set({ showShieldModal: false, pendingNavigationTab: null, activeTab: targetTab });
  },

  triggerShieldWarning: async (awaySeconds?: number) => {
    const { activeTimer } = get();
    if (!activeTimer || !activeTimer.shieldEnabled || activeTimer.startedAt === null) return;
    const updated: ActiveFocusTimerState = {
      ...activeTimer,
      interruptionsCount: activeTimer.interruptionsCount + 1,
    };
    await db.activeTimer.put(updated);
    set({
      activeTimer: updated,
      showShieldModal: true,
      lastAwaySeconds: awaySeconds ?? null,
    });
  },

  startRegenerativeBreak: async () => {
    const { activeTimer, clockOverride } = get();
    if (!activeTimer) return;
    const breakSec = clockOverride.fastFocusSeconds ?? 5 * 60;
    const updated: ActiveFocusTimerState = {
      ...activeTimer,
      mode: 'break',
      plannedMinutes: 5,
      durationSec: breakSec,
      startedAt: Date.now(),
      pausedRemainingSec: null,
      microTaskId: null,
      microTaskTitle: null,
    };
    await db.activeTimer.put(updated);
    set({ activeTimer: updated, showCompleteModal: false, activeTab: 'focus' });
  },

  extendFocusPlus25: async () => {
    const { activeTimer, clockOverride } = get();
    if (!activeTimer) return;
    const dur = clockOverride.fastFocusSeconds ?? 25 * 60;
    const idleTimer: ActiveFocusTimerState = {
      ...activeTimer,
      mode: 'focus',
      plannedMinutes: 25,
      durationSec: dur,
      startedAt: null,
      pausedRemainingSec: dur,
    };
    await db.activeTimer.put(idleTimer);
    set({ activeTimer: idleTimer, showCompleteModal: false, activeTab: 'focus' });
    await get().startOrResumeFocus(false, 25);
  },

  recordSleepCheckin: async (sleptHours) => {
    const { user, sleepLogs, microTasks, focusSessions } = get();
    if (!user) return;
    const today = getTodayKey();
    const existing = sleepLogs.find((s) => s.date === today);
    const respectedCurfew = sleptHours >= 7;

    if (existing) {
      await db.sleepLogs.update(existing.id, { sleptHours, respectedCurfew });
    } else {
      await db.sleepLogs.put({
        id: `sl_${user.id}_${today}`,
        userId: user.id,
        date: today,
        sleptHours,
        respectedCurfew,
        usedEmergency: false,
        emergencyMinutesUsed: 0,
        xpAwarded: sleptHours >= 7,
      });
    }

    const shouldAwardXp = sleptHours >= 7 && !existing?.xpAwarded;
    const streakUpdate = evaluateDailyStreakProgress({
      user,
      todayKey: today,
      microTasks,
      focusSessions,
      respectedSleep: sleptHours >= 6,
    });

    await awardXpAndEvaluateBadges(
      user.id,
      shouldAwardXp ? XP_REWARDS.SLEEP_HYGIENE : 0,
      streakUpdate
    );
    await enqueueOfflineMutation(user.id, 'sleepLog', 'create', { date: today, sleptHours });

    const refreshed = await reloadUserStateFromDb(user.id);
    set(refreshed);
    void get().syncWithBackend();
  },

  rescheduleTodayAndSleep: async () => {
    const { user, microTasks, focusSessions, sleepLogs, config, classBlocks } = get();
    if (!user) return;
    const today = getTodayKey();
    const tomorrow = addDaysYYYYMMDD(today, 1);

    const pendingTodayOrOverdue = microTasks.filter(
      (m) => m.scheduledDate <= today && m.status === 'pending'
    );

    const takenSlotsByDate = new Map<string, Array<{ start: number; end: number }>>();
    for (const mt of microTasks) {
      if (mt.status === 'pending' && mt.scheduledDate === tomorrow && mt.estimatedMinutes > 0) {
        const start = timeToMinutes(mt.scheduledSlot || '16:00');
        const arr = takenSlotsByDate.get(tomorrow) ?? [];
        arr.push({ start, end: start + mt.estimatedMinutes });
        takenSlotsByDate.set(tomorrow, arr);
      }
    }

    await db.transaction('rw', db.microTasks, async () => {
      for (const t of pendingTodayOrOverdue) {
        const slot =
          t.estimatedMinutes > 0 && config
            ? findFreeSlotForDay(tomorrow, t.estimatedMinutes, config, classBlocks, takenSlotsByDate)
            : '';
        await db.microTasks.update(t.id, {
          scheduledDate: tomorrow,
          scheduledSlot: slot,
        });
      }
    });

    const existingSleep = sleepLogs.find((s) => s.date === today);
    if (!existingSleep) {
      await db.sleepLogs.put({
        id: `sl_${user.id}_${today}`,
        userId: user.id,
        date: today,
        sleptHours: get().config?.sleepGoalHours ?? 7.5,
        respectedCurfew: true,
        usedEmergency: false,
        emergencyMinutesUsed: 0,
        xpAwarded: true,
      });
    } else {
      await db.sleepLogs.update(existingSleep.id, { respectedCurfew: true });
    }

    const updatedTasks = await db.microTasks.where('userId').equals(user.id).toArray();
    const streakUpdate = evaluateDailyStreakProgress({
      user,
      todayKey: today,
      microTasks: updatedTasks,
      focusSessions,
      respectedSleep: true,
    });
    const xpDelta = existingSleep?.xpAwarded ? 0 : XP_REWARDS.SLEEP_HYGIENE;
    await awardXpAndEvaluateBadges(user.id, xpDelta, streakUpdate);

    const refreshed = await reloadUserStateFromDb(user.id);
    writeCurfewDismissedDate(today);
    set({
      ...refreshed,
      showCurfewModal: false,
      curfewDismissedDate: today,
      curfewSnoozedUntilMs: null,
    });
    void get().syncWithBackend();
  },

  activateEmergencyMode: async () => {
    const { user, config, classBlocks, sleepLogs } = get();
    if (!user || !config) return { ok: false, error: 'Sin sesión activa.' };

    const today = getTodayKey();
    const tomorrow = addDaysYYYYMMDD(today, 1);
    const cap = computeSafeEmergencyCap(tomorrow, config, classBlocks);
    if (!cap.canUseEmergency) {
      return { ok: false, error: cap.reason ?? 'Cupo de emergencia agotado.' };
    }

    await db.wellnessConfigs.update(user.id, {
      emergencyUsedThisWeek: config.emergencyUsedThisWeek + 1,
    });

    const existingSleep = sleepLogs.find((s) => s.date === today);
    if (existingSleep) {
      await db.sleepLogs.update(existingSleep.id, {
        usedEmergency: true,
        emergencyMinutesUsed: cap.allowedMinutes,
      });
    } else {
      await db.sleepLogs.put({
        id: `sl_${user.id}_${today}`,
        userId: user.id,
        date: today,
        sleptHours: 6.5,
        respectedCurfew: true,
        usedEmergency: true,
        emergencyMinutesUsed: cap.allowedMinutes,
        xpAwarded: false,
      });
    }

    const refreshed = await reloadUserStateFromDb(user.id);
    writeCurfewDismissedDate(today);
    set({
      ...refreshed,
      showCurfewModal: false,
      curfewDismissedDate: today,
      curfewSnoozedUntilMs: null,
    });
    void get().syncWithBackend();
    return { ok: true };
  },

  updateWellnessConfig: async (partial) => {
    const { user } = get();
    if (!user) return;
    await db.wellnessConfigs.update(user.id, partial);
    await enqueueOfflineMutation(user.id, 'wellnessConfig', 'update', { ...partial });
    const refreshed = await reloadUserStateFromDb(user.id);
    set(refreshed);
    void get().syncWithBackend();
  },

  updateClockSim: async (partial) => {
    const next = setClockOverride(partial);
    const { activeTimer, config } = get();
    // If fastFocusSeconds changed and timer is idle, update its preview duration
    if ('fastFocusSeconds' in partial && activeTimer && activeTimer.startedAt === null) {
      const dur = next.fastFocusSeconds ?? activeTimer.plannedMinutes * 60;
      const updated = { ...activeTimer, durationSec: dur, pausedRemainingSec: dur };
      await db.activeTimer.put(updated);
      set({ activeTimer: updated });
    }
    const shouldShowCurfew =
      Boolean(config) &&
      isWithinNocturnalCurfewWindow(getCurrentHHmm(), config?.curfewAlertTime ?? '22:30');
    set({
      clockOverride: next,
      isOnline: next.simulateOffline ? false : typeof navigator !== 'undefined' ? navigator.onLine : true,
      showCurfewModal: shouldShowCurfew ? true : get().showCurfewModal,
      ...(shouldShowCurfew ? { curfewSnoozedUntilMs: null } : {}),
    });
  },

  loadDemoDataset: async () => {
    const { user } = get();
    if (!user) return;
    await loadBuapDemoDataset(user.id);
    const refreshed = await reloadUserStateFromDb(user.id);
    set({ ...refreshed, showDevTools: false, activeTab: 'dashboard' });
    void get().syncWithBackend();
  },

  resetAllLocalData: async () => {
    audioEngine.stop();
    setAuthToken(null);
    clearNewDeliveryDraftStorage();
    writeCurfewDismissedDate(null);
    await db.delete();
    await db.open();
    setClockOverride({ dayOffset: 0, timeHHmm: null, fastFocusSeconds: null, simulateOffline: false });
    set({
      user: null,
      config: null,
      subjects: [],
      classBlocks: [],
      deliveries: [],
      microTasks: [],
      focusSessions: [],
      sleepLogs: [],
      badgeUnlocks: [],
      activeTimer: null,
      pendingAiDraft: null,
      curfewDismissedDate: null,
      curfewSnoozedUntilMs: null,
      showCurfewModal: false,
      pendingSyncCount: 0,
      showDevTools: false,
      activeTab: 'dashboard',
      clockOverride: getClockOverride(),
    });
  },

  simulateSyncFlush: async () => {
    const { user } = get();
    if (!user) return;
    await db.syncQueue.where('synced').equals(0).modify({ synced: 1 });
    const pendingSyncCount = await db.syncQueue.where('synced').equals(0).count();
    set({ pendingSyncCount });
  },
}));
