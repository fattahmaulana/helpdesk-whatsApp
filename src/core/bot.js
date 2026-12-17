import fs from 'node:fs';
import path from 'node:path';
import { createUsers, normalizePhone } from './users.js';
import { createTickets, STATUS_LABEL } from './tickets.js';

/**
 * Otak bot. Tidak tahu apa pun tentang WhatsApp.
 * Menerima pesan masuk lewat handle(msg) dan mengirim balasan lewat outbox.
 *
 * msg = { from, text, hasImage?, getMedia?: () => Promise<Buffer> }
 */
export function createBot({ db, outbox, config, clock = () => new Date(), log = console }) {
  const users = createUsers(db, clock);
  const tickets = createTickets(db, { tz: config.tz, clock });
  const units = config.units;
  const categories = config.categories;

  users.ensureAdmins(config.adminPhones);

  // ---------- util ----------
  const say = (phone, text) => outbox.send(phone, text);
  const fmtTime = (iso) =>
    new Date(iso).toLocaleString('id-ID', { timeZone: config.tz, dateStyle: 'medium', timeStyle: 'short' });
  const nameOf = (phone) => users.get(phone)?.name || phone;
  const numbered = (list) => list.map((x, i) => `${i + 1}. ${x.name ?? x}`).join('\n');
  const pick = (text, list) => {
    const n = Number.parseInt(text, 10);
    return Number.isInteger(n) && String(n) === text.trim() && n >= 1 && n <= list.length ? list[n - 1] : null;
  };

  // ---------- batas pesan per nomor ----------
  const hits = new Map();
  function allow(phone) {
    const t = clock().getTime();
    const arr = (hits.get(phone) || []).filter((x) => t - x < 60_000);
    arr.push(t);
    hits.set(phone, arr);
    return arr.length <= config.maxMsgPerMinute;
  }

  // ---------- sesi percakapan ----------
  const ttlMs = config.sessionTtlMinutes * 60_000;
  const sessions = {
    get(phone) {
      const s = db.prepare('SELECT * FROM sessions WHERE phone = ?').get(phone);
      if (!s) return null;
      if (clock().getTime() - new Date(s.updated_at).getTime() > ttlMs) {
        this.clear(phone);
        return null;
      }
      return { step: s.step, data: JSON.parse(s.data) };
    },
    set(phone, step, data = {}) {
      db.prepare(
        `INSERT INTO sessions (phone, step, data, updated_at) VALUES (?,?,?,?)
         ON CONFLICT(phone) DO UPDATE SET step = excluded.step, data = excluded.data, updated_at = excluded.updated_at`,
      ).run(phone, step, JSON.stringify(data), clock().toISOString());
    },
    clear(phone) {
      db.prepare('DELETE FROM sessions WHERE phone = ?').run(phone);
    },
  };

  // ---------- teks ----------
  const ticketLine = (t) =>
    `*${t.code}* [${t.priority}] ${t.category}, ${t.unit}\n   ${STATUS_LABEL[t.status]}${
      t.assignee_phone ? ` (${nameOf(t.assignee_phone)})` : ''
    }`;

  function ticketDetail(t) {
    const lines = [
      `*${t.code}*`,
      `Status: ${STATUS_LABEL[t.status]}`,
      `Prioritas: ${t.priority}`,
      `Kategori: ${t.category}`,
      `Unit: ${t.unit}`,
      `Pelapor: ${t.reporter_name || '-'} (${t.reporter_phone})`,
      `Petugas: ${t.assignee_phone ? nameOf(t.assignee_phone) : '-'}`,
      `Dibuat: ${fmtTime(t.created_at)}`,
      `Masalah: ${t.description}`,
    ];
    if (t.attachment) lines.push('Lampiran: ada foto (ketik /foto ' + t.code + ')');
    return lines.join('\n');
  }

  function helpText(user) {
    const base = [
      '*Bot Trouble IT RSDI Kendal*',
      '/trouble : buat laporan baru',
      '/tiketku : lihat tiket Anda',
      '/status <kode> : cek status tiket',
      '/buka <kode> : buka lagi tiket yang belum beres',
      '/batal <kode> : batalkan tiket yang belum diambil',
      '/profil : ubah nama dan unit',
    ];
    if (users.isTech(user)) {
      base.push(
        '',
        '*Petugas IT*',
        '/daftar : tiket yang masih terbuka',
        '/ambil <kode> : ambil tiket',
        '/selesai <kode> <catatan>',
        '/tunda <kode> <alasan>',
        '/alih <kode> <nomor petugas>',
        '/detail <kode>, /foto <kode>',
        '/jaga atau /libur : atur status piket',
        '/rekap : ringkasan hari ini',
        'Kode boleh disingkat nomor urut hari ini, contoh: /ambil 4',
      );
    }
    if (users.isAdmin(user)) {
      base.push('', '*Admin*', '/tambahpetugas <nomor> <nama>', '/hapuspetugas <nomor>', '/petugas');
    }
    return base.join('\n');
  }

  // ---------- notifikasi ----------
  const notifyTechs = (text, exceptPhone) =>
    Promise.all(users.notifyTargets().filter((u) => u.phone !== exceptPhone).map((u) => say(u.phone, text)));

  const notifyReporter = (t, text) => say(t.reporter_phone, text);

  // ---------- alur pelapor ----------
  async function startReport(user) {
    if (!user.name || !user.unit) {
      sessions.set(user.phone, 'reg_name', { then: 'report' });
      return say(user.phone, 'Halo. Ini laporan pertama Anda, jadi kami perlu data singkat.\nSiapa nama Anda?');
    }
    return askCategory(user);
  }

  function askCategory(user) {
    sessions.set(user.phone, 'category', {});
    return say(user.phone, `Halo ${user.name} (${user.unit}).\nApa jenis masalahnya?\n${numbered(categories)}\n\nBalas dengan angka. Ketik /batal untuk berhenti.`);
  }

  function askUnit(phone) {
    return say(phone, `Unit Anda?\n${numbered(units)}\n\nBalas dengan angka.`);
  }

  function askDescription(phone) {
    return say(
      phone,
      'Jelaskan masalahnya singkat. Boleh kirim foto dengan keterangan.\nJangan kirim nama atau data pasien.',
    );
  }

  async function afterCategory(user, data) {
    const unit = units.find((u) => u.name === user.unit);
    const cat = categories.find((c) => c.name === data.category);
    const since = new Date(clock().getTime() - 24 * 3600_000).toISOString();
    const similar = tickets.findSimilarOpen(user.unit, data.category, since);
    if (similar) {
      sessions.set(user.phone, 'dup', { ...data, similar: similar.code });
      return say(
        user.phone,
        `Sudah ada tiket serupa dari unit ${user.unit}:\n${ticketLine(similar)}\n\n1. Tetap buat tiket baru\n2. Pantau tiket itu saja`,
      );
    }
    return choosePriority(user, data, unit, cat);
  }

  async function choosePriority(user, data, unit = units.find((u) => u.name === user.unit), cat = categories.find((c) => c.name === data.category)) {
    if (unit?.critical && cat?.critical) {
      data.priority = 'Mendesak';
      sessions.set(user.phone, 'desc', data);
      await say(user.phone, 'Unit dan jenis masalah ini kami tandai *Mendesak* otomatis.');
      return askDescription(user.phone);
    }
    sessions.set(user.phone, 'priority', data);
    return say(user.phone, 'Seberapa mendesak?\n1. Biasa\n2. Mendesak (pekerjaan terhenti atau pasien terdampak)');
  }

  async function saveAttachment(msg, code) {
    if (!msg.hasImage || !msg.getMedia) return null;
    try {
      const buf = await msg.getMedia();
      fs.mkdirSync(config.mediaDir, { recursive: true });
      const file = path.join(config.mediaDir, `${code}.jpg`);
      fs.writeFileSync(file, buf);
      return file;
    } catch (e) {
      log.error?.(`[media] gagal simpan lampiran: ${e.message}`);
      return null;
    }
  }

  async function finishReport(user, data, text, msg) {
    const description = text || '(hanya foto, tanpa keterangan)';
    // buat tiket dulu agar dapat kode, lampiran disimpan sesudahnya
    const t = tickets.create({
      reporter: user,
      unit: user.unit,
      category: data.category,
      priority: data.priority,
      description,
    });
    const file = await saveAttachment(msg, t.code);
    if (file) db.prepare('UPDATE tickets SET attachment = ? WHERE id = ?').run(file, t.id);
    sessions.clear(user.phone);

    await say(
      user.phone,
      `Tiket tercatat: *${t.code}*\nPrioritas: ${t.priority}\nPetugas IT sudah diberi tahu.\nCek status: /status ${t.code}`,
    );
    await notifyTechs(
      `*Tiket baru ${t.code}* [${t.priority}]\n${t.category}\nUnit: ${t.unit}\nPelapor: ${user.name} (${user.phone})\n${description}${
        file ? '\n(ada foto, ketik /foto ' + t.code + ')' : ''
      }\n\nBalas */ambil ${t.code.split('-')[2].replace(/^0+/, '')}* untuk menangani.`,
    );
  }

  // ---------- langkah sesi ----------
  async function step(user, s, text, msg) {
    const phone = user.phone;
    const d = s.data;
    switch (s.step) {
      case 'reg_name': {
        if (text.length < 2 || text.length > 60) return say(phone, 'Nama tidak valid. Tulis nama Anda.');
        sessions.set(phone, 'reg_unit', { ...d, name: text });
        return askUnit(phone);
      }
      case 'reg_unit': {
        const u = pick(text, units);
        if (!u) return say(phone, `Pilihan tidak valid. Balas dengan angka 1 sampai ${units.length}.`);
        users.setProfile(phone, d.name, u.name);
        const fresh = users.get(phone);
        if (d.then === 'report') return askCategory(fresh);
        sessions.clear(phone);
        return say(phone, `Profil tersimpan: ${d.name}, ${u.name}.`);
      }
      case 'category': {
        const c = pick(text, categories);
        if (!c) return say(phone, `Pilihan tidak valid. Balas dengan angka 1 sampai ${categories.length}.`);
        return afterCategory(user, { category: c.name });
      }
      case 'dup': {
        if (text === '1') return choosePriority(user, { category: d.category });
        if (text === '2') {
          sessions.clear(phone);
          const t = tickets.byCode(d.similar);
          return say(phone, ticketDetail(t));
        }
        return say(phone, 'Balas 1 atau 2.');
      }
      case 'priority': {
        if (text !== '1' && text !== '2') return say(phone, 'Balas 1 (Biasa) atau 2 (Mendesak).');
        sessions.set(phone, 'desc', { ...d, priority: text === '2' ? 'Mendesak' : 'Biasa' });
        return askDescription(phone);
      }
      case 'desc': {
        if (!text && !msg.hasImage) return say(phone, 'Tulis penjelasan singkat atau kirim foto dengan keterangan.');
        if (text.length > 1000) return say(phone, 'Terlalu panjang. Ringkas maksimal 1000 karakter.');
        return finishReport(user, d, text, msg);
      }
      case 'confirm_close': {
        if (text === '1') {
          sessions.set(phone, 'rate', { code: d.code });
          return say(phone, 'Terima kasih. Beri nilai layanan 1 sampai 5 (5 terbaik), atau 0 untuk lewati.');
        }
        if (text === '2') {
          sessions.clear(phone);
          return reopen(user, d.code);
        }
        return say(phone, 'Balas 1 (sudah beres) atau 2 (belum beres).');
      }
      case 'rate': {
        const n = Number.parseInt(text, 10);
        if (!(n >= 0 && n <= 5) || String(n) !== text) return say(phone, 'Balas angka 0 sampai 5.');
        if (n > 0) tickets.setRating(d.code, n);
        sessions.clear(phone);
        return say(phone, 'Terima kasih atas masukannya.');
      }
      default:
        sessions.clear(phone);
        return say(phone, 'Sesi direset. Ketik /trouble untuk membuat laporan.');
    }
  }

  // ---------- perintah ----------
  async function reopen(user, rawCode) {
    const code = tickets.resolveCode(rawCode);
    if (!code) return say(user.phone, 'Format: /buka IT-20261217-001');
    const r = tickets.reopen(code, user.phone);
    if (!r.ok) return say(user.phone, r.error);
    await say(user.phone, `Tiket ${code} dibuka kembali. Petugas akan menindaklanjuti.`);
    const msg = `*Tiket dibuka kembali ${code}*\nPelapor menyatakan masalah belum beres.\n${r.ticket.category}, ${r.ticket.unit}`;
    if (r.ticket.assignee_phone) return say(r.ticket.assignee_phone, msg);
    return notifyTechs(msg);
  }

  async function techGuard(user) {
    if (users.isTech(user)) return true;
    await say(user.phone, 'Perintah ini khusus petugas IT.');
    return false;
  }

  async function command(user, raw, msg) {
    const phone = user.phone;
    const [cmdRaw, ...rest] = raw.trim().split(/\s+/);
    const cmd = cmdRaw.slice(1).toLowerCase();
    const args = rest.join(' ');
    const [arg1, ...tail] = rest;
    const tailText = tail.join(' ');

    // perintah apa pun selain /trouble menghentikan sesi yang sedang berjalan
    if (cmd !== 'trouble' && cmd !== 'lapor') sessions.clear(phone);

    switch (cmd) {
      case 'trouble':
      case 'lapor':
        sessions.clear(phone);
        return startReport(user);

      case 'menu':
      case 'bantuan':
      case 'help':
        return say(phone, helpText(user));

      case 'profil':
        sessions.set(phone, 'reg_name', { then: 'profile' });
        return say(phone, 'Siapa nama Anda?');

      case 'batal': {
        if (!arg1) return say(phone, 'Laporan dibatalkan. Ketik /trouble untuk mulai lagi.');
        const code = tickets.resolveCode(arg1);
        if (!code) return say(phone, 'Format: /batal IT-20261217-001');
        const r = tickets.cancel(code, phone);
        if (!r.ok) return say(phone, r.error);
        await say(phone, `Tiket ${code} dibatalkan.`);
        return notifyTechs(`Tiket ${code} dibatalkan oleh pelapor.`);
      }

      case 'buka':
        return reopen(user, arg1);

      case 'tiketku':
      case 'status': {
        if (cmd === 'status' && arg1) {
          const code = tickets.resolveCode(arg1);
          const t = code && tickets.byCode(code);
          if (!t) return say(phone, 'Tiket tidak ditemukan. Cek kodenya, atau ketik /tiketku.');
          if (t.reporter_phone !== phone && !users.isTech(user)) return say(phone, 'Tiket itu bukan milik Anda.');
          const last = tickets.events(t.id).slice(-3).map((e) => `- ${fmtTime(e.created_at)}: ${e.to_status}${e.note ? ` (${e.note})` : ''}`);
          return say(phone, `${ticketDetail(t)}\n\nRiwayat terakhir:\n${last.join('\n')}`);
        }
        const list = tickets.listByReporter(phone);
        if (!list.length) return say(phone, 'Anda belum punya tiket. Ketik /trouble untuk melapor.');
        return say(phone, `Tiket terakhir Anda:\n${list.map(ticketLine).join('\n')}`);
      }

      // ----- petugas -----
      case 'daftar': {
        if (!(await techGuard(user))) return;
        const list = tickets.listOpen();
        if (!list.length) return say(phone, 'Tidak ada tiket terbuka.');
        return say(phone, `Tiket terbuka (${list.length}):\n${list.map(ticketLine).join('\n')}`);
      }

      case 'detail': {
        const code = tickets.resolveCode(arg1);
        const t = code && tickets.byCode(code);
        if (!t) return say(phone, 'Format: /detail IT-20261217-001 atau /detail 4');
        if (t.reporter_phone !== phone && !users.isTech(user)) return say(phone, 'Tiket itu bukan milik Anda.');
        const ev = tickets.events(t.id).map((e) => `- ${fmtTime(e.created_at)} ${e.from_status ?? '-'} > ${e.to_status} oleh ${nameOf(e.actor_phone)}${e.note ? `: ${e.note}` : ''}`);
        return say(phone, `${ticketDetail(t)}\n\nRiwayat:\n${ev.join('\n')}`);
      }

      case 'foto': {
        const code = tickets.resolveCode(arg1);
        const t = code && tickets.byCode(code);
        if (!t) return say(phone, 'Format: /foto IT-20261217-001');
        if (t.reporter_phone !== phone && !users.isTech(user)) return say(phone, 'Tiket itu bukan milik Anda.');
        if (!t.attachment || !fs.existsSync(t.attachment)) return say(phone, 'Tiket ini tidak punya foto.');
        return outbox.sendImage(phone, fs.readFileSync(t.attachment), t.code);
      }

      case 'ambil': {
        if (!(await techGuard(user))) return;
        const code = tickets.resolveCode(arg1);
        if (!code) return say(phone, 'Format: /ambil IT-20261217-001 atau /ambil 4');
        const r = tickets.take(code, phone);
        if (!r.ok) return say(phone, r.error);
        await say(phone, `Anda menangani ${code}.\n${ticketDetail(r.ticket)}`);
        await notifyReporter(r.ticket, `Tiket ${code} sedang ditangani oleh ${user.name || 'petugas IT'}.`);
        return notifyTechs(`${code} diambil oleh ${user.name || phone}.`, phone);
      }

      case 'selesai': {
        if (!(await techGuard(user))) return;
        const code = tickets.resolveCode(arg1);
        if (!code) return say(phone, 'Format: /selesai 4 printer sudah diganti toner');
        const r = tickets.finish(code, phone, tailText, { isAdmin: users.isAdmin(user) });
        if (!r.ok) return say(phone, r.error);
        await say(phone, `${code} ditandai selesai.`);
        const rep = r.ticket.reporter_phone;
        const busy = sessions.get(rep);
        let text = `Tiket ${code} selesai ditangani oleh ${user.name || 'petugas IT'}.${tailText ? `\nCatatan: ${tailText}` : ''}`;
        if (!busy) {
          sessions.set(rep, 'confirm_close', { code });
          text += '\n\nSudah beres?\n1. Ya\n2. Belum';
        } else {
          text += `\n\nJika belum beres, ketik /buka ${code}`;
        }
        return say(rep, text);
      }

      case 'tunda': {
        if (!(await techGuard(user))) return;
        const code = tickets.resolveCode(arg1);
        if (!code) return say(phone, 'Format: /tunda 4 menunggu sparepart');
        const r = tickets.hold(code, phone, tailText, { isAdmin: users.isAdmin(user) });
        if (!r.ok) return say(phone, r.error);
        await say(phone, `${code} ditunda.`);
        return notifyReporter(r.ticket, `Tiket ${code} ditunda sementara.${tailText ? `\nAlasan: ${tailText}` : ''}`);
      }

      case 'alih': {
        if (!(await techGuard(user))) return;
        const code = tickets.resolveCode(arg1);
        const target = normalizePhone(tail[0]);
        const targetUser = target && users.get(target);
        if (!code || !targetUser || !users.isTech(targetUser)) return say(phone, 'Format: /alih 4 08123456789 (nomor harus petugas terdaftar)');
        const r = tickets.reassign(code, phone, target);
        if (!r.ok) return say(phone, r.error);
        await say(phone, `${code} dialihkan ke ${targetUser.name || target}.`);
        await say(target, `Anda diberi tiket ${code}.\n${ticketDetail(r.ticket)}`);
        return notifyReporter(r.ticket, `Tiket ${code} kini ditangani oleh ${targetUser.name || 'petugas IT'}.`);
      }

      case 'jaga':
      case 'libur': {
        if (!(await techGuard(user))) return;
        users.setDuty(phone, cmd === 'jaga');
        return say(phone, cmd === 'jaga' ? 'Anda sekarang jaga. Notifikasi tiket baru akan masuk.' : 'Anda libur. Notifikasi tiket baru dimatikan.');
      }

      case 'rekap': {
        if (!(await techGuard(user))) return;
        const start = new Date(clock());
        // awal hari pada zona waktu rumah sakit
        const day = new Intl.DateTimeFormat('en-CA', { timeZone: config.tz }).format(start);
        const offsetMs = new Date(start.toLocaleString('en-US', { timeZone: config.tz })).getTime() - new Date(start.toLocaleString('en-US', { timeZone: 'UTC' })).getTime();
        const since = new Date(new Date(`${day}T00:00:00Z`).getTime() - offsetMs).toISOString();
        const s = tickets.todaySummary(since);
        const open = s.open.map((o) => `${STATUS_LABEL[o.status]}: ${o.n}`).join('\n') || 'Tidak ada tiket terbuka';
        return say(phone, `*Rekap hari ini*\nTiket masuk: ${s.created}\nTiket selesai: ${s.done}\n\n${open}`);
      }

      // ----- admin -----
      case 'tambahpetugas': {
        if (!users.isAdmin(user)) return say(phone, 'Perintah ini khusus admin.');
        const target = normalizePhone(arg1);
        if (!target || target.length < 9 || !tailText) return say(phone, 'Format: /tambahpetugas 08123456789 Budi');
        users.setRole(target, 'tech', tailText);
        db.prepare('UPDATE users SET name = ? WHERE phone = ?').run(tailText, target);
        return say(phone, `${tailText} (${target}) ditambahkan sebagai petugas IT.`);
      }
      case 'hapuspetugas': {
        if (!users.isAdmin(user)) return say(phone, 'Perintah ini khusus admin.');
        const target = normalizePhone(arg1);
        const u = target && users.get(target);
        if (!u || u.role !== 'tech') return say(phone, 'Nomor itu bukan petugas IT biasa.');
        users.setRole(target, 'staff');
        return say(phone, `${u.name || target} tidak lagi menjadi petugas IT.`);
      }
      case 'petugas': {
        if (!users.isAdmin(user)) return say(phone, 'Perintah ini khusus admin.');
        const list = users.listTechs().map((u) => `${u.name || '-'} (${u.phone}) ${u.role}${u.on_duty ? ', jaga' : ', libur'}`);
        return say(phone, list.length ? list.join('\n') : 'Belum ada petugas.');
      }

      default:
        return say(phone, `Perintah /${cmd} tidak dikenal. Ketik /menu untuk daftar perintah.`);
    }
  }

  // ---------- pintu masuk ----------
  // Pesan dari nomor yang sama diproses berurutan. Tanpa ini, dua pesan yang datang
  // berdekatan (misalnya foto lalu teks) bisa saling menyalip dan merusak sesi.
  const tails = new Map();
  function handle(msg) {
    const phone = normalizePhone(msg.from);
    if (!phone) return Promise.resolve();
    const prev = tails.get(phone) || Promise.resolve();
    const run = prev.then(() => process(phone, msg));
    const tail = run.catch(() => {}).then(() => {
      if (tails.get(phone) === tail) tails.delete(phone);
    });
    tails.set(phone, tail);
    return run;
  }

  async function process(phone, msg) {
    if (!allow(phone)) {
      log.warn?.(`[bot] ${phone} melewati batas pesan, diabaikan`);
      return;
    }
    const text = (msg.text ?? '').trim();
    const user = users.touch(phone);
    try {
      if (text.startsWith('/')) return await command(user, text, msg);
      const word = text.toLowerCase();
      if (word === 'trouble' || word === 'lapor') return await command(user, '/trouble', msg);
      if (['menu', 'bantuan', 'help'].includes(word)) return await command(user, '/menu', msg);
      const s = sessions.get(phone);
      if (s) return await step(user, s, text, msg);
      return await say(phone, 'Halo. Ketik /trouble untuk membuat laporan, atau /menu untuk daftar perintah.');
    } catch (e) {
      log.error?.(`[bot] error pada pesan dari ${phone}: ${e.stack || e.message}`);
      await say(phone, 'Maaf, terjadi kesalahan. Coba lagi, atau hubungi IT lewat telepon.');
    }
  }

  // ---------- pengingat dan eskalasi ----------
  async function runReminders() {
    const t = clock().getTime();
    for (const priority of ['Biasa', 'Mendesak']) {
      const k = priority === 'Mendesak' ? 0.5 : 1;
      const remindBefore = new Date(t - config.reminderMinutes * k * 60_000).toISOString();
      const escalateBefore = new Date(t - config.escalateMinutes * k * 60_000).toISOString();
      for (const tk of tickets.needReminder(remindBefore, priority)) {
        tickets.markReminded(tk.id);
        await notifyTechs(`*Pengingat:* ${tk.code} [${tk.priority}] belum diambil.\n${tk.category}, ${tk.unit}\nBalas /ambil ${tk.code.split('-')[2].replace(/^0+/, '')}`);
      }
      for (const tk of tickets.needEscalation(escalateBefore, priority)) {
        tickets.markEscalated(tk.id);
        const admins = users.listAdmins();
        await Promise.all(admins.map((a) => say(a.phone, `*Eskalasi:* ${tk.code} [${tk.priority}] belum diambil lebih dari ${Math.round(config.escalateMinutes * k)} menit.\n${tk.category}, ${tk.unit}`)));
      }
    }
  }

  return { handle, runReminders, users, tickets, sessions };
}
