import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { loadConfig } from '../src/config.js';
import { createBot } from '../src/core/bot.js';
import { createOutbox } from '../src/core/outbox.js';
import { createMemoryGateway } from '../src/gateway/memory.js';

const STAFF = '6281200000001';
const STAFF2 = '6281200000002';
const TECH = '6281300000001';
const TECH2 = '6281300000002';
const ADMIN = '6281400000001';

function setup() {
  let now = new Date('2026-12-17T02:00:00Z'); // 09.00 WIB
  const clock = () => now;
  const config = { ...loadConfig({ ADMIN_PHONES: ADMIN, SEND_DELAY_MS: '0', MAX_MSG_PER_MINUTE: '100' }), dbPath: ':memory:' };
  const db = openDb(':memory:');
  const gw = createMemoryGateway();
  const outbox = createOutbox(gw, { delayMs: 0, log: { error() {} } });
  const quiet = { info() {}, warn() {}, error: (m) => console.error(m) };
  const bot = createBot({ db, outbox, config, clock, log: quiet });
  const say = async (from, text) => {
    await bot.handle({ from, text });
    await outbox.flush();
  };
  return { bot, gw, say, db, advance: (min) => (now = new Date(now.getTime() + min * 60000)) };
}

async function makeTechs(t) {
  await t.say(ADMIN, '/tambahpetugas 081300000001 Budi');
  await t.say(ADMIN, '/tambahpetugas 081300000002 Sari');
}

// daftar sekali: "/trouble" lalu "<nama> <nomor unit>". Unit 4 = Rawat Jalan (tidak kritis), 1 = IGD (kritis).
async function register(t, phone, profile) {
  await t.say(phone, '/trouble');
  await t.say(phone, profile);
}
async function lapor(t, phone, text, profile = 'Ani 4') {
  await register(t, phone, profile);
  await t.say(phone, text);
}

test('pelapor baru: daftar 1 pesan, tulis masalah 1 pesan, tiket jadi', async () => {
  const t = setup();
  await makeTechs(t);
  await t.say(STAFF, '/trouble');
  assert.match(t.gw.last(STAFF), /Kenalan dulu/);
  await t.say(STAFF, 'Ani 5');
  assert.match(t.gw.last(STAFF), /Apa masalahnya/);
  await t.say(STAFF, 'Printer etiket tidak mau cetak');
  assert.match(t.gw.last(STAFF), /IT-20261217-001/);
  assert.match(t.gw.last(STAFF), /Kategori: Printer \/ Scanner/);
  assert.match(t.gw.last(TECH), /Tiket baru IT-20261217-001/);
  assert.match(t.gw.last(TECH2), /Tiket baru IT-20261217-001/);
});

test('pelapor lama: satu pesan "/trouble <masalah>" langsung jadi tiket', async () => {
  const t = setup();
  await makeTechs(t);
  await register(t, STAFF, 'Ani 5');
  await t.say(STAFF, 'Printer etiket tidak mau cetak'); // tiket 1
  await t.say(STAFF, '/trouble komputer kasir hang');
  assert.match(t.gw.last(STAFF), /IT-20261217-002/);
  assert.match(t.gw.last(STAFF), /Kategori: Komputer \/ Laptop/);
});

test('pelapor baru yang langsung menulis masalah: masalah disimpan lalu tiket jadi setelah daftar', async () => {
  const t = setup();
  await makeTechs(t);
  await t.say(STAFF, '/trouble printer farmasi tidak bisa cetak');
  assert.match(t.gw.last(STAFF), /Kenalan dulu/);
  assert.equal(t.db.prepare('SELECT COUNT(*) n FROM tickets').get().n, 0);
  await t.say(STAFF, 'Ani 5');
  assert.match(t.gw.last(STAFF), /IT-20261217-001/);
  assert.equal(t.db.prepare('SELECT description FROM tickets').get().description, 'printer farmasi tidak bisa cetak');
});

test('format pendaftaran salah ditanya ulang, dua urutan diterima', async () => {
  const t = setup();
  await t.say(STAFF, '/trouble');
  await t.say(STAFF, 'Ani');
  assert.match(t.gw.last(STAFF), /Format: nama lalu nomor unit/);
  await t.say(STAFF, 'Ani 99');
  assert.match(t.gw.last(STAFF), /Format: nama lalu nomor unit/);
  await t.say(STAFF, '5 Ani Putri');
  assert.match(t.gw.last(STAFF), /Apa masalahnya/);
  assert.equal(t.bot.users.get(STAFF).name, 'Ani Putri');
  assert.equal(t.bot.users.get(STAFF).unit, 'Farmasi');
});

