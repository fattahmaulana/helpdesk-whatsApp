import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  downloadMediaMessage,
  normalizeMessageContent,
  Browsers,
} from '@whiskeysockets/baileys';
import qrcode from 'qrcode-terminal';
import pino from 'pino';
import fs from 'node:fs';

/**
 * Gateway WhatsApp lewat Baileys (tidak resmi, gratis).
 * Seluruh kode yang bergantung pada WhatsApp ada di file ini.
 * Mengganti nomor tidak butuh ubah kode: hapus folder auth lalu scan QR dengan nomor baru.
 */
export function createBaileysGateway({ authDir, log = console, onFatal = () => {} }) {
  const logger = pino({ level: 'silent' });
  let sock;
  let handler;
  let stopped = false;
  const jidByPhone = new Map(); // nomor -> jid asli (menangani jid @lid)

  const toJid = (phone) => jidByPhone.get(phone) || `${phone}@s.whatsapp.net`;

  async function connect() {
    fs.mkdirSync(authDir, { recursive: true });
    const { state, saveCreds } = await useMultiFileAuthState(authDir);
    const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: undefined }));

    sock = makeWASocket({
      version,
      auth: state,
      logger,
      browser: Browsers.ubuntu('Chrome'),
      markOnlineOnConnect: false,
      syncFullHistory: false,
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
      if (qr) {
        log.info('Scan QR ini dari WhatsApp nomor bot: Perangkat tertaut > Tautkan perangkat');
        qrcode.generate(qr, { small: true });
      }
      if (connection === 'open') log.info('WhatsApp terhubung.');
      if (connection === 'close') {
        if (stopped) return;
        const code = lastDisconnect?.error?.output?.statusCode;
        if (code === DisconnectReason.loggedOut) {
          log.error('Nomor bot logout atau diblokir. Lihat README bagian "Ganti nomor".');
          onFatal('Nomor bot logout atau terblokir. Perlu scan QR ulang atau ganti nomor.');
          return;
        }
        log.warn(`Koneksi putus (kode ${code ?? '?'}), mencoba lagi dalam 5 detik.`);
        setTimeout(() => connect().catch((e) => log.error(`Gagal konek: ${e.message}`)), 5000);
      }
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (type !== 'notify') return;
      for (const m of messages) {
        try {
          await onUpsert(m);
        } catch (e) {
          log.error(`Gagal memproses pesan: ${e.message}`);
        }
      }
    });
  }

  async function onUpsert(m) {
    if (!m.message || m.key.fromMe) return;
    const jid = m.key.remoteJid || '';
    if (jid.endsWith('@g.us') || jid.endsWith('@broadcast') || jid === 'status@broadcast') return;

    const content = normalizeMessageContent(m.message) || m.message;
    const text =
      content.conversation || content.extendedTextMessage?.text || content.imageMessage?.caption || '';
    const hasImage = !!content.imageMessage;
    if (!text && !hasImage) return;

    // Jika jid berbentuk @lid, pakai nomor asli bila tersedia
    const pnJid = m.key.senderPn || m.key.remoteJidAlt || jid;
    const phone = pnJid.split('@')[0].split(':')[0];
    jidByPhone.set(phone, jid);

    sock.readMessages([m.key]).catch(() => {});

    await handler({
      from: phone,
      text,
      hasImage,
      getMedia: () => downloadMediaMessage(m, 'buffer', {}, { logger, reuploadRequest: sock.updateMediaMessage }),
    });
  }

  return {
    name: 'baileys',
    async start(onMessage) {
      handler = onMessage;
      await connect();
    },
    async send(phone, text) {
      await sock.sendMessage(toJid(phone), { text });
    },
    async sendImage(phone, buffer, caption) {
      await sock.sendMessage(toJid(phone), { image: buffer, caption });
    },
    async stop() {
      stopped = true;
      sock?.end?.(undefined);
    },
  };
}
