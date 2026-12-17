/**
 * Notifikasi ke tim IT.
 *
 * - Jika grup IT sudah dipasang (/pasanggrup), notifikasi dikirim SEKALI ke grup itu.
 *   Jika belum, dikirim ke chat pribadi tiap petugas yang jaga.
 * - Tiket baru yang tidak mendesak ditampung beberapa detik (batchMs). Jika dalam
 *   jendela itu masuk beberapa tiket, tim menerima satu pesan ringkasan.
 * - Tiket Mendesak dikirim seketika dengan prioritas tinggi. Jika memakai grup,
 *   petugas yang jaga juga menerima salinan di chat pribadi (urgentDm).
 */
export function createNotifier({ outbox, users, settings, getTicket, format, batchMs = 20000, urgentDm = true, log = console }) {
  let buffer = [];
  let timer = null;

  const groupId = () => settings.get('it_group') || null;
  const techPhones = (except) =>
    users
      .notifyTargets()
      .map((u) => u.phone)
      .filter((p) => p !== except);

  /** Kirim ke tim. Tidak perlu ditunggu: antrean outbox yang mengurus. */
  function team(text, { urgent = false, except } = {}) {
    const priority = urgent ? 'high' : 'normal';
    const g = groupId();
    const jobs = (g ? [g] : techPhones(except)).map((to) => outbox.send(to, text, { priority }));
    if (g && urgent && urgentDm) {
      for (const p of techPhones(except)) jobs.push(outbox.send(p, text, { priority: 'high' }));
    }
    return Promise.all(jobs);
  }

  function flush() {
    if (timer) clearTimeout(timer);
    timer = null;
    const codes = buffer;
    buffer = [];
    // Lewati tiket yang sudah diambil, dibatalkan, atau sudah dikirim sebagai Mendesak.
    const list = codes.map(getTicket).filter((t) => t && t.status === 'BARU' && t.priority !== 'Mendesak');
    if (!list.length) return Promise.resolve();
    return team(list.length === 1 ? format.one(list[0]) : format.many(list));
  }

  function newTicket(ticket) {
    if (ticket.priority === 'Mendesak') return team(format.one(ticket), { urgent: true });
    buffer.push(ticket.code);
    if (batchMs <= 0) return flush();
    if (!timer) {
      timer = setTimeout(() => flush().catch((e) => log.error?.(`[notifier] ${e.message}`)), batchMs);
      timer.unref?.();
    }
    return Promise.resolve();
  }

  return { team, newTicket, flush, groupId, pending: () => buffer.length };
}

/** Pengaturan sederhana yang disimpan di database (misalnya id grup IT). */
export function createSettings(db) {
  return {
    get: (key) => db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value,
    set: (key, value) =>
      db
        .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
        .run(key, value),
    del: (key) => db.prepare('DELETE FROM settings WHERE key = ?').run(key),
  };
}
