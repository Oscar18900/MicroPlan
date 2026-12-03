// Centralized clock supporting real time and DevTools simulation overrides
export interface ClockOverride {
  dayOffset: number;
  timeHHmm: string | null; // e.g. "22:30" or "17:00"
  fastFocusSeconds: number | null; // e.g. 10 to finish Focus in 10s during testing
  simulateOffline: boolean;
}

let currentOverride: ClockOverride = {
  dayOffset: 0,
  timeHHmm: null,
  fastFocusSeconds: null,
  simulateOffline: false,
};

export function setClockOverride(partial: Partial<ClockOverride>): ClockOverride {
  currentOverride = { ...currentOverride, ...partial };
  return currentOverride;
}

export function getClockOverride(): ClockOverride {
  return currentOverride;
}

export function getNowDate(): Date {
  const now = new Date();
  if (currentOverride.dayOffset !== 0) {
    now.setDate(now.getDate() + currentOverride.dayOffset);
  }
  if (currentOverride.timeHHmm) {
    const [hh, mm] = currentOverride.timeHHmm.split(':').map(Number);
    if (!Number.isNaN(hh) && !Number.isNaN(mm)) {
      now.setHours(hh, mm, 0, 0);
    }
  }
  return now;
}

export function formatDateYYYYMMDD(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getTodayKey(): string {
  return formatDateYYYYMMDD(getNowDate());
}

export function addDaysYYYYMMDD(baseYYYYMMDD: string, days: number): string {
  const [y, m, d] = baseYYYYMMDD.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + days);
  return formatDateYYYYMMDD(dt);
}

