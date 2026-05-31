import { Request, Response, NextFunction } from 'express';
import prisma from '../lib/prisma';
import { AppError } from './errorHandler';

interface QuotaInfo {
  maxUsers: number;
  maxStorageMB: number;
  maxApiCallsPerDay: number;
}

export const getQuotaUsage = async (tenantId: string) => {
  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
    include: { _count: { select: { users: true } } },
  });

  if (!tenant) return null;

  const quota = JSON.parse(tenant.quota) as QuotaInfo;
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const [apiCallsToday, totalStorage] = await Promise.all([
    prisma.apiCallLog.count({
      where: {
        tenantId,
        createdAt: { gte: today },
      },
    }),
    prisma.storageFile.aggregate({
      where: { tenantId },
      _sum: { sizeBytes: true },
    }),
  ]);

  const usedStorageMB = totalStorage._sum.sizeBytes
    ? Math.round(totalStorage._sum.sizeBytes / (1024 * 1024))
    : 0;

  return {
    quota,
    usage: {
      users: {
        used: tenant._count.users,
        limit: quota.maxUsers,
        percentage: Math.round((tenant._count.users / quota.maxUsers) * 100),
      },
      storage: {
        usedMB: usedStorageMB,
        limitMB: quota.maxStorageMB,
        percentage: Math.round((usedStorageMB / quota.maxStorageMB) * 100),
      },
      apiCalls: {
        usedToday: apiCallsToday,
        limitPerDay: quota.maxApiCallsPerDay,
        percentage: Math.round((apiCallsToday / quota.maxApiCallsPerDay) * 100),
      },
    },
    plan: tenant.plan,
  };
};

export const checkUserQuota = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  if (!req.tenant) {
    return next(new AppError('Tenant not found', 400));
  }

  const usage = await getQuotaUsage(req.tenant.id);
  if (!usage) {
    return next(new AppError('Tenant not found', 404));
  }

  if (usage.usage.users.used >= usage.quota.maxUsers) {
    return next(
      new AppError(
        `User quota exceeded. Your plan allows ${usage.quota.maxUsers} users.`,
        403
      )
    );
  }

  next();
};

export const checkStorageQuota = async (
  fileSizeBytes: number,
  tenantId: string
): Promise<boolean> => {
  const usage = await getQuotaUsage(tenantId);
  if (!usage) return false;

  const additionalMB = fileSizeBytes / (1024 * 1024);
  return usage.usage.storage.usedMB + additionalMB <= usage.quota.maxStorageMB;
};

export const checkApiQuota = async (tenantId: string): Promise<boolean> => {
  const usage = await getQuotaUsage(tenantId);
  if (!usage) return false;
  return usage.usage.apiCalls.usedToday < usage.quota.maxApiCallsPerDay;
};

export const apiQuotaMiddleware = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  if (!req.tenant) {
    return next();
  }

  try {
    const hasQuota = await checkApiQuota(req.tenant.id);
    if (!hasQuota) {
      return res.status(429).json({
        error: 'API quota exceeded',
        message: 'Daily API call quota has been exceeded. Please upgrade your plan or try again tomorrow.',
      });
    }
    next();
  } catch (error) {
    next(error);
  }
};
