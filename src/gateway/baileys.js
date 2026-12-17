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
  let connected = false;
  const jidByPhone = new Map(); // nomor -> jid asli (menangani jid @lid)

  // Tujuan berisi '@' (misalnya id grup 1203...@g.us) dipakai apa adanya.
  const toJid = (to) => (String(to).includes('@') ? to : jidByPhone.get(to) || `${to}@s.whatsapp.net`);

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
      if (connection === 'open') {
        connected = true;
        log.info('WhatsApp terhubung.');
      }
      if (connection === 'close') {
        connected = false;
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
    if (jid.endsWith('@broadcast')) return;
    const isGroup = jid.endsWith('@g.us');

    const content = normalizeMessageContent(m.message) || m.message;
    const text =
      content.conversation || content.extendedTextMessage?.text || content.imageMessage?.caption || '';
    const hasImage = !!content.imageMessage;
    if (!text && !hasImage) return;
    // Di grup, hanya perintah yang diteruskan ke bot.
    if (isGroup && !text.trim().startsWith('/')) return;

    // Nomor pengirim. WhatsApp kadang memakai id samaran (@lid); pakai nomor asli bila tersedia.
    const senderJid = isGroup
      ? m.key.participantPn || m.key.participantAlt || m.key.participant || ''
      : m.key.senderPn || m.key.remoteJidAlt || jid;
    if (senderJid.endsWith('@lid')) {
      log.warn(`Pengirim ${senderJid} memakai id samaran (@lid). Nomor aslinya tidak tersedia, pesan mungkin tidak dikenali.`);
    }
    const phone = senderJid.split('@')[0].split(':')[0];
    if (!isGroup) jidByPhone.set(phone, jid);

    sock.readMessages([m.key]).catch(() => {});

    await handler({
      from: phone,
      chat: isGroup ? jid : undefined,
      text,
      hasImage,
      getMedia: () => downloadMediaMessage(m, 'buffer', {}, { logger, reuploadRequest: sock.updateMediaMessage }),
    });
  }

  return {
    name: 'baileys',
    isConnected: () => connected,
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