export function getCurrentHHmm(): string {
  const d = getNowDate();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function minutesToHHmm(mins: number): string {
  const normalized = ((mins % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatTime12h(hhmm: string): string {
  const [hRaw, m] = hhmm.split(':').map(Number);
  const suffix = hRaw >= 12 ? 'PM' : 'AM';
  const h12 = hRaw % 12 === 0 ? 12 : hRaw % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

export function getSpanishDayLabel(yyyyMmDd: string): string {
  const today = getTodayKey();
  if (yyyyMmDd === today) return 'Hoy';
  if (yyyyMmDd === addDaysYYYYMMDD(today, 1)) return 'Mañana';
  const [y, m, d] = yyyyMmDd.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString('es-MX', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
}

export function getWeekStartMonday(yyyyMmDd: string): string {
  const [y, m, d] = yyyyMmDd.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const day = dt.getDay(); // 0=Sun, 1=Mon
  const diff = day === 0 ? -6 : 1 - day;
  dt.setDate(dt.getDate() + diff);
  return formatDateYYYYMMDD(dt);
}

import type { ClassBlock, LeisureConflictInfo, UserWellnessConfig } from '../types/domain';

export const DAY_NAMES_FULL: Record<number, string> = {
  1: 'Lunes',
  2: 'Martes',
  3: 'Miércoles',
  4: 'Jueves',
  5: 'Viernes',
};

export function findClassOverlap(
  candidate: { dayOfWeek: number; startTime: string; endTime: string },
  existingBlocks: ClassBlock[],
  excludeBlockId?: string
): ClassBlock | null {
  const cStart = timeToMinutes(candidate.startTime);
  const cEnd = timeToMinutes(candidate.endTime);
  if (cEnd <= cStart) return null;

  for (const b of existingBlocks) {
    if (excludeBlockId && b.id === excludeBlockId) continue;
    if (b.dayOfWeek !== candidate.dayOfWeek) continue;
    const bStart = timeToMinutes(b.startTime);
    const bEnd = timeToMinutes(b.endTime);
    if (cStart < bEnd && cEnd > bStart) {
      return b;
    }
  }
  return null;
}

export function getJsDayOfWeek1to7(yyyyMmDd: string): number {
  const [y, m, d] = yyyyMmDd.split('-').map(Number);
  const day = new Date(y, m - 1, d).getDay();
  return day === 0 ? 7 : day; // 1=Mon..7=Sun
}

/**
 * Checks if starting a Pomodoro block now conflicts with today's Protected Leisure window.
 */
export function evaluateLeisureConflict(
  plannedMinutes: number,
  config: UserWellnessConfig | null
): LeisureConflictInfo | null {
  if (!config) return null;
  const todayDow = getJsDayOfWeek1to7(getTodayKey());
  if (!config.leisureDays.includes(todayDow)) return null;

  const nowMins = timeToMinutes(getCurrentHHmm());
  const startMins = timeToMinutes(config.leisureStart);
  const endMins = timeToMinutes(config.leisureEnd);
  if (endMins <= startMins) return null;

  if (nowMins >= startMins && nowMins < endMins) {
    return {
      type: 'during_leisure',
      leisureStart: config.leisureStart,
      leisureEnd: config.leisureEnd,
      minutesUntilLeisure: 0,
      rigidity: config.shieldRigidity,
    };
  }

  if (nowMins < startMins && nowMins + plannedMinutes > startMins) {
    return {
      type: 'overlaps_leisure',
      leisureStart: config.leisureStart,
      leisureEnd: config.leisureEnd,
      minutesUntilLeisure: startMins - nowMins,
      rigidity: config.shieldRigidity,
    };
  }

  return null;
}

export function resolveFocusMinutes(estimatedMinutes: number): 25 | 45 | 50 {
  if (estimatedMinutes >= 50) return 50;
  if (estimatedMinutes >= 45) return 45;
  return 25;
}

const SHORT_DAY_LABELS: Record<number, string> = {
  1: 'Lun',
  2: 'Mar',
  3: 'Mié',
  4: 'Jue',
  5: 'Vie',
  6: 'Sáb',
  7: 'Dom',
};

export function formatLeisureDaysSummary(days: number[]): string {
  const sorted = Array.from(new Set(days))
    .filter((d) => d >= 1 && d <= 7)
    .sort((a, b) => a - b);
  if (sorted.length === 0) return 'Sin días';
  if (sorted.length === 7) return 'Lun–Dom';
  if (
    sorted.length === 5 &&
    sorted[0] === 1 &&
    sorted[1] === 2 &&
    sorted[2] === 3 &&
    sorted[3] === 4 &&
    sorted[4] === 5
  ) {
    return 'Lun–Vie';
  }
  if (sorted.length === 2 && sorted[0] === 6 && sorted[1] === 7) {
    return 'Sáb–Dom';
  }
  return sorted.map((d) => SHORT_DAY_LABELS[d] ?? String(d)).join(', ');
}

export function isWithinNocturnalCurfewWindow(nowHHmm: string, curfewAlertTime: string): boolean {
  const nowMins = timeToMinutes(nowHHmm);
  const curfewMins = timeToMinutes(curfewAlertTime);

  // If curfew is configured during evening/night (>= 18:00), handle midnight wrap until 04:30
  if (curfewMins >= 18 * 60) {
    const nowNorm = nowMins < 270 ? nowMins + 1440 : nowMins;
    return nowNorm >= curfewMins && nowNorm < 1440 + 270;
  }

  return nowMins >= curfewMins;
}

export function validateSleepTimes(curfewAlertTime: string, bedtimeLimitTime: string): string | null {
  const curfewMins = timeToMinutes(curfewAlertTime);
  const bedtimeMins = timeToMinutes(bedtimeLimitTime);
  const curfewNorm = curfewMins < 360 ? curfewMins + 1440 : curfewMins;
  const bedtimeNorm = bedtimeMins < 360 ? bedtimeMins + 1440 : bedtimeMins;

  if (bedtimeNorm < curfewNorm) {
    return 'La hora límite para dormir debe ser igual o posterior a la alerta nocturna.';
  }
  return null;
}

export function validateLeisureWindow(start: string, end: string, days: number[]): string | null {
  if (days.length === 0) {
    return 'Selecciona al menos un día para tu Ocio Protegido.';
  }
  const startMins = timeToMinutes(start);
  const endMins = timeToMinutes(end);
  if (endMins <= startMins) {
    return 'La hora de fin del ocio debe ser posterior a la hora de inicio.';
  }
  const duration = endMins - startMins;
  if (duration < 30) {
    return 'El bloque de Ocio Protegido debe durar al menos 30 minutos.';
  }
  if (duration > 240) {
    return 'El bloque de Ocio Protegido no debe superar 4 horas seguidas.';
  }
  return null;
}
