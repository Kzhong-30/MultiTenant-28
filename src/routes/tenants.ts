import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import prisma from '../lib/prisma';
import { authMiddleware, requireAdmin } from '../middleware/auth';
import { requireTenant } from '../middleware/tenant';
import { AppError } from '../middleware/errorHandler';
import { checkUserQuota, getQuotaUsage } from '../middleware/quota';

const router = Router();

const createTenantSchema = z.object({
  name: z.string().min(1),
  subdomain: z.string().min(1).regex(/^[a-z0-9-]+$/),
  adminEmail: z.string().email(),
  adminPassword: z.string().min(6),
});

const getDefaultQuota = (plan: 'free' | 'pro' | 'enterprise') => {
  const quotas = {
    free: {
      maxUsers: 5,
      maxStorageMB: 100,
      maxApiCallsPerDay: 1000,
    },
    pro: {
      maxUsers: 25,
      maxStorageMB: 1000,
      maxApiCallsPerDay: 10000,
    },
    enterprise: {
      maxUsers: 100,
      maxStorageMB: 10000,
      maxApiCallsPerDay: 100000,
    },
  };
  return quotas[plan];
};

const getPlanPrice = (plan: string): number => {
  const prices: Record<string, number> = {
    pro: 29.99,
    enterprise: 99.99,
  };
  return prices[plan] || 0;
};

const simulatePayment = async (
  amount: number,
  plan: string
): Promise<{ success: boolean; transactionId: string; failureReason?: string }> => {
  return new Promise((resolve) => {
    setTimeout(() => {
      const success = Math.random() > 0.1;
      const transactionId = `txn_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

      if (success) {
        resolve({ success: true, transactionId });
      } else {
        resolve({
          success: false,
          transactionId,
          failureReason: 'Payment declined - insufficient funds',
        });
      }
    }, 1000 + Math.random() * 2000);
  });
};

router.post('/', async (req: Request, res: Response, next) => {
  try {
    const body = createTenantSchema.parse(req.body);

    const existingTenant = await prisma.tenant.findUnique({
      where: { subdomain: body.subdomain },
    });

    if (existingTenant) {
      throw new AppError('Subdomain already taken', 400);
    }

    const hashedPassword = await bcrypt.hash(body.adminPassword, 10);

    const tenant = await prisma.$transaction(async (tx) => {
      const newTenant = await tx.tenant.create({
        data: {
          name: body.name,
          subdomain: body.subdomain,
          plan: 'free',
          quota: JSON.stringify(getDefaultQuota('free')),
        },
      });

      await tx.user.create({
        data: {
          tenantId: newTenant.id,
          email: body.adminEmail,
          password: hashedPassword,
          role: 'admin',
        },
      });

      return newTenant;
    });

    res.status(201).json({
      id: tenant.id,
      name: tenant.name,
      subdomain: tenant.subdomain,
      plan: tenant.plan,
      quota: JSON.parse(tenant.quota),
    });
  } catch (error) {
    next(error);
  }
});

router.get(
  '/:id/quota',
  authMiddleware,
  requireTenant,
  requireAdmin,
  async (req: Request, res: Response, next) => {
    try {
      const { id } = req.params;

      if (req.tenant?.id !== id) {
        throw new AppError('Cannot access other tenant quota', 403);
      }

      const quotaInfo = await getQuotaUsage(id);
      if (!quotaInfo) {
        throw new AppError('Tenant not found', 404);
      }

      res.json({
        plan: quotaInfo.plan,
        quota: quotaInfo.quota,
        usage: quotaInfo.usage,
      });
    } catch (error) {
      next(error);
    }
  }
);

const upgradeSchema = z.object({
  plan: z.enum(['pro', 'enterprise'] as const),
});

router.post(
  '/:id/upgrade',
  authMiddleware,
  requireTenant,
  requireAdmin,
  async (req: Request, res: Response, next) => {
    try {
      const { id } = req.params;
      const body = upgradeSchema.parse(req.body);

      if (req.tenant?.id !== id) {
        throw new AppError('Cannot upgrade other tenant', 403);
      }

      const currentTenant = await prisma.tenant.findUnique({
        where: { id },
      });

      if (!currentTenant) {
        throw new AppError('Tenant not found', 404);
      }

      if (currentTenant.plan === body.plan) {
        throw new AppError(`Tenant is already on ${body.plan} plan`, 400);
      }

      const amount = getPlanPrice(body.plan);
      const paymentResult = await simulatePayment(amount, body.plan);

      if (!paymentResult.success) {
        await prisma.paymentRecord.create({
          data: {
            tenantId: id,
            amount,
            plan: body.plan,
            status: 'failed',
            transactionId: paymentResult.transactionId,
            failureReason: paymentResult.failureReason,
          },
        });

        throw new AppError(
          `Payment failed: ${paymentResult.failureReason}`,
          402
        );
      }

      const tenant = await prisma.$transaction(async (tx) => {
        await tx.paymentRecord.create({
          data: {
            tenantId: id,
            amount,
            plan: body.plan,
            status: 'succeeded',
            transactionId: paymentResult.transactionId,
            paidAt: new Date(),
          },
        });

        return tx.tenant.update({
          where: { id },
          data: {
            plan: body.plan,
            quota: JSON.stringify(getDefaultQuota(body.plan)),
          },
        });
      });

      res.json({
        id: tenant.id,
        name: tenant.name,
        plan: tenant.plan,
        quota: JSON.parse(tenant.quota),
        amount,
        transactionId: paymentResult.transactionId,
        message: 'Subscription upgraded successfully',
      });
    } catch (error) {
      next(error);
    }
  }
);

const createUserSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  role: z.enum(['member', 'admin']).default('member'),
});

router.post(
  '/:id/users',
  authMiddleware,
  requireTenant,
  requireAdmin,
  checkUserQuota,
  async (req: Request, res: Response, next) => {
    try {
      const { id } = req.params;

      if (req.tenant?.id !== id) {
        throw new AppError('Cannot create user for other tenant', 403);
      }

      const body = createUserSchema.parse(req.body);

      const hashedPassword = await bcrypt.hash(body.password, 10);

      const user = await prisma.user.create({
        data: {
          tenantId: id,
          email: body.email,
          password: hashedPassword,
          role: body.role,
        },
        select: { id: true, email: true, role: true, createdAt: true },
      });

      res.status(201).json(user);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return next(new AppError('Validation failed', 400));
      }
      next(error);
    }
  }
);

export default router;
