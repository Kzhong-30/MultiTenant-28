import app from './app';
import { initRedis } from './middleware/rateLimit';

const PORT = process.env.PORT || 3001;

async function startServer() {
  await initRedis();
  app.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
    console.log(`Health check: http://localhost:${PORT}/health`);
  });
}

startServer();
