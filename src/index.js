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
log.info(bot.notifier.groupId() ? `Notifikasi tim ke grup ${bot.notifier.groupId()}` : 'Notifikasi tim ke chat pribadi petugas. Ketik /pasanggrup di grup IT untuk memakai grup.');

setInterval(() => bot.runReminders().catch((e) => log.error(`Pengingat gagal: ${e.message}`)), 60_000);

const shutdown = async () => {
  log.info('Berhenti. Mengirim sisa notifikasi...');
  await Promise.race([bot.notifier.flush().then(() => outbox.flush()), new Promise((r) => setTimeout(r, 15000))]);
  gateway.stop?.();
  db.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
