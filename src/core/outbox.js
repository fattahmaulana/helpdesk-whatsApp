/**
 * Antrean kirim dengan dua tingkat prioritas.
 *
 * - high   : balasan langsung ke orang yang baru chat, kabar ke pelapor, tiket Mendesak.
 * - normal : notifikasi tim yang tidak mendesak (tiket baru biasa, pengingat).
 *
 * Antar pesan selalu ada jeda (delayMs + acak kecil), berapa pun prioritasnya.
 * Ini menekan risiko nomor dianggap spam oleh WhatsApp.
 */
export function createOutbox(gateway, { delayMs = 1500, log = console, now = () => Date.now() } = {}) {
  const queues = { high: [], normal: [] };
  let running = false;
  let lastSent = 0;
  let idleWaiters = [];

  const wait = (ms) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());
  const jitter = () => (delayMs > 0 ? Math.floor(Math.random() * delayMs * 0.4) : 0);

  async function pump() {
    if (running) return;
    running = true;
    let item;
    while ((item = queues.high.shift() || queues.normal.shift())) {
      const gap = lastSent + delayMs + jitter() - now();
      if (lastSent && gap > 0) await wait(gap);
      try {
        await item.job();
        item.resolve(true);
      } catch (e) {
        log.error?.(`[outbox] gagal kirim: ${e.message}`);
        item.resolve(false);
      }
      lastSent = now();
    }
    running = false;
    const w = idleWaiters;
    idleWaiters = [];
    w.forEach((r) => r());
  }

  function enqueue(job, priority = 'high') {
    return new Promise((resolve) => {
      (priority === 'normal' ? queues.normal : queues.high).push({ job, resolve });
      pump();
    });
  }

  return {
    send: (to, text, { priority } = {}) => enqueue(() => gateway.send(to, text), priority),
    sendImage: (to, buffer, caption, { priority } = {}) =>
      enqueue(() => (gateway.sendImage ? gateway.sendImage(to, buffer, caption) : gateway.send(to, caption)), priority),
    /** Jumlah pesan yang masih antre. */
    pending: () => queues.high.length + queues.normal.length,
    /** Tunggu sampai antrean kosong. */
    flush: () =>
      !running && !queues.high.length && !queues.normal.length
        ? Promise.resolve()
        : new Promise((r) => idleWaiters.push(r)),
  };
}
