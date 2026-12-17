import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { createBot } from './core/bot.js';
import { createOutbox } from './core/outbox.js';
import { createConsoleGateway } from './gateway/console.js';
import { createBaileysGateway } from './gateway/baileys.js';
import { createMonitor } from './core/monitor.js';

const log = {
  info: (m) => console.log(`[${new Date().toISOString()}] ${m}`),
  warn: (m) => console.warn(`[${new Date().toISOString()}] WARN ${m}`),
  error: (m) => console.error(`[${new Date().toISOString()}] ERROR ${m}`),
};

const config = loadConfig();
const db = openDb(config.dbPath);

async function post(message) {
  if (!config.alertUrl) return;
  try {
    await fetch(config.alertUrl, { method: 'POST', body: `Bot tiket RSDI: ${message}`, signal: AbortSignal.timeout(10_000) });
  } catch (e) {
    log.error(`Gagal kirim peringatan: ${e.message}`);
  }
}
const alert = async (message) => {
  log.error(message);
  await post(message);
};
const notice = async (message) => {
  log.info(message);
  await post(message);
};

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
const bot = createBot({
  db,
  outbox,
  config,
  log,
  health: { connected: () => gateway.isConnected?.() ?? true },
});

if (!config.adminPhones.length) log.warn('ADMIN_PHONES kosong. Isi di .env agar ada admin pertama.');

await gateway.start((msg) => bot.handle(msg));
log.info(bot.notifier.groupId() ? `Notifikasi tim ke grup ${bot.notifier.groupId()}` : 'Notifikasi tim ke chat pribadi petugas. Ketik /pasanggrup di grup IT untuk memakai grup.');

const monitor = createMonitor({
  isConnected: () => gateway.isConnected?.() ?? true,
  downAfterMs: config.disconnectAlertMinutes * 60_000,
  pingEveryMs: config.heartbeatMinutes * 60_000,
  log,
  onDown: (ms) => alert(`WhatsApp terputus lebih dari ${Math.round(ms / 60_000)} menit. Tiket baru tidak bisa diterima.`),
  onUp: () => notice('WhatsApp kembali terhubung.'),
  ping: config.heartbeatUrl
    ? async () => {
        const r = await fetch(config.heartbeatUrl, { signal: AbortSignal.timeout(10_000) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
      }
    : null,
});
if (config.heartbeatUrl) log.info(`Heartbeat aktif, dikirim tiap ${config.heartbeatMinutes} menit selama WhatsApp terhubung.`);
else log.warn('HEARTBEAT_URL kosong. Tidak ada pemantau dari luar jika komputer atau program mati.');
setInterval(() => monitor.tick().catch((e) => log.error(`Monitor gagal: ${e.message}`)), 30_000);
monitor.tick();
notice(`Bot menyala (${gateway.name ?? config.gateway}).`);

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
