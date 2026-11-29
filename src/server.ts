// =============================================================================
// GTV Media Sales — Point d'entrée du serveur Express
// =============================================================================

import 'dotenv/config';
import express from 'express';
import { Pool } from 'pg';
import { buildRouter } from './api/routes';
import { errorHandler } from './api/middleware/errorHandler';\nimport { NotificationService } from './api/services/NotificationService';

const app = express();
app.use(express.json({ limit: '12mb' }));

// Pool de connexions PostgreSQL — configuré via variables d'environnement
const db = new Pool({
  host:     process.env.DB_HOST     || 'localhost',
  port:     Number(process.env.DB_PORT) || 5432,
  database: process.env.DB_NAME     || 'gtv_media_sales',
  user:     process.env.DB_USER,      // [À CONFIGURER]
  password: process.env.DB_PASSWORD,  // [À CONFIGURER]
});

app.use('/api', buildRouter(db));

// Le errorHandler DOIT être le dernier middleware (signature à 4 paramètres)
app.use(errorHandler);\n\n// Notification outbox: internal inbox is immediate; email delivery is retried by queue state.\nconst notificationService = new NotificationService(db);\nconst dispatchNotifications = () => notificationService.dispatchPending().catch((error) => console.error('Notification dispatch failed:', error));\nconst scheduleNotifications = () => notificationService.scheduleReminders().catch((error) => console.error('Notification scheduling failed:', error));\nvoid dispatchNotifications();\nvoid scheduleNotifications();\nsetInterval(dispatchNotifications, 30_000).unref();\nsetInterval(scheduleNotifications, 60 * 60_000).unref();

const PORT = process.env.PORT || 3000;
app.listen(Number(PORT), '0.0.0.0', () => console.log(`GTV Media Sales API - port ${PORT} - OK`));

export { app };
