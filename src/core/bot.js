import fs from 'node:fs';
import path from 'node:path';
import { createUsers, normalizePhone } from './users.js';
import { createTickets, STATUS_LABEL } from './tickets.js';
import { createNotifier, createSettings } from './notifier.js';

/**
 * Otak bot. Tidak tahu apa pun tentang WhatsApp.
 * Menerima pesan masuk lewat handle(msg) dan mengirim balasan lewat outbox.
 *
 * msg = { from, chat?, text, hasImage?, getMedia?: () => Promise<Buffer> }
 * chat diisi id grup jika pesan datang dari grup WhatsApp.
 */
export function createBot({ db, outbox, config, clock = () => new Date(), log = console, health = null }) {
  const users = createUsers(db, clock);
  const tickets = createTickets(db, { tz: config.tz, clock });
  const units = config.units;
  const categories = config.categories;
  const devices = config.devices || [];
  const categoryOf = (name) => categories.find((c) => c.name === name);
  const needsApproval = (name) => !!categoryOf(name)?.requiresApproval;
  const startedAt = clock();

  users.ensureAdmins(config.adminPhones);

  // ---------- util ----------
  const say = (to, text) => outbox.send(to, text, { priority: 'high' });
  const makeReply = (to) => Object.assign((text) => say(to, text), { to });
  const fmtTime = (iso) =>
    new Date(iso).toLocaleString('id-ID', { timeZone: config.tz, dateStyle: 'medium', timeStyle: 'short' });
  const nameOf = (phone) => users.get(phone)?.name || phone;
  const numbered = (list) => list.map((x, i) => `${i + 1}. ${x.name ?? x}`).join('\n');
  const shortNo = (code) => String(Number.parseInt(code.split('-')[2], 10));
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
      `Kategori: ${t.category}${needsApproval(t.category) ? ' (perlu persetujuan atasan unit)' : ''}`,
      `Unit: ${t.unit}`,
      ...(t.device ? [`Perangkat: ${t.device}`] : []),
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
      'Atau langsung: /trouble printer farmasi tidak bisa cetak',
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
      base.push(
        '',
        '*Admin*',
        '/tambahpetugas <nomor> <nama>',
        '/hapuspetugas <nomor>',
        '/petugas',
        '/kondisi : cek kondisi bot',
        '/pasanggrup : ketik di grup IT untuk menjadikannya grup notifikasi',
        '/lepasgrup : kembali ke notifikasi pribadi',
      );
    }
    return base.join('\n');
  }

  // ---------- notifikasi ----------
  const settings = createSettings(db);
  const clip = (t, n) => (t.length > n ? `${t.slice(0, n - 1)}...` : t);
  const notifier = createNotifier({
    outbox,
    users,
    settings,
    getTicket: (code) => tickets.byCode(code),
    batchMs: config.batchSeconds * 1000,
    urgentDm: config.urgentDm,
    log,
    format: {
      one: (t) =>
        `*Tiket baru ${t.code}* [${t.priority}]\n${t.category} | ${t.unit}${t.device ? ` | ${t.device}` : ''}\nPelapor: ${t.reporter_name || '-'} (${t.reporter_phone})\n${t.description}${
          t.attachment ? '\n(ada foto, ketik /foto ' + shortNo(t.code) + ')' : ''
        }${needsApproval(t.category) ? '\n(Koreksi data: perlu persetujuan atasan unit sebelum dikerjakan)' : ''}\n\nBalas */ambil ${shortNo(t.code)}* untuk menangani.`,
      many: (list) =>
        `*${list.length} tiket baru*\n${list
          .map((t) => `*#${shortNo(t.code)}* ${t.category}, ${t.unit}${t.device ? ` (${t.device})` : ''}${needsApproval(t.category) ? ' [perlu persetujuan]' : ''}\n   ${clip(t.description, 70)}`)
          .join('\n')}\n\nAmbil dengan /ambil <nomor>, contoh */ambil ${shortNo(list[0].code)}*`,
    },
  });
  const notifyTechs = (text, exceptPhone) => notifier.team(text, { except: exceptPhone });

  const notifyReporter = (t, text) => say(t.reporter_phone, text);

  // ---------- alur pelapor ----------
  const findDevice = (code) => devices.find((d) => d.code.toLowerCase() === String(code).toLowerCase());
  /** "PC-FARMASI-01 printer macet" menjadi { device, text }. Kode yang tidak dikenal dianggap teks biasa. */
  function splitDevice(text) {
    const m = String(text ?? '').match(/^(\S+)\s*([\s\S]*)$/);
    const device = m && findDevice(m[1]);
    return device ? { device, text: m[2].trim() } : { device: null, text: String(text ?? '').trim() };
  }
  const contactLine = () => `Simpan nomor ini sebagai "${config.contactName}" agar mudah dicari.`;
  const unitList = () => `Balas dengan nama dan nomor unit Anda.\nContoh: Ani 5\n\n${numbered(units)}`;
  const deviceName = (d) => d.label || d.code;

  /** "Ani 5", "Ani, 5" atau "5 Ani" menjadi { name, unit } */
  function parseProfile(text) {
    const m = text.match(/^(.*?)[\s,]+(\d{1,2})$/) || text.match(/^(\d{1,2})[\s,]+(.*)$/);
    if (!m) return null;
    const [rawName, num] = /^\d/.test(m[1]) ? [m[2], m[1]] : [m[1], m[2]];
    const unit = units[Number(num) - 1];
    const name = rawName.trim().replace(/,+$/, '').trim();
    if (!unit || name.length < 2 || name.length > 60) return null;
    return { name, unit: unit.name };
  }

  const escapeRe = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  /** Kata pendek harus cocok utuh (lan, pc). Kata panjang cocok dari awal kata (print, printer). */
  function hasWord(text, w) {
    const left = '(^|[^a-z0-9])';
    const re = new RegExp(w.length >= 5 ? `${left}${escapeRe(w)}` : `${left}${escapeRe(w)}([^a-z0-9]|$)`);
    return re.test(text);
  }

  const weak = new Set(config.keywords?.weak || []);
  function detectCategory(text, fallbackName) {
    const t = text.toLowerCase();
    let best = null;
    let bestScore = 0;
    for (const c of categories) {
      const words = config.keywords?.categories?.[c.name] || [];
      // Kata umum seperti "simedic" hanya setengah nilai, supaya tidak menyaingi kata yang spesifik.
      const score = words.reduce((sum, w) => (hasWord(t, w) ? sum + (weak.has(w) ? 0.5 : 1) : sum), 0);
      if (score > bestScore) {
        best = c;
        bestScore = score;
      }
    }
    return (
      best ||
      (fallbackName && categories.find((c) => c.name === fallbackName)) ||
      categories.find((c) => c.name === 'Lainnya') ||
      categories.at(-1)
    );
  }

  function isUrgent(text, unitName, cat) {
    const unit = units.find((u) => u.name === unitName);
    if (unit?.critical && cat?.critical) return true;
    const t = text.toLowerCase();
    return (config.keywords?.urgent || []).some((w) => hasWord(t, w));
  }

  async function saveFile(msg, file) {
    if (!msg.hasImage || !msg.getMedia) return null;
    try {
      const buf = await msg.getMedia();
      fs.mkdirSync(config.mediaDir, { recursive: true });
      fs.writeFileSync(file, buf);
      return file;
    } catch (e) {
      log.error?.(`[media] gagal simpan lampiran: ${e.message}`);
      return null;
    }
  }

  async function createReport(user, rawText, msg = {}, pendingFile = null, device = null) {
    const description = rawText || '(hanya foto, tanpa keterangan)';
    const unit = device?.unit || user.unit;
    const cat = detectCategory(description, device?.category);
    const urgent = isUrgent(description, unit, cat);
    const since = new Date(clock().getTime() - 24 * 3600_000).toISOString();
    const similar = tickets.findSimilarOpen(unit, cat.name, since);

    const t = tickets.create({
      reporter: user,
      unit,
      category: cat.name,
      device: device?.code,
      priority: urgent ? 'Mendesak' : 'Biasa',
      description,
    });

    let file = null;
    if (pendingFile && fs.existsSync(pendingFile)) {
      file = path.join(config.mediaDir, `${t.code}.jpg`);
      fs.renameSync(pendingFile, file);
    } else {
      file = await saveFile(msg, path.join(config.mediaDir, `${t.code}.jpg`));
    }
    if (file) db.prepare('UPDATE tickets SET attachment = ? WHERE id = ?').run(file, t.id);

    sessions.clear(user.phone);
    const lines = [
      `Tiket tercatat: *${t.code}*`,
      ...(device ? [`Perangkat: ${deviceName(device)}`] : []),
      `Kategori: ${t.category}`,
      `Prioritas: ${t.priority}${urgent ? ' (otomatis)' : ''}`,
      'Petugas IT sudah diberi tahu.',
    ];
    if (similar) lines.push(`Catatan: ada tiket serupa dari unit Anda (${similar.code}). Tiket ini tetap diproses.`);
    if (cat.replyNote) lines.push('', cat.replyNote);
    if (!urgent && !cat.requiresApproval) {
      sessions.set(user.phone, 'upgrade', { code: t.code });
      lines.push('', 'Balas *1* jika sangat mendesak (pekerjaan terhenti atau pasien terdampak).');
    }
    // Antrekan balasan ke pelapor lebih dulu, lalu langsung masukkan tiket ke tampungan
    // notifikasi tanpa menunggu balasan terkirim, supaya tiket yang berdekatan tergabung.
    const replied = say(user.phone, lines.join('\n'));
    notifier.newTicket(tickets.byCode(t.code));
    await replied;
  }

  async function startReport(user, argsText, msg) {
    const phone = user.phone;
    const { device, text: body } = splitDevice(argsText);
    // Dari perangkat bertanda QR, unit sudah diketahui sehingga cukup nama.
    const needProfile = device ? !user.name : !user.name || !user.unit;
    if (needProfile) {
      const pendingFile = msg.hasImage ? await saveFile(msg, path.join(config.mediaDir, `pending-${phone}.jpg`)) : null;
      sessions.set(phone, 'reg', { then: 'report', pending: body, pendingFile, device: device?.code });
      return say(
        phone,
        device
          ? `Halo. Kenalan dulu, cukup sekali.\nTulis nama Anda saja. Unit terbaca dari perangkat: ${device.unit}.\n${contactLine()}`
          : `Halo. Kenalan dulu, cukup sekali.\n${contactLine()}\n${unitList()}`,
      );
    }
    if (body || msg.hasImage) return createReport(user, body, msg, null, device);
    sessions.set(phone, 'desc', { device: device?.code });
    return say(
      phone,
      device
        ? `Halo ${user.name}.\nApa masalah pada ${deviceName(device)}? Tulis singkat (menu dan pesan error bila ada), boleh kirim foto.\nJangan kirim data pasien, termasuk di foto layar.`
        : `Halo ${user.name} (${user.unit}).\nApa masalahnya? Tulis singkat (menu dan pesan error bila ada), boleh kirim foto.\nJangan kirim data pasien, termasuk di foto layar.`,
    );
  }

  // ---------- langkah sesi ----------
  async function step(user, s, text, msg) {
    const phone = user.phone;
    const d = s.data;
    switch (s.step) {
      case 'reg': {
        const dev = d.device ? findDevice(d.device) : null;
        let profile;
        if (dev) {
          const name = text.trim();
          profile = name.length >= 2 && name.length <= 60 && !/^\d+$/.test(name) ? { name, unit: dev.unit } : null;
          if (!profile) return say(phone, 'Tulis nama Anda saja, misalnya: Ani');
        } else {
          profile = parseProfile(text);
          if (!profile) return say(phone, 'Format: nama lalu nomor unit. Contoh: Ani 5');
        }
        users.setProfile(phone, profile.name, profile.unit);
        const fresh = users.get(phone);
        sessions.clear(phone);
        if (d.then !== 'report') return say(phone, `Profil tersimpan: ${profile.name}, ${profile.unit}.`);
        if (d.pending || d.pendingFile) return createReport(fresh, d.pending || '', {}, d.pendingFile, dev);
        sessions.set(phone, 'desc', { device: d.device });
        return say(
          phone,
          dev
            ? `Terima kasih ${profile.name}.\nApa masalah pada ${deviceName(dev)}? Tulis singkat (menu dan pesan error bila ada), boleh kirim foto.\nJangan kirim data pasien, termasuk di foto layar.`
            : `Terima kasih ${profile.name}.\nApa masalahnya? Tulis singkat (menu dan pesan error bila ada), boleh kirim foto.\nJangan kirim data pasien, termasuk di foto layar.`,
        );
      }
      case 'desc': {
        if (!text && !msg.hasImage) return say(phone, 'Tulis masalahnya singkat, atau kirim foto dengan keterangan.');
        if (text.length > 1000) return say(phone, 'Terlalu panjang. Ringkas maksimal 1000 karakter.');
        return createReport(user, text, msg, null, d.device ? findDevice(d.device) : null);
      }
      case 'upgrade': {
        sessions.clear(phone);
        if (text !== '1') return say(phone, 'Halo. Ketik /trouble untuk membuat laporan, atau /menu untuk daftar perintah.');
        const r = tickets.raisePriority(d.code, phone);
        if (!r.ok) return say(phone, r.error);
        await say(phone, `Prioritas ${d.code} dinaikkan menjadi *Mendesak*.`);
        notifier.team(`*Prioritas naik ${d.code}* menjadi Mendesak.\n${r.ticket.category}, ${r.ticket.unit}\nBalas */ambil ${shortNo(d.code)}* untuk menangani.`, { urgent: true });
        return;
      }
      case 'confirm_close': {
        if (text === '1') {
          sessions.set(phone, 'rate', { code: d.code });
          return say(phone, 'Terima kasih. Jika berkenan, beri nilai 1 sampai 5 (5 terbaik). Abaikan jika tidak mau.');
        }
        if (text === '2') {
          sessions.clear(phone);
          return reopen(user, d.code);
        }
        return say(phone, 'Balas 1 (sudah beres) atau 2 (belum beres).');
      }
      case 'rate': {
        sessions.clear(phone);
        const n = Number.parseInt(text, 10);
        if (!(n >= 1 && n <= 5) || String(n) !== text) {
          return say(phone, 'Halo. Ketik /trouble untuk membuat laporan, atau /menu untuk daftar perintah.');
        }
        tickets.setRating(d.code, n);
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
    if (r.ticket.assignee_phone && !notifier.groupId()) return say(r.ticket.assignee_phone, msg);
    notifyTechs(msg);
  }

  async function techGuard(user, reply) {
    if (users.isTech(user)) return true;
    await reply('Perintah ini khusus petugas IT.');
    return false;
  }

  async function command(user, raw, msg, reply = makeReply(user.phone)) {
    const inGroup = reply.to !== user.phone;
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
        return startReport(user, args, msg);

      case 'menu':
      case 'bantuan':
      case 'help':
        return reply(helpText(user));

      case 'profil':
        sessions.set(phone, 'reg', { then: 'profile' });
        return reply(unitList());

      case 'batal': {
        if (!arg1) return reply('Laporan dibatalkan. Ketik /trouble untuk mulai lagi.');
        const code = tickets.resolveCode(arg1);
        if (!code) return reply('Format: /batal IT-20261217-001');
        const r = tickets.cancel(code, phone);
        if (!r.ok) return reply(r.error);
        await reply(`Tiket ${code} dibatalkan.`);
        notifyTechs(`Tiket ${code} dibatalkan oleh pelapor.`);
        return;
      }

      case 'buka':
        return reopen(user, arg1);

      case 'tiketku':
      case 'status': {
        if (cmd === 'status' && arg1) {
          const code = tickets.resolveCode(arg1);
          const t = code && tickets.byCode(code);
          if (!t) return reply('Tiket tidak ditemukan. Cek kodenya, atau ketik /tiketku.');
          if (t.reporter_phone !== phone && !users.isTech(user)) return reply('Tiket itu bukan milik Anda.');
          const last = tickets.events(t.id).slice(-3).map((e) => `- ${fmtTime(e.created_at)}: ${e.to_status}${e.note ? ` (${e.note})` : ''}`);
          return reply(`${ticketDetail(t)}\n\nRiwayat terakhir:\n${last.join('\n')}`);
        }
        const list = tickets.listByReporter(phone);
        if (!list.length) return reply('Anda belum punya tiket. Ketik /trouble untuk melapor.');
        return reply(`Tiket terakhir Anda:\n${list.map(ticketLine).join('\n')}`);
      }

      // ----- petugas -----
      case 'daftar': {
        if (!(await techGuard(user, reply))) return;
        const list = tickets.listOpen();
        if (!list.length) return reply('Tidak ada tiket terbuka.');
        return reply(`Tiket terbuka (${list.length}):\n${list.map(ticketLine).join('\n')}`);
      }

      case 'detail': {
        const code = tickets.resolveCode(arg1);
        const t = code && tickets.byCode(code);
        if (!t) return reply('Format: /detail IT-20261217-001 atau /detail 4');
        if (t.reporter_phone !== phone && !users.isTech(user)) return reply('Tiket itu bukan milik Anda.');
        const ev = tickets.events(t.id).map((e) => `- ${fmtTime(e.created_at)} ${e.from_status ?? '-'} > ${e.to_status} oleh ${nameOf(e.actor_phone)}${e.note ? `: ${e.note}` : ''}`);
        return reply(`${ticketDetail(t)}\n\nRiwayat:\n${ev.join('\n')}`);
      }

      case 'foto': {
        const code = tickets.resolveCode(arg1);
        const t = code && tickets.byCode(code);
        if (!t) return reply('Format: /foto IT-20261217-001');
        if (t.reporter_phone !== phone && !users.isTech(user)) return reply('Tiket itu bukan milik Anda.');
        if (!t.attachment || !fs.existsSync(t.attachment)) return reply('Tiket ini tidak punya foto.');
        return outbox.sendImage(reply.to, fs.readFileSync(t.attachment), t.code);
      }

      case 'ambil': {
        if (!(await techGuard(user, reply))) return;
        const code = tickets.resolveCode(arg1);
        if (!code) return reply('Format: /ambil IT-20261217-001 atau /ambil 4');
        const r = tickets.take(code, phone);
        if (!r.ok) return reply(r.error);
        await reply(inGroup ? `*${user.name || phone}* mengambil ${code}.` : `Anda menangani ${code}.\n${ticketDetail(r.ticket)}`);
        await notifyReporter(r.ticket, `Tiket ${code} sedang ditangani oleh ${user.name || 'petugas IT'}.`);
        // Di grup semua petugas sudah melihat balasan di atas, jadi tidak perlu pesan tambahan.
        if (!inGroup) notifyTechs(`${code} diambil oleh ${user.name || phone}.`, phone);
        return;
      }

      case 'selesai': {
        if (!(await techGuard(user, reply))) return;
        const code = tickets.resolveCode(arg1);
        if (!code) return reply('Format: /selesai 4 printer sudah diganti toner');
        const target = tickets.byCode(code);
        if (target && needsApproval(target.category) && tailText.length < 8) {
          return reply(
            `${code} adalah koreksi data. Catatan wajib diisi: data yang diubah dan siapa yang menyetujui.\nContoh: /selesai ${shortNo(code)} tanggal lahir diubah di modul pendaftaran, disetujui Ns. Rina`,
          );
        }
        const r = tickets.finish(code, phone, tailText, { isAdmin: users.isAdmin(user) });
        if (!r.ok) return reply(r.error);
        await reply(inGroup ? `${code} diselesaikan oleh *${user.name || phone}*.` : `${code} ditandai selesai.`);
        const rep = r.ticket.reporter_phone;
        const busyS = sessions.get(rep);
        const busy = busyS && busyS.step !== 'upgrade';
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
        if (!(await techGuard(user, reply))) return;
        const code = tickets.resolveCode(arg1);
        if (!code) return reply('Format: /tunda 4 menunggu sparepart');
        const r = tickets.hold(code, phone, tailText, { isAdmin: users.isAdmin(user) });
        if (!r.ok) return reply(r.error);
        await reply(`${code} ditunda.`);
        return notifyReporter(r.ticket, `Tiket ${code} ditunda sementara.${tailText ? `\nAlasan: ${tailText}` : ''}`);
      }

      case 'alih': {
        if (!(await techGuard(user, reply))) return;
        const code = tickets.resolveCode(arg1);
        const target = normalizePhone(tail[0]);
        const targetUser = target && users.get(target);
        if (!code || !targetUser || !users.isTech(targetUser)) return reply('Format: /alih 4 08123456789 (nomor harus petugas terdaftar)');
        const r = tickets.reassign(code, phone, target);
        if (!r.ok) return reply(r.error);
        await reply(`${code} dialihkan ke ${targetUser.name || target}.`);
        await say(target, `Anda diberi tiket ${code}.\n${ticketDetail(r.ticket)}`);
        return notifyReporter(r.ticket, `Tiket ${code} kini ditangani oleh ${targetUser.name || 'petugas IT'}.`);
      }

      case 'jaga':
      case 'libur': {
        if (!(await techGuard(user, reply))) return;
        users.setDuty(phone, cmd === 'jaga');
        const who = inGroup ? `${user.name || phone}` : 'Anda';
        return reply(cmd === 'jaga' ? `${who} sekarang jaga.` : `${who} libur. Notifikasi pribadi dimatikan.`);
      }

      case 'rekap': {
        if (!(await techGuard(user, reply))) return;
        const start = new Date(clock());
        // awal hari pada zona waktu rumah sakit
        const day = new Intl.DateTimeFormat('en-CA', { timeZone: config.tz }).format(start);
        const offsetMs = new Date(start.toLocaleString('en-US', { timeZone: config.tz })).getTime() - new Date(start.toLocaleString('en-US', { timeZone: 'UTC' })).getTime();
        const since = new Date(new Date(`${day}T00:00:00Z`).getTime() - offsetMs).toISOString();
        const s = tickets.todaySummary(since);
        const open = s.open.map((o) => `${STATUS_LABEL[o.status]}: ${o.n}`).join('\n') || 'Tidak ada tiket terbuka';
        return reply(`*Rekap hari ini*\nTiket masuk: ${s.created}\nTiket selesai: ${s.done}\n\n${open}`);
      }

      // ----- admin -----
      case 'tambahpetugas': {
        if (!users.isAdmin(user)) return reply('Perintah ini khusus admin.');
        const target = normalizePhone(arg1);
        if (!target || target.length < 9 || !tailText) return reply('Format: /tambahpetugas 08123456789 Budi');
        users.setRole(target, 'tech', tailText);
        db.prepare('UPDATE users SET name = ? WHERE phone = ?').run(tailText, target);
        return reply(`${tailText} (${target}) ditambahkan sebagai petugas IT.`);
      }
      case 'hapuspetugas': {
        if (!users.isAdmin(user)) return reply('Perintah ini khusus admin.');
        const target = normalizePhone(arg1);
        const u = target && users.get(target);
        if (!u || u.role !== 'tech') return reply('Nomor itu bukan petugas IT biasa.');
        users.setRole(target, 'staff');
        return reply(`${u.name || target} tidak lagi menjadi petugas IT.`);
      }
      case 'kondisi': {
        if (!users.isAdmin(user)) return reply('Perintah ini khusus admin.');
        const hrs = (clock().getTime() - startedAt.getTime()) / 3_600_000;
        const lines = [
          '*Kondisi bot*',
          `WhatsApp: ${health ? (health.connected() ? 'terhubung' : 'TERPUTUS') : 'tidak diketahui'}`,
          `Menyala sejak: ${fmtTime(startedAt.toISOString())} (${hrs < 1 ? `${Math.round(hrs * 60)} menit` : `${hrs.toFixed(1)} jam`})`,
          `Antrean kirim: ${outbox.pending?.() ?? 0} pesan`,
          `Tiket terbuka: ${tickets.listOpen(1000).length}`,
          `Petugas jaga: ${users.notifyTargets().length}`,
          `Grup IT: ${notifier.groupId() ? 'terpasang' : 'belum dipasang'}`,
        ];
        return reply(lines.join('\n'));
      }

      case 'petugas': {
        if (!users.isAdmin(user)) return reply('Perintah ini khusus admin.');
        const list = users.listTechs().map((u) => `${u.name || '-'} (${u.phone}) ${u.role}${u.on_duty ? ', jaga' : ', libur'}`);
        return reply(list.length ? list.join('\n') : 'Belum ada petugas.');
      }

      default:
        return reply(`Perintah /${cmd} tidak dikenal. Ketik /menu untuk daftar perintah.`);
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
    const run = prev.then(() => (msg.chat ? groupMessage(phone, msg) : processMessage(phone, msg)));
    const tail = run.catch(() => {}).then(() => {
      if (tails.get(phone) === tail) tails.delete(phone);
    });
    tails.set(phone, tail);
    return run;
  }

  /**
   * Pesan dari grup. Hanya perintah (diawali /) dari petugas terdaftar di grup IT yang diproses.
   * Obrolan biasa di grup diabaikan supaya bot tidak ramai.
   */
  async function groupMessage(phone, msg) {
    const text = (msg.text ?? '').trim();
    if (!text.startsWith('/')) return;
    if (!allow(phone)) return;
    const user = users.get(phone);
    const cmd = text.split(/\s+/)[0].slice(1).toLowerCase();
    const reply = makeReply(msg.chat);
    try {
      if (cmd === 'pasanggrup') {
        if (!users.isAdmin(user)) return reply('Hanya admin yang bisa memasang grup IT.');
        settings.set('it_group', msg.chat);
        return reply('Grup ini sekarang menjadi grup IT. Notifikasi tiket akan masuk ke sini.');
      }
      if (msg.chat !== notifier.groupId()) return; // grup lain diabaikan
      if (!users.isTech(user)) return;
      if (cmd === 'lepasgrup') {
        if (!users.isAdmin(user)) return reply('Hanya admin yang bisa melepas grup IT.');
        settings.del('it_group');
        return reply('Grup IT dilepas. Notifikasi kembali dikirim ke chat pribadi petugas.');
      }
      if (cmd === 'trouble' || cmd === 'lapor') return reply('Untuk melapor, chat nomor bot secara pribadi.');
      return await command(user, text, msg, reply);
    } catch (e) {
      log.error?.(`[bot] error pada pesan grup dari ${phone}: ${e.stack || e.message}`);
      await reply('Maaf, terjadi kesalahan. Coba lagi.');
    }
  }

  async function processMessage(phone, msg) {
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
    const due = [];
    for (const priority of ['Biasa', 'Mendesak']) {
      const k = priority === 'Mendesak' ? 0.5 : 1;
      const remindBefore = new Date(t - config.reminderMinutes * k * 60_000).toISOString();
      const escalateBefore = new Date(t - config.escalateMinutes * k * 60_000).toISOString();
      for (const tk of tickets.needReminder(remindBefore, priority)) {
        tickets.markReminded(tk.id);
        due.push(tk);
      }
      for (const tk of tickets.needEscalation(escalateBefore, priority)) {
        tickets.markEscalated(tk.id);
        const admins = users.listAdmins();
        await Promise.all(admins.map((a) => say(a.phone, `*Eskalasi:* ${tk.code} [${tk.priority}] belum diambil lebih dari ${Math.round(config.escalateMinutes * k)} menit.\n${tk.category}, ${tk.unit}`)));
      }
    }
    if (due.length) {
      // Semua pengingat digabung jadi satu pesan.
      const lines = due.map((tk) => `*#${shortNo(tk.code)}* [${tk.priority}] ${tk.category}, ${tk.unit}`);
      notifier.team(`*Pengingat:* ${due.length} tiket belum diambil\n${lines.join('\n')}\n\nBalas /ambil <nomor>`, {
        urgent: due.some((tk) => tk.priority === 'Mendesak'),
      });
    }
  }

  return { handle, runReminders, users, tickets, sessions, notifier, settings };
}
