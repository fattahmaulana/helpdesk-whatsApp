import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { createBot } from './core/bot.js';
import { createOutbox } from './core/outbox.js';
import { createConsoleGateway } from './gateway/console.js';
import { createBaileysGateway } from './gateway/baileys.js';

const log = {
  info: (m) => console.log(`[${new Date().toISOString()}] ${m}`),
  warn: (m) => console.warn(`[${new Date().toISOString()}] WARN ${m}`),
  error: (m) => console.error(`[${new Date().toISOString()}] ERROR ${m}`),
};

const config = loadConfig();
const db = openDb(config.dbPath);

async function alert(message) {
  log.error(message);
  if (!config.alertUrl) return;
  try {
    await fetch(config.alertUrl, { method: 'POST', body: `Bot tiket RSDI: ${message}` });
  } catch (e) {
    log.error(`Gagal kirim peringatan: ${e.message}`);
  }
}

const gateway =
  config.gateway === 'console'
    ? createConsoleGateway({ log })
    : createBaileysGateway({
        authDir: config.authDir,
        log,
        onFatal: async (msg) => {
          await alert(msg);
          process.exit(1);
        },
      });

const outbox = createOutbox(gateway, { delayMs: config.gateway === 'console' ? 0 : config.sendDelayMs, log });
const bot = createBot({ db, outbox, config, log });

if (!config.adminPhones.length) log.warn('ADMIN_PHONES kosong. Isi di .env agar ada admin pertama.');

await gateway.start((msg) => bot.handle(msg));

setInterval(() => bot.runReminders().catch((e) => log.error(`Pengingat gagal: ${e.message}`)), 60_000);

const shutdown = () => {
  log.info('Berhenti.');
  gateway.stop?.();
  db.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
