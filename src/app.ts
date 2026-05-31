import express from 'express';
import cors from 'cors';
import { tenantMiddleware } from './middleware/tenant';
import { requestLogger } from './middleware/logger';
import { rateLimit } from './middleware/rateLimit';
import { apiQuotaMiddleware } from './middleware/quota';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import tenantsRouter from './routes/tenants';
import authRouter from './routes/auth';
import filesRouter from './routes/files';

const app = express();

app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(tenantMiddleware);
app.use(requestLogger);
app.use(rateLimit);

app.get('/health', (req, res) => {
  res.json({ status: 'ok', tenant: req.tenant?.subdomain || null });
});

app.use('/auth', authRouter);
app.use(apiQuotaMiddleware);
app.use('/tenants', tenantsRouter);
app.use('/files', filesRouter);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
