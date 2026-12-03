import type { NextFunction, Request, Response } from 'express';

interface RateLimiterOptions {
  windowMs: number;
  max: number;
  message: string;
  keyGenerator?: (req: Request) => string;
}

/**
 * Lightweight zero-dependency sliding-window in-memory rate limiter
 * with periodic pruning to bound memory on small instances (e.g. Render 512MB).
 */
export function createRateLimiter(options: RateLimiterOptions) {
  const hits = new Map<string, number[]>();
  const { windowMs, max, message, keyGenerator } = options;

  const cleanupInterval = setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [key, timestamps] of hits.entries()) {
      const active = timestamps.filter((t) => t > cutoff);
      if (active.length === 0) {
        hits.delete(key);
      } else {
        hits.set(key, active);
      }
    }
  }, Math.min(windowMs, 5 * 60 * 1000));
  cleanupInterval.unref?.();

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const cutoff = now - windowMs;
    const key = keyGenerator ? keyGenerator(req) : req.ip || 'unknown';
    const existing = (hits.get(key) ?? []).filter((t) => t > cutoff);

    if (existing.length >= max) {
      const oldest = existing[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({ error: message });
      return;
    }

    existing.push(now);
    hits.set(key, existing);
    next();
  };
}

/**
 * In-process concurrency semaphore for CPU/RAM-heavy tasks (e.g., Tesseract OCR).
 */
export function createConcurrencyLimiter(maxConcurrent: number) {
  let active = 0;

  return {
    tryAcquire(): boolean {
      if (active >= maxConcurrent) return false;
      active += 1;
      return true;
    },
    release(): void {
      active = Math.max(0, active - 1);
    },
  };
}
