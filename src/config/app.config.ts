import { registerAs } from '@nestjs/config';

export default registerAs('app', () => {
  const nodeEnv = process.env.NODE_ENV ?? 'development';
  return {
  nodeEnv,
  port: parseInt(process.env.PORT ?? '3000', 10),
  apiPrefix: process.env.API_PREFIX ?? 'api',
  corsOrigin: process.env.CORS_ORIGIN ?? '*',
  /** Public frontend URL; used to build invitation and share links. */
  appUrl: process.env.APP_URL ?? 'http://localhost:5173',
  };
});
