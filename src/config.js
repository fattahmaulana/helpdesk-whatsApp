import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const readJson = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, 'config', name), 'utf8'));
const readJsonOptional = (name, fallback) => {
  try {
    return readJson(name);
  } catch (e) {
    if (e.code === 'ENOENT') return fallback;
    throw e;
  }
};
const num = (v, d) => (v !== undefined && v !== '' && !Number.isNaN(Number(v)) ? Number(v) : d);
const abs = (p) => (path.isAbsolute(p) ? p : path.join(ROOT, p));

export function loadConfig(env = process.env) {
  const units = readJson('units.json');
  const devices = readJsonOptional('devices.json', []);
  const known = new Set(units.map((u) => u.name));
  for (const d of devices) {
    if (!d.code || !known.has(d.unit)) {
      console.warn(`[config] perangkat "${d.code}" punya unit "${d.unit}" yang tidak ada di config/units.json`);
    }
  }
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
    heartbeatUrl: env.HEARTBEAT_URL || '',
    heartbeatMinutes: num(env.HEARTBEAT_MINUTES, 5),
    disconnectAlertMinutes: num(env.DISCONNECT_ALERT_MINUTES, 3),
    contactName: env.CONTACT_NAME || 'IT RSDI Kendal',
    batchSeconds: num(env.BATCH_SECONDS, 20),
    urgentDm: (env.URGENT_DM ?? '1') !== '0',
    units,
    devices,
    categories: readJson('categories.json'),
    keywords: readJson('keywords.json'),
  };
}
