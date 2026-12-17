/**
 * Antrean kirim. Pesan keluar dikirim satu per satu dengan jeda acak kecil.
 * Ini menekan risiko nomor dianggap spam oleh WhatsApp.
 */
export function createOutbox(gateway, { delayMs = 1500, log = console } = {}) {
  let chain = Promise.resolve();

  const wait = (ms) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());
  const jitter = () => (delayMs > 0 ? Math.floor(Math.random() * delayMs * 0.4) : 0);

  function enqueue(job) {
    chain = chain
      .then(job)
      .catch((e) => log.error?.(`[outbox] gagal kirim: ${e.message}`))
      .then(() => wait(delayMs + jitter()));
    return chain;
  }

  return {
    send: (phone, text) => enqueue(() => gateway.send(phone, text)),
    sendImage: (phone, buffer, caption) =>
      enqueue(() => (gateway.sendImage ? gateway.sendImage(phone, buffer, caption) : gateway.send(phone, caption))),
    /** Tunggu antrean kosong (dipakai tes). */
    flush: () => chain,
  };
}