test('kategori terdeteksi dari kata kunci, tanpa kecocokan jadi Lainnya', async () => {
  const t = setup();
  await makeTechs(t);
  await register(t, STAFF, 'Ani 4');
  const cases = [
    ['wifi poli putus terus', 'Jaringan / Internet / WiFi'],
    ['tidak bisa login simrs', 'SIMRS / Aplikasi'],
    ['kabel lan lepas', 'Jaringan / Internet / WiFi'],
    ['mouse rusak', 'Komputer / Laptop'],
    ['lampu ruangan mati', 'Lainnya'],
    ['pelan sekali', 'Lainnya'], // "lan" di dalam kata tidak boleh dianggap jaringan
  ];
  for (const [text, want] of cases) {
    await t.say(STAFF, `/trouble ${text}`);
    assert.match(t.gw.last(STAFF), new RegExp(`Kategori: ${want.replace(/[/]/g, '\\/')}`), text);
  }
});

test('unit IGD + jaringan otomatis mendesak, kata "darurat" juga', async () => {
  const t = setup();
  await makeTechs(t);
  await register(t, STAFF, 'Ani 1'); // IGD
  await t.say(STAFF, 'WiFi putus');
  assert.match(t.gw.last(STAFF), /Prioritas: Mendesak \(otomatis\)/);
  assert.match(t.gw.last(TECH), /\[Mendesak\]/);
  await register(t, STAFF2, 'Rina 4');
  await t.say(STAFF2, 'kondisi darurat, printer mati total');
  assert.match(t.gw.last(STAFF2), /Mendesak/);
});

test('prioritas biasa bisa dinaikkan pelapor dengan membalas 1', async () => {
  const t = setup();
  await makeTechs(t);
  await lapor(t, STAFF, 'printer rusak');
  assert.match(t.gw.last(STAFF), /Prioritas: Biasa/);
  assert.match(t.gw.last(STAFF), /Balas \*1\* jika sangat mendesak/);
  await t.say(STAFF, '1');
  assert.match(t.gw.last(STAFF), /dinaikkan menjadi \*Mendesak\*/);
  assert.match(t.gw.last(TECH), /Prioritas naik/);
  assert.equal(t.db.prepare('SELECT priority FROM tickets').get().priority, 'Mendesak');
  // riwayat mencatat kenaikan prioritas
  assert.equal(t.db.prepare('SELECT COUNT(*) n FROM ticket_events').get().n, 2);
});

test('balasan selain 1 setelah tiket tidak membuat tiket baru', async () => {
  const t = setup();
  await makeTechs(t);
  await lapor(t, STAFF, 'printer rusak');
  await t.say(STAFF, 'terima kasih');
  assert.equal(t.db.prepare('SELECT COUNT(*) n FROM tickets').get().n, 1);
  assert.match(t.gw.last(STAFF), /Ketik \/trouble/);
});

test('hanya satu petugas yang bisa mengambil tiket', async () => {
  const t = setup();
  await makeTechs(t);
  await lapor(t, STAFF, 'pc hang');
  await t.say(TECH, '/ambil 1');
  assert.match(t.gw.last(TECH), /Anda menangani IT-20261217-001/);
  assert.match(t.gw.last(STAFF), /sedang ditangani oleh Budi/);
  await t.say(TECH2, '/ambil 1');
  assert.match(t.gw.last(TECH2), /sudah diambil petugas lain/);
  await t.say(TECH2, '/selesai 1 coba');
  assert.match(t.gw.last(TECH2), /ditangani petugas lain/);
});

test('selesai, konfirmasi belum beres membuka tiket lagi, lalu selesai dan nilai', async () => {
  const t = setup();
  await makeTechs(t);
  await lapor(t, STAFF, 'pc hang');
  await t.say(TECH, '/ambil 1');
  await t.say(TECH, '/selesai 1 restart dan bersihkan cache');
  assert.match(t.gw.last(STAFF), /Sudah beres\?/);
  await t.say(STAFF, '2');
  assert.match(t.gw.last(STAFF), /dibuka kembali/);
  assert.match(t.gw.last(TECH), /dibuka kembali/);
  await t.say(TECH, '/selesai 1 ganti RAM');
  await t.say(STAFF, '1');
  await t.say(STAFF, '5');
  const row = t.db.prepare('SELECT status, rating FROM tickets WHERE code = ?').get('IT-20261217-001');
  assert.deepEqual({ ...row }, { status: 'SELESAI', rating: 5 });
  const events = t.db.prepare('SELECT to_status FROM ticket_events ORDER BY id').all().map((e) => e.to_status);
  assert.deepEqual(events, ['BARU', 'DIPROSES', 'SELESAI', 'DIPROSES', 'SELESAI']);
});

