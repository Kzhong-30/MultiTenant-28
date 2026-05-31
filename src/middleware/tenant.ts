import { Request, Response, NextFunction } from 'express';
import prisma, { tenantContext } from '../lib/prisma';

declare global {
  namespace Express {
    interface Request {
      tenant?: {
        id: string;
        subdomain: string;
        plan: string;
      };
    }
  }
}

export const tenantMiddleware = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  let subdomain: string | null = null;
  let tenantId: string | null = null;

  const xTenantId = req.headers['x-tenant-id'] as string;
  if (xTenantId) {
    const tenant = await prisma.tenant.findUnique({
      where: { id: xTenantId },
      select: { id: true, subdomain: true, plan: true },
    });
    if (tenant) {
      req.tenant = tenant;
      tenantId = tenant.id;
    }
  }

  if (!tenantId) {
    const host = req.headers.host;
    if (host) {
      const parts = host.split('.');
      if (parts.length >= 3) {
        subdomain = parts[0];
      }
    }

    if (subdomain) {
      const tenant = await prisma.tenant.findUnique({
        where: { subdomain },
        select: { id: true, subdomain: true, plan: true },
      });
      if (tenant) {
        req.tenant = tenant;
        tenantId = tenant.id;
      }
    }
  }

  if (!tenantId && req.query.subdomain) {
    const tenant = await prisma.tenant.findUnique({
      where: { subdomain: req.query.subdomain as string },
      select: { id: true, subdomain: true, plan: true },
    });
    if (tenant) {
      req.tenant = tenant;
      tenantId = tenant.id;
    }
  }

  tenantContext.run(tenantId, () => {
    next();
  });
};

export const requireTenant = (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  if (!req.tenant) {
    return res.status(400).json({
      error: 'Tenant not found. Please provide a valid subdomain, X-Tenant-ID header, or ?subdomain= query parameter.',
    });
  }
  next();
};
