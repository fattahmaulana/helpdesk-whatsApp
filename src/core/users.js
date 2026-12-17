/** Ubah 0812..., +62812..., 62812... menjadi 62812... */
export function normalizePhone(input) {
  let d = String(input ?? '').split('@')[0].replace(/\D/g, '');
  if (d.startsWith('0')) d = '62' + d.slice(1);
  else if (d.startsWith('8')) d = '62' + d;
  return d;
}

export function createUsers(db, clock = () => new Date()) {
  const now = () => clock().toISOString();

  const get = (phone) => db.prepare('SELECT * FROM users WHERE phone = ?').get(phone);

  return {
    get,

    /** Ambil user, buat sebagai staf jika belum ada. */
    touch(phone) {
      db.prepare('INSERT OR IGNORE INTO users (phone, created_at) VALUES (?, ?)').run(phone, now());
      return get(phone);
    },

    setProfile(phone, name, unit) {
      db.prepare('UPDATE users SET name = ?, unit = ? WHERE phone = ?').run(name, unit, phone);
    },

    setRole(phone, role, name) {
      db.prepare(
        `INSERT INTO users (phone, name, role, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(phone) DO UPDATE SET role = excluded.role, name = COALESCE(excluded.name, users.name)`,
      ).run(phone, name ?? null, role, now());
    },

    setDuty(phone, onDuty) {
      db.prepare('UPDATE users SET on_duty = ? WHERE phone = ?').run(onDuty ? 1 : 0, phone);
    },

    isTech: (user) => !!user && (user.role === 'tech' || user.role === 'admin'),
    isAdmin: (user) => !!user && user.role === 'admin',

    listTechs: () => db.prepare("SELECT * FROM users WHERE role IN ('tech','admin') ORDER BY name").all(),
    listAdmins: () => db.prepare("SELECT * FROM users WHERE role = 'admin'").all(),

    /** Petugas yang sedang jaga. Jika tidak ada yang jaga, kembalikan semua petugas. */
    notifyTargets() {
      const onDuty = db.prepare("SELECT * FROM users WHERE role IN ('tech','admin') AND on_duty = 1").all();
      return onDuty.length ? onDuty : this.listTechs();
    },

    ensureAdmins(phones) {
      for (const p of phones) {
        const phone = normalizePhone(p);
        if (phone) this.setRole(phone, 'admin', null);
      }
    },
  };
}
