import { Request, Response, NextFunction } from 'express';
import { createClient } from 'redis';
import { config } from '../config';

const RATE_LIMIT_PREFIX = 'rate_limit:';
const LOGIN_ATTEMPT_PREFIX = 'login_attempt:';

let redisClient: ReturnType<typeof createClient> | null = null;
let useMemoryFallback = false;

const rateLimitFallback = new Map<string, { count: number; resetTime: number }>();
const loginAttemptFallback = new Map<string, { count: number; resetTime: number }>();

export const initRedis = async () => {
  if (config.redis.enabled) {
    try {
      redisClient = createClient({
        url: config.redis.url,
      });
      redisClient.on('error', (err) => {
        console.error('Redis Client Error, falling back to memory storage:', err);
        useMemoryFallback = true;
      });
      await redisClient.connect();
      console.log('Redis connected for rate limiting');
    } catch (error) {
      console.error('Failed to connect to Redis, falling back to memory storage:', error);
      useMemoryFallback = true;
    }
  } else {
    useMemoryFallback = true;
  }
};

const getRateLimitKey = (key: string): string => `${RATE_LIMIT_PREFIX}${key}`;
const getLoginAttemptKey = (key: string): string => `${LOGIN_ATTEMPT_PREFIX}${key}`;

export const rateLimit = async (req: Request, res: Response, next: NextFunction) => {
  const key = req.tenant?.id || req.ip || 'unknown';
  const plan = req.tenant?.plan || 'free';
  const planKey = plan as keyof typeof config.rateLimit;
  const maxRequests = config.rateLimit[planKey].maxRequests || config.rateLimit.free.maxRequests;
  const windowMs = config.rateLimit[planKey].windowMs || config.rateLimit.free.windowMs;
  const windowSeconds = Math.floor(windowMs / 1000);

  let remaining: number;

  if (useMemoryFallback || !redisClient) {
    const now = Date.now();
    let entry = rateLimitFallback.get(key);
    if (!entry || now > entry.resetTime) {
      entry = { count: 1, resetTime: now + windowMs };
      remaining = maxRequests - 1;
    } else {
      entry.count++;
      remaining = Math.max(0, maxRequests - entry.count);
    }
    rateLimitFallback.set(key, entry);
  } else {
    const redisKey = getRateLimitKey(key);
    const count = await redisClient.incr(redisKey);
    if (count === 1) {
      await redisClient.expire(redisKey, windowSeconds);
    }
    remaining = Math.max(0, maxRequests - count);
  }

  res.setHeader('X-RateLimit-Limit', maxRequests);
  res.setHeader('X-RateLimit-Remaining', remaining);
  res.setHeader('X-RateLimit-Window', `${windowMs / 1000}s`);
  res.setHeader('X-RateLimit-Plan', plan);

  if (remaining <= 0) {
    return res.status(429).json({
      error: 'Too many requests',
      message: `Rate limit exceeded. Please try again in ${windowMs / 1000} seconds.`,
    });
  }

  next();
};

export const loginRateLimit = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  const key = `${req.ip || 'unknown'}:${req.body.email || 'unknown'}`;
  const windowMs = config.loginRateLimit.windowMs;
  const maxAttempts = config.loginRateLimit.maxAttempts;
  const windowSeconds = Math.floor(windowMs / 1000);

  let count = 0;

  if (useMemoryFallback || !redisClient) {
    const now = Date.now();
    let entry = loginAttemptFallback.get(key);
    if (!entry || now > entry.resetTime) {
      entry = { count: 0, resetTime: now + windowMs };
    }
    count = entry.count;
    loginAttemptFallback.set(key, entry);
  } else {
    const redisKey = getLoginAttemptKey(key);
    const current = await redisClient.get(redisKey);
    count = current ? parseInt(current, 10) : 0;
  }

  const remaining = Math.max(0, maxAttempts - count);

  res.setHeader('X-Login-RateLimit-Limit', maxAttempts);
  res.setHeader('X-Login-RateLimit-Remaining', remaining);

  if (count >= maxAttempts) {
    return res.status(429).json({
      error: 'Too many login attempts',
      message: 'Too many login attempts. Please try again later.',
    });
  }

  (req as any).loginAttemptKey = key;
  next();
};

export const incrementLoginAttempt = async (key: string) => {
  const windowMs = config.loginRateLimit.windowMs;
  const windowSeconds = Math.floor(windowMs / 1000);

  if (useMemoryFallback || !redisClient) {
    const now = Date.now();
    let entry = loginAttemptFallback.get(key);
    if (!entry || now > entry.resetTime) {
      entry = { count: 1, resetTime: now + windowMs };
    } else {
      entry.count++;
    }
    loginAttemptFallback.set(key, entry);
  } else {
    const redisKey = getLoginAttemptKey(key);
    const count = await redisClient.incr(redisKey);
    if (count === 1) {
      await redisClient.expire(redisKey, windowSeconds);
    }
  }
};

export const resetLoginAttempt = async (key: string) => {
  if (useMemoryFallback || !redisClient) {
    loginAttemptFallback.delete(key);
  } else {
    const redisKey = getLoginAttemptKey(key);
    await redisClient.del(redisKey);
  }
};
