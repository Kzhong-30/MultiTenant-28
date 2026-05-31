import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import prisma from '../lib/prisma';
import { signToken } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';
import { config } from '../config';
import { loginRateLimit, incrementLoginAttempt, resetLoginAttempt } from '../middleware/rateLimit';

const router = Router();

const loginSchema = z.object({
  subdomain: z.string().min(1),
  email: z.string().email(),
  password: z.string().min(6),
});

router.post('/login', loginRateLimit, async (req: Request, res: Response, next) => {
  try {
    const body = loginSchema.parse(req.body);

    const tenant = await prisma.tenant.findUnique({
      where: { subdomain: body.subdomain },
    });

    if (!tenant) {
      await incrementLoginAttempt((req as any).loginAttemptKey);
      throw new AppError('Invalid credentials', 401);
    }

    const user = await prisma.user.findUnique({
      where: {
        tenantId_email: {
          tenantId: tenant.id,
          email: body.email,
        },
      },
    });

    if (!user) {
      await incrementLoginAttempt((req as any).loginAttemptKey);
      throw new AppError('Invalid credentials', 401);
    }

    const isPasswordValid = await bcrypt.compare(body.password, user.password);
    if (!isPasswordValid) {
      await incrementLoginAttempt((req as any).loginAttemptKey);
      throw new AppError('Invalid credentials', 401);
    }

    await resetLoginAttempt((req as any).loginAttemptKey);

    const token = signToken({
      userId: user.id,
      tenantId: user.tenantId,
      email: user.email,
      role: user.role,
    });

    res.json({
      token,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        tenantId: user.tenantId,
      },
      tenant: {
        id: tenant.id,
        name: tenant.name,
        subdomain: tenant.subdomain,
        plan: tenant.plan,
      },
    });
  } catch (error) {
    next(error);
  }
});

router.get('/me', async (req: Request, res: Response, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader) {
    throw new AppError('Not authenticated', 401);
  }

  const [, token] = authHeader.split(' ');
  if (!token) {
    throw new AppError('Not authenticated', 401);
  }

  try {
    const jwt = require('jsonwebtoken');
    const payload = jwt.verify(token, config.jwtSecret);

    const user = await prisma.user.findUnique({
      where: { id: payload.userId },
      select: { id: true, email: true, role: true, tenantId: true },
    });

    if (!user) {
      throw new AppError('User not found', 401);
    }

    const tenant = await prisma.tenant.findUnique({
      where: { id: user.tenantId },
      select: { id: true, name: true, subdomain: true, plan: true },
    });

    res.json({ user, tenant });
  } catch (error) {
    next(new AppError('Invalid token', 401));
  }
});

export default router;
