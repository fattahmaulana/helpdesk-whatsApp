import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { loadConfig } from '../src/config.js';
import { createBot } from '../src/core/bot.js';
import { createOutbox } from '../src/core/outbox.js';
import { createMemoryGateway } from '../src/gateway/memory.js';

const STAFF = '6281200000001';
const TECH = '6281300000001';
const ADMIN = '6281400000001';

function setup() {
  const config = { ...loadConfig({ ADMIN_PHONES: ADMIN, SEND_DELAY_MS: '0', MAX_MSG_PER_MINUTE: '100', BATCH_SECONDS: '0' }), dbPath: ':memory:' };
  const db = openDb(':memory:');
  const gw = createMemoryGateway();
  const outbox = createOutbox(gw, { delayMs: 0 });
  const bot = createBot({ db, outbox, config, log: { info() {}, warn() {}, error: console.error } });
  const say = async (from, text) => {
    await bot.handle({ from, text });
    await outbox.flush();
  };
  return { bot, gw, db, say, config };
}
// Unit 4 = Rawat Jalan (tidak kritis), jadi prioritas tidak ikut berubah.
async function ready(t, phone = STAFF) {
  await t.say(ADMIN, '/tambahpetugas 081300000001 Budi');
  await t.say(phone, '/trouble');
  await t.say(phone, 'Ani 4');
}
const kategori = (t) => t.gw.last(STAFF).match(/Kategori: (.*)/)?.[1];

test('kategori dan kata kunci konsisten', () => {
  const c = loadConfig();
  const names = new Set(c.categories.map((x) => x.name));
  for (const k of Object.keys(c.keywords.categories)) assert.ok(names.has(k), `kata kunci untuk kategori yang tidak ada: ${k}`);
  for (const x of c.categories) {
    if (x.name !== 'Lainnya') assert.ok(c.keywords.categories[x.name]?.length, `kategori ${x.name} belum punya kata kunci`);
  }
  assert.ok(c.categories.some((x) => x.requiresApproval), 'harus ada kategori yang butuh persetujuan');
});

const CASES = [
  ['tidak bisa login simedic', 'Simedic: Login / Akun / Hak akses'],
  ['password lupa, akun terkunci', 'Simedic: Login / Akun / Hak akses'],
  ['simedic error terus waktu simpan', 'Simedic: Error / Lambat / Hang'],
  ['simedic lambat sekali', 'Simedic: Error / Lambat / Hang'],
  ['aplikasi hang tidak bisa dibuka', 'Simedic: Error / Lambat / Hang'],
  ['data pasien tidak muncul di simedic', 'Simedic: Data tidak muncul / tidak sesuai'],
  ['stok tidak sinkron dengan data kemarin', 'Simedic: Data tidak muncul / tidak sesuai'],
  ['tagihan pasien tidak keluar di kasir', 'Simedic: Billing / Kasir'],
  ['resep dari poli tidak masuk ke farmasi', 'Simedic: Resep / Farmasi'],
  ['vclaim error, sep tidak bisa dicetak', 'BPJS / Klaim / Bridging'],
  ['e-klaim gagal kirim', 'BPJS / Klaim / Bridging'],
  ['mohon koreksi tanggal lahir pasien', 'Koreksi Data'],
  ['salah input tindakan, mohon dihapus', 'Koreksi Data'],
  ['printer macet kertas', 'Printer / Scanner'],
  ['ganti toner printer', 'Printer / Scanner'],
  ['wifi poli putus', 'Jaringan / Internet / WiFi'],
  ['pelan sekali', 'Lainnya'],
];
for (const [text, want] of CASES) {
  test(`kategori: "${text}" -> ${want}`, async () => {
    const t = setup();
    await ready(t);
    await t.say(STAFF, `/trouble ${text}`);
    assert.equal(kategori(t), want);
  });
}

test('unit kritis + masalah Simedic otomatis Mendesak, unit biasa tidak', async () => {
  const t = setup();
  await t.say(ADMIN, '/tambahpetugas 081300000001 Budi');
  await t.say(STAFF, '/trouble');
  await t.say(STAFF, 'Ani 1'); // IGD
  await t.say(STAFF, '/trouble tidak bisa login simedic');
  assert.match(t.gw.last(STAFF), /Prioritas: Mendesak \(otomatis\)/);
  const t2 = setup();
  await ready(t2);
  await t2.say(STAFF, '/trouble tidak bisa login simedic');
  assert.match(t2.gw.last(STAFF), /Prioritas: Biasa/);
});

test('koreksi data: balasan memuat catatan persetujuan dan tanpa pertanyaan prioritas', async () => {
  const t = setup();
  await ready(t);
  await t.say(STAFF, '/trouble mohon koreksi tanggal lahir pasien');
  const reply = t.gw.last(STAFF);
  assert.match(reply, /Koreksi data perlu persetujuan atasan unit/);
  assert.match(reply, /Jangan tulis nama pasien/);
  assert.doesNotMatch(reply, /Balas \*1\*/);
  assert.match(t.gw.last(TECH), /perlu persetujuan atasan unit sebelum dikerjakan/);
});

test('koreksi data: /selesai tanpa catatan ditolak, dengan catatan diterima dan tercatat di riwayat', async () => {
  const t = setup();
  await ready(t);
  await t.say(STAFF, '/trouble mohon koreksi tanggal lahir pasien');
  await t.say(TECH, '/ambil 1');
  await t.say(TECH, '/selesai 1');
  assert.match(t.gw.last(TECH), /Catatan wajib diisi/);
  await t.say(TECH, '/selesai 1 ok');
  assert.match(t.gw.last(TECH), /Catatan wajib diisi/, 'catatan terlalu pendek');
  assert.equal(t.db.prepare('SELECT status FROM tickets').get().status, 'DIPROSES');
  await t.say(TECH, '/selesai 1 tanggal lahir diubah di pendaftaran, disetujui Ns. Rina');
  assert.equal(t.db.prepare('SELECT status FROM tickets').get().status, 'SELESAI');
  const note = t.db.prepare("SELECT note FROM ticket_events WHERE to_status = 'SELESAI'").get().note;
  assert.match(note, /disetujui Ns\. Rina/);
});

test('tiket biasa tetap boleh /selesai tanpa catatan', async () => {
  const t = setup();
  await ready(t);
  await t.say(STAFF, '/trouble printer macet');
  await t.say(TECH, '/ambil 1');
  await t.say(TECH, '/selesai 1');
  assert.equal(t.db.prepare('SELECT status FROM tickets').get().status, 'SELESAI');
});

test('perintah /detail menandai koreksi data', async () => {
  const t = setup();
  await ready(t);
  await t.say(STAFF, '/trouble mohon koreksi tanggal lahir pasien');
  await t.say(TECH, '/detail 1');
  assert.match(t.gw.last(TECH), /Koreksi Data \(perlu persetujuan atasan unit\)/);
});

test('pengingat privasi muncul di pertanyaan masalah', async () => {
  const t = setup();
  await t.say(STAFF, '/trouble');
  await t.say(STAFF, 'Ani 4');
  assert.match(t.gw.last(STAFF), /menu dan pesan error/);
  assert.match(t.gw.last(STAFF), /termasuk di foto layar/);
});
