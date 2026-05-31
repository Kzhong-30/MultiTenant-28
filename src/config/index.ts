export const config = {
  jwtSecret: process.env.JWT_SECRET || 'your-secret-key-change-in-production',
  jwtExpiresIn: '7d',
  rateLimit: {
    free: { windowMs: 60000, maxRequests: 50 },
    pro: { windowMs: 60000, maxRequests: 200 },
    enterprise: { windowMs: 60000, maxRequests: 1000 },
    default: { windowMs: 60000, maxRequests: 100 },
  },
  loginRateLimit: {
    windowMs: 15 * 60 * 1000,
    maxAttempts: 10,
  },
  storage: {
    uploadDir: './uploads',
    maxFileSizeBytes: 10 * 1024 * 1024,
  },
  redis: {
    enabled: process.env.REDIS_ENABLED === 'true',
    url: process.env.REDIS_URL || 'redis://localhost:6379',
  },
};
