import { PrismaClient } from '@prisma/client';
import { AsyncLocalStorage } from 'async_hooks';

const prisma = new PrismaClient();

export const tenantContext = new AsyncLocalStorage<string | null>();

prisma.$use(async (params, next) => {
  const tenantId = tenantContext.getStore();
  
  if (tenantId && params.model !== 'Tenant') {
    if (params.action === 'create') {
      params.args.data = {
        ...params.args.data,
        tenantId,
      };
    } else if (
      params.action === 'findUnique' ||
      params.action === 'findFirst' ||
      params.action === 'findMany' ||
      params.action === 'count' ||
      params.action === 'update' ||
      params.action === 'updateMany' ||
      params.action === 'delete' ||
      params.action === 'deleteMany' ||
      params.action === 'upsert' ||
      params.action === 'aggregate' ||
      params.action === 'groupBy'
    ) {
      params.args.where = {
        ...params.args.where,
        tenantId,
      };
    }
  }

  return next(params);
});

export default prisma;
