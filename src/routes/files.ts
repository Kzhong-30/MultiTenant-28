import { Router, Request, Response } from 'express';
import multer from 'multer';
import fs from 'fs';
import path from 'path';
import prisma from '../lib/prisma';
import { authMiddleware, requireAdmin } from '../middleware/auth';
import { requireTenant } from '../middleware/tenant';
import { AppError } from '../middleware/errorHandler';
import { checkStorageQuota } from '../middleware/quota';
import { config } from '../config';

const router = Router();

const getTenantUploadDir = (tenantId: string): string => {
  return path.join(config.storage.uploadDir, tenantId);
};

const ensureTenantDir = (tenantId: string): string => {
  const tenantDir = getTenantUploadDir(tenantId);
  if (!fs.existsSync(tenantDir)) {
    fs.mkdirSync(tenantDir, { recursive: true });
  }
  return tenantDir;
};

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    if (!req.tenant) {
      return cb(new AppError('Tenant not found', 404), '');
    }
    try {
      const tenantDir = ensureTenantDir(req.tenant.id);
      cb(null, tenantDir);
    } catch (error) {
      cb(error as Error, '');
    }
  },
  filename: (req, file, cb) => {
    const safeFilename = `${Date.now()}_${path.basename(file.originalname)}`;
    cb(null, safeFilename);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: config.storage.maxFileSizeBytes,
  },
});

router.post(
  '/upload',
  authMiddleware,
  requireTenant,
  upload.single('file'),
  async (req: Request, res: Response, next) => {
    try {
      if (!req.tenant) {
        throw new AppError('Tenant not found', 404);
      }

      if (!req.file) {
        throw new AppError('No file uploaded', 400);
      }

      const hasStorageQuota = await checkStorageQuota(req.file.size, req.tenant.id);
      if (!hasStorageQuota) {
        fs.unlinkSync(req.file.path);
        throw new AppError('Storage quota exceeded. Please upgrade your plan.', 403);
      }

      const file = await prisma.storageFile.create({
        data: {
          tenantId: req.tenant.id,
          name: req.file.originalname,
          path: req.file.filename,
          sizeBytes: req.file.size,
          mimeType: req.file.mimetype || 'application/octet-stream',
        },
      });

      res.status(201).json({
        id: file.id,
        name: file.name,
        sizeBytes: file.sizeBytes,
        mimeType: file.mimeType,
        createdAt: file.createdAt,
      });
    } catch (error) {
      next(error);
    }
  }
);

router.get(
  '/',
  authMiddleware,
  requireTenant,
  async (req: Request, res: Response, next) => {
    try {
      const files = await prisma.storageFile.findMany({
        where: { tenantId: req.tenant!.id },
        select: { id: true, name: true, sizeBytes: true, mimeType: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
      });

      res.json(files);
    } catch (error) {
      next(error);
    }
  }
);

router.get(
  '/:id',
  authMiddleware,
  requireTenant,
  async (req: Request, res: Response, next) => {
    try {
      const file = await prisma.storageFile.findUnique({
        where: {
          id: req.params.id,
        },
      });

      if (!file) {
        throw new AppError('File not found', 404);
      }

      const tenantDir = getTenantUploadDir(file.tenantId);
      const filePath = path.join(tenantDir, file.path);
      if (!fs.existsSync(filePath)) {
        throw new AppError('File content not found', 404);
      }

      const fileStream = fs.createReadStream(filePath);
      res.setHeader('Content-Type', file.mimeType);
      res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(file.name)}`);
      fileStream.pipe(res);
    } catch (error) {
      next(error);
    }
  }
);

router.delete(
  '/:id',
  authMiddleware,
  requireTenant,
  requireAdmin,
  async (req: Request, res: Response, next) => {
    try {
      const file = await prisma.storageFile.findUnique({
        where: {
          id: req.params.id,
        },
      });

      if (!file) {
        throw new AppError('File not found', 404);
      }

      const tenantDir = getTenantUploadDir(file.tenantId);
      const filePath = path.join(tenantDir, file.path);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }

      await prisma.storageFile.delete({
        where: { id: file.id },
      });

      res.json({ message: 'File deleted successfully' });
    } catch (error) {
      next(error);
    }
  }
);

export default router;
