import { Request, Response, NextFunction } from 'express';
import prisma from '../lib/prisma';

export const requestLogger = (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  const start = Date.now();
  const originalSend = res.send;
  const originalJson = res.json;

  const logApiCall = async () => {
    const duration = Date.now() - start;
    if (req.tenant) {
      try {
        await prisma.apiCallLog.create({
          data: {
            tenantId: req.tenant.id,
            endpoint: req.path,
            method: req.method,
            status: res.statusCode,
            duration,
          },
        });
      } catch (error) {
        console.error('Failed to log API call:', error);
      }
    }
  };

  res.send = function (body) {
    logApiCall();
    return originalSend.call(this, body);
  };

  res.json = function (body) {
    logApiCall();
    return originalJson.call(this, body);
  };

  console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
  next();
};
