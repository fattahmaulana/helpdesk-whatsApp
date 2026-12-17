/**
 * Pemantau kesehatan bot.
 *
 * Program yang mati tidak bisa memberi tahu bahwa dirinya mati. Karena itu ada dua lapis:
 *
 * 1. Heartbeat (push): selama WhatsApp terhubung, bot menghubungi alamat heartbeat tiap
 *    beberapa menit (misalnya healthchecks.io atau Uptime Kuma). Jika kiriman berhenti,
 *    layanan itu yang mengirim peringatan. Ini menangkap komputer mati, listrik padam,
 *    internet putus, dan program crash.
 * 2. Peringatan langsung: jika program masih hidup tetapi WhatsApp terputus lebih dari
 *    beberapa menit, bot mengirim peringatan sendiri, lalu memberi kabar saat pulih.
 */
export function createMonitor({
  isConnected,
  onDown,
  onUp,
  ping,
  now = () => Date.now(),
  downAfterMs = 3 * 60_000,
  pingEveryMs = 5 * 60_000,
  log = console,
}) {
  let downSince = null;
  let alerted = false;
  let lastPing = 0;

  async function safe(fn, label, ...args) {
    try {
      await fn?.(...args);
    } catch (e) {
      log.warn?.(`[monitor] ${label} gagal: ${e.message}`);
    }
  }

  async function tick() {
    const t = now();
    if (isConnected()) {
      if (alerted) await safe(onUp, 'onUp', t - downSince);
      downSince = null;
      alerted = false;
      if (ping && t - lastPing >= pingEveryMs) {
        lastPing = t;
        await safe(ping, 'heartbeat');
      }
      return;
    }
    if (downSince === null) downSince = t;
    if (!alerted && t - downSince >= downAfterMs) {
      alerted = true;
      await safe(onDown, 'onDown', t - downSince);
    }
  }

  return { tick, state: () => ({ downSince, alerted, lastPing }) };
}
