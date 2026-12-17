export const OPEN_STATUSES = ['BARU', 'DIPROSES', 'DITUNDA'];

export const STATUS_LABEL = {
  BARU: 'Baru, menunggu petugas',
  DIPROSES: 'Sedang diproses',
  DITUNDA: 'Ditunda',
  SELESAI: 'Selesai',
  BATAL: 'Dibatalkan',
};

/** Tanggal lokal format YYYYMMDD pada zona waktu tertentu. */
export function dateStamp(date, tz) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(date)
    .split('-');
  return parts.join('');
}

export function createTickets(db, { tz, clock = () => new Date() }) {
  const now = () => clock().toISOString();

  const byCode = (code) => db.prepare('SELECT * FROM tickets WHERE code = ?').get(code);

  const addEvent = (ticketId, from, to, actor, note) =>
    db
      .prepare(
        'INSERT INTO ticket_events (ticket_id, from_status, to_status, actor_phone, note, created_at) VALUES (?,?,?,?,?,?)',
      )
      .run(ticketId, from, to, actor, note ?? null, now());

  /**
   * Ubah status dalam satu transaksi.
   * rules: (ticket) => string error | null
   */
  function move(code, toStatus, actor, { note, assignee, fillAssignee, rules } = {}) {
    return db.transaction(() => {
      const t = byCode(code);
      if (!t) return { ok: false, error: `Tiket ${code} tidak ditemukan.` };
      const err = rules?.(t);
      if (err) return { ok: false, error: err };
      const ts = now();
      const newAssignee =
        assignee !== undefined ? assignee : fillAssignee && !t.assignee_phone ? fillAssignee : t.assignee_phone;
      db.prepare(
        `UPDATE tickets SET status = ?, assignee_phone = ?, updated_at = ?,
           closed_at = CASE WHEN ? IN ('SELESAI','BATAL') THEN ? ELSE NULL END
         WHERE id = ?`,
      ).run(toStatus, newAssignee, ts, toStatus, ts, t.id);
      addEvent(t.id, t.status, toStatus, actor, note);
      return { ok: true, ticket: byCode(code), previous: t };
    })();
  }

  return {
    byCode,

    /** Terima "IT-20261217-004", "004" atau "4" (nomor urut hari ini). */
    resolveCode(arg) {
      if (!arg) return null;
      const s = String(arg).trim().toUpperCase();
      if (/^IT-\d{8}-\d{3,}$/.test(s)) return s;
      if (/^\d{1,4}$/.test(s)) return `IT-${dateStamp(clock(), tz)}-${s.padStart(3, '0')}`;
      return null;
    },

    create({ reporter, unit, category, priority, description, attachment, device }) {
      return db.transaction(() => {
        const stamp = dateStamp(clock(), tz);
        const { n } = db.prepare('SELECT COUNT(*) AS n FROM tickets WHERE code LIKE ?').get(`IT-${stamp}-%`);
        const code = `IT-${stamp}-${String(n + 1).padStart(3, '0')}`;
        const ts = now();
        const info = db
          .prepare(
            `INSERT INTO tickets (code, reporter_phone, reporter_name, unit, category, priority, description,
               attachment, device, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?, 'BARU', ?, ?)`,
          )
          .run(code, reporter.phone, reporter.name, unit, category, priority, description, attachment ?? null, device ?? null, ts, ts);
        addEvent(info.lastInsertRowid, null, 'BARU', reporter.phone, 'Tiket dibuat');
        return byCode(code);
      })();
    },

    take(code, techPhone) {
      return move(code, 'DIPROSES', techPhone, {
        assignee: techPhone,
        note: 'Diambil petugas',
        rules: (t) => {
          if (t.status === 'SELESAI' || t.status === 'BATAL') return `Tiket ${t.code} sudah ${t.status === 'SELESAI' ? 'selesai' : 'dibatalkan'}.`;
          if (t.status === 'DIPROSES' && t.assignee_phone !== techPhone) return `Tiket ${t.code} sudah diambil petugas lain.`;
          if (t.status === 'DIPROSES') return `Tiket ${t.code} sudah Anda ambil.`;
          return null;
        },
      });
    },

    finish(code, actor, note, { isAdmin = false } = {}) {
      return move(code, 'SELESAI', actor, {
        note: note || 'Selesai',
        rules: (t) => {
          if (t.status === 'SELESAI' || t.status === 'BATAL') return `Tiket ${t.code} sudah ditutup.`;
          if (t.status === 'DIPROSES' && t.assignee_phone !== actor && !isAdmin)
            return `Tiket ${t.code} ditangani petugas lain.`;
          return null;
        },
        // petugas yang menyelesaikan tiket tanpa penanggung jawab otomatis menjadi penanggung jawab
        fillAssignee: actor,
      });
    },

    hold(code, actor, note, { isAdmin = false } = {}) {
      return move(code, 'DITUNDA', actor, {
        note: note || 'Ditunda',
        rules: (t) => {
          if (t.status !== 'DIPROSES') return `Hanya tiket yang sedang diproses yang bisa ditunda.`;
          if (t.assignee_phone !== actor && !isAdmin) return `Tiket ${t.code} ditangani petugas lain.`;
          return null;
        },
      });
    },

    reassign(code, actor, newTech) {
      return move(code, 'DIPROSES', actor, {
        assignee: newTech,
        note: `Dialihkan ke ${newTech}`,
        rules: (t) =>
          t.status === 'SELESAI' || t.status === 'BATAL' ? `Tiket ${t.code} sudah ditutup.` : null,
      });
    },

    cancel(code, actor) {
      return move(code, 'BATAL', actor, {
        note: 'Dibatalkan pelapor',
        rules: (t) => {
          if (t.reporter_phone !== actor) return 'Anda hanya bisa membatalkan tiket milik sendiri.';
          if (t.status !== 'BARU') return `Tiket ${t.code} sudah diproses petugas dan tidak bisa dibatalkan. Hubungi petugas.`;
          return null;
        },
      });
    },

    reopen(code, actor) {
      return move(code, 'DIPROSES', actor, {
        note: 'Dibuka kembali oleh pelapor: masalah belum beres',
        rules: (t) => {
          if (t.reporter_phone !== actor) return 'Anda hanya bisa membuka kembali tiket milik sendiri.';
          if (t.status !== 'SELESAI') return `Tiket ${t.code} tidak berstatus selesai.`;
          return null;
        },
      });
    },

    raisePriority(code, actor) {
      return db.transaction(() => {
        const t = byCode(code);
        if (!t) return { ok: false, error: `Tiket ${code} tidak ditemukan.` };
        if (t.priority === 'Mendesak') return { ok: false, error: `Tiket ${code} sudah berprioritas Mendesak.` };
        if (!OPEN_STATUSES.includes(t.status)) return { ok: false, error: `Tiket ${code} sudah ditutup.` };
        db.prepare('UPDATE tickets SET priority = ?, updated_at = ? WHERE id = ?').run('Mendesak', now(), t.id);
        addEvent(t.id, t.status, t.status, actor, 'Prioritas dinaikkan menjadi Mendesak oleh pelapor');
        return { ok: true, ticket: byCode(code) };
      })();
    },

    setRating(code, rating) {
      db.prepare('UPDATE tickets SET rating = ? WHERE code = ?').run(rating, code);
    },

    setAssigneeIfEmpty(code, phone) {
      db.prepare('UPDATE tickets SET assignee_phone = ? WHERE code = ? AND assignee_phone IS NULL').run(phone, code);
    },

    events: (ticketId) =>
      db.prepare('SELECT * FROM ticket_events WHERE ticket_id = ? ORDER BY id').all(ticketId),

    listByReporter: (phone, limit = 5) =>
      db.prepare('SELECT * FROM tickets WHERE reporter_phone = ? ORDER BY id DESC LIMIT ?').all(phone, limit),

    listOpen: (limit = 15) =>
      db
        .prepare(
          `SELECT * FROM tickets WHERE status IN ('BARU','DIPROSES','DITUNDA')
           ORDER BY CASE priority WHEN 'Mendesak' THEN 0 ELSE 1 END, id LIMIT ?`,
        )
        .all(limit),

    findSimilarOpen(unit, category, sinceIso) {
      return db
        .prepare(
          `SELECT * FROM tickets WHERE unit = ? AND category = ? AND created_at >= ?
             AND status IN ('BARU','DIPROSES','DITUNDA') ORDER BY id DESC LIMIT 1`,
        )
        .get(unit, category, sinceIso);
    },

    needReminder(beforeIso, priority) {
      return db
        .prepare("SELECT * FROM tickets WHERE status = 'BARU' AND reminded_at IS NULL AND created_at <= ? AND priority = ?")
        .all(beforeIso, priority);
    },
    needEscalation(beforeIso, priority) {
      return db
        .prepare("SELECT * FROM tickets WHERE status = 'BARU' AND escalated_at IS NULL AND created_at <= ? AND priority = ?")
        .all(beforeIso, priority);
    },
    markReminded: (id) => db.prepare('UPDATE tickets SET reminded_at = ? WHERE id = ?').run(now(), id),
    markEscalated: (id) => db.prepare('UPDATE tickets SET escalated_at = ? WHERE id = ?').run(now(), id),

    todaySummary(sinceIso) {
      const created = db.prepare('SELECT COUNT(*) n FROM tickets WHERE created_at >= ?').get(sinceIso).n;
      const done = db.prepare("SELECT COUNT(*) n FROM tickets WHERE status = 'SELESAI' AND closed_at >= ?").get(sinceIso).n;
      const open = db
        .prepare("SELECT status, COUNT(*) n FROM tickets WHERE status IN ('BARU','DIPROSES','DITUNDA') GROUP BY status")
        .all();
      return { created, done, open };
    },
  };
}