test('staf biasa tidak bisa memakai perintah petugas, tiket orang lain tidak terlihat', async () => {
  const t = setup();
  await makeTechs(t);
  await lapor(t, STAFF, 'pc hang');
  await t.say(STAFF2, '/ambil 1');
  assert.match(t.gw.last(STAFF2), /khusus petugas IT/);
  await t.say(STAFF2, '/status 1');
  assert.match(t.gw.last(STAFF2), /bukan milik Anda/);
  await t.say(STAFF2, '/tambahpetugas 0899 X');
  assert.match(t.gw.last(STAFF2), /khusus admin/);
});

test('tiket serupa dalam 24 jam hanya diberi catatan, tidak ada pertanyaan tambahan', async () => {
  const t = setup();
  await makeTechs(t);
  await lapor(t, STAFF, 'printer rusak');
  await register(t, STAFF2, 'Rina 4');
  await t.say(STAFF2, 'printer tidak bisa cetak');
  assert.match(t.gw.last(STAFF2), /IT-20261217-002/);
  assert.match(t.gw.last(STAFF2), /ada tiket serupa dari unit Anda \(IT-20261217-001\)/);
});

test('pengingat dan eskalasi untuk tiket yang tidak diambil', async () => {
  const t = setup();
  await makeTechs(t);
  await lapor(t, STAFF, 'pc hang');
  t.advance(11);
  await t.bot.runReminders();
  assert.match(t.gw.last(TECH), /Pengingat/);
  const before = t.gw.to(TECH).length;
  await t.bot.runReminders();
  assert.equal(t.gw.to(TECH).length, before, 'pengingat tidak boleh terkirim dua kali');
  t.advance(25);
  await t.bot.runReminders();
  assert.match(t.gw.last(ADMIN), /Eskalasi/);
});

test('/libur menghentikan notifikasi tiket baru untuk petugas itu', async () => {
  const t = setup();
  await makeTechs(t);
  await t.say(TECH, '/libur');
  await lapor(t, STAFF, 'pc hang');
  assert.doesNotMatch(t.gw.last(TECH), /Tiket baru/);
  assert.match(t.gw.last(TECH2), /Tiket baru/);
});

test('pelapor bisa batalkan tiket yang belum diambil, tidak yang sudah diambil', async () => {
  const t = setup();
  await makeTechs(t);
  await lapor(t, STAFF, 'pc hang');
  await t.say(TECH, '/ambil 1');
  await t.say(STAFF, '/batal 1');
  assert.match(t.gw.last(STAFF), /tidak bisa dibatalkan/);
});

test('foto dengan keterangan "/trouble ..." tersimpan sebagai lampiran', async () => {
  const t = setup();
  await makeTechs(t);
  await register(t, STAFF, 'Ani 4');
  await t.bot.handle({ from: STAFF, text: '/trouble layar komputer pecah', hasImage: true, getMedia: async () => Buffer.from('jpg') });
  assert.match(t.gw.last(TECH), /ada foto/);
  assert.ok(t.db.prepare('SELECT attachment FROM tickets').get().attachment);
});

test('pembatas pesan: nomor yang membanjiri diabaikan', async () => {
  const config = { ...loadConfig({ SEND_DELAY_MS: '0', MAX_MSG_PER_MINUTE: '3' }), dbPath: ':memory:' };
  const db = openDb(':memory:');
  const gw = createMemoryGateway();
  const outbox = createOutbox(gw, { delayMs: 0 });
  const bot = createBot({ db, outbox, config, log: { info() {}, warn() {}, error() {} } });
  for (let i = 0; i < 10; i++) await bot.handle({ from: STAFF, text: 'halo' });
  await outbox.flush();
  assert.equal(gw.to(STAFF).length, 3);
});

test('pesan beruntun dari nomor yang sama diproses berurutan', async () => {
  const t = setup();
  await makeTechs(t);
  // semua dikirim tanpa menunggu satu per satu, seperti pesan WhatsApp yang datang berdekatan
  const burst = ['/trouble', 'Ani 4', 'SIMRS error login', 'terima kasih', 'oke'];
  await Promise.all(burst.map((text) => t.bot.handle({ from: STAFF, text })));
  assert.equal(t.db.prepare('SELECT COUNT(*) n FROM tickets').get().n, 1);
  assert.equal(t.db.prepare('SELECT description FROM tickets').get().description, 'SIMRS error login');
});
