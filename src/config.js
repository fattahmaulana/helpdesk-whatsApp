import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const readJson = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, 'config', name), 'utf8'));
const num = (v, d) => (v !== undefined && v !== '' && !Number.isNaN(Number(v)) ? Number(v) : d);
const abs = (p) => (path.isAbsolute(p) ? p : path.join(ROOT, p));

export function loadConfig(env = process.env) {
  return {
    gateway: env.GATEWAY || 'baileys',
    adminPhones: (env.ADMIN_PHONES || '').split(',').map((s) => s.trim()).filter(Boolean),
    tz: env.TZ || 'Asia/Jakarta',
    dbPath: env.DB_PATH === ':memory:' ? ':memory:' : abs(env.DB_PATH || 'data/tiket.db'),
    authDir: abs(env.AUTH_DIR || 'data/auth'),
    mediaDir: abs(env.MEDIA_DIR || 'data/media'),
    reminderMinutes: num(env.REMINDER_MINUTES, 10),
    escalateMinutes: num(env.ESCALATE_MINUTES, 30),
    sendDelayMs: num(env.SEND_DELAY_MS, 1500),
    maxMsgPerMinute: num(env.MAX_MSG_PER_MINUTE, 15),
    sessionTtlMinutes: num(env.SESSION_TTL_MINUTES, 15),
    alertUrl: env.ALERT_URL || '',
    batchSeconds: num(env.BATCH_SECONDS, 20),
    urgentDm: (env.URGENT_DM ?? '1') !== '0',
    units: readJson('units.json'),
    categories: readJson('categories.json'),
    keywords: readJson('keywords.json'),
  };
}
