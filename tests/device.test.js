import { test } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb } from '../src/db.js';
import { loadConfig } from '../src/config.js';
import { createBot } from '../src/core/bot.js';
import { createOutbox } from '../src/core/outbox.js';
import { createMonitor } from '../src/core/monitor.js';
import { createMemoryGateway } from '../src/gateway/memory.js';

const STAFF = '6281200000001';
const TECH = '6281300000001';
const ADMIN = '6281400000001';

function setup(env = {}, health = null) {
  const config = { ...loadConfig({ ADMIN_PHONES: ADMIN, SEND_DELAY_MS: '0', MAX_MSG_PER_MINUTE: '100', BATCH_SECONDS: '0', ...env }), dbPath: ':memory:' };
  const db = openDb(':memory:');
  const gw = createMemoryGateway();
  const outbox = createOutbox(gw, { delayMs: 0 });
  const bot = createBot({ db, outbox, config, health, log: { info() {}, warn() {}, error: console.error } });
  const say = async (from, text) => {
    await bot.handle({ from, text });
    await outbox.flush();
  };
  return { bot, gw, db, say, config };
}

test('daftar perangkat contoh konsisten dengan daftar unit dan kategori', () => {
  const c = loadConfig();
  const units = new Set(c.units.map((u) => u.name));
  const cats = new Set(c.categories.map((x) => x.name));
  const codes = new Set();
  for (const d of c.devices) {
    assert.ok(units.has(d.unit), `${d.code}: unit ${d.unit} tidak ada`);
    if (d.category) assert.ok(cats.has(d.category), `${d.code}: kategori ${d.category} tidak ada`);
    assert.ok(!codes.has(d.code.toLowerCase()), `kode kembar ${d.code}`);
    assert.match(d.code, /^[A-Za-z0-9-]{3,40}$/, `kode ${d.code} berisi karakter yang tidak aman untuk tautan`);
    codes.add(d.code.toLowerCase());
  }
});

test('/trouble <kode perangkat> <masalah>: unit dan perangkat terbaca, pelapor baru hanya ditanya nama', async () => {
  const t = setup();
  await t.say(ADMIN, '/tambahpetugas 081300000001 Budi');
  await t.say(STAFF, '/trouble PC-FARMASI-01 tidak bisa login simrs');
  assert.match(t.gw.last(STAFF), /Tulis nama Anda saja/);
  assert.match(t.gw.last(STAFF), /Farmasi/);
  assert.match(t.gw.last(STAFF), /Simpan nomor ini sebagai "IT RSDI Kendal"/);
  await t.say(STAFF, 'Ani');
  assert.match(t.gw.last(STAFF), /Perangkat: Komputer Farmasi 1/);
  const row = t.db.prepare('SELECT unit, device, category, description FROM tickets').get();
  assert.deepEqual({ ...row }, { unit: 'Farmasi', device: 'PC-FARMASI-01', category: 'Simedic: Login / Akun / Hak akses', description: 'tidak bisa login simrs' });
  assert.match(t.gw.last(TECH), /PC-FARMASI-01/);
  assert.equal(t.bot.users.get(STAFF).unit, 'Farmasi');
});

test('kode perangkat tidak peka huruf besar kecil, pelapor lama langsung jadi tiket', async () => {
  const t = setup();
  await t.say(STAFF, '/trouble pc-kasir-01 layar bergaris');
  await t.say(STAFF, 'Ani');
  await t.say(STAFF, '/trouble pc-igd-01 komputer mati');
  assert.match(t.gw.last(STAFF), /IT-20\d{6}-002/);
  const r = t.db.prepare('SELECT unit, device FROM tickets ORDER BY id DESC').get();
  assert.deepEqual({ ...r }, { unit: 'IGD', device: 'PC-IGD-01' });
});

test('hanya kode perangkat tanpa masalah: bot bertanya masalahnya, lalu tiket jadi', async () => {
  const t = setup();
  await t.say(STAFF, '/trouble PRN-FARMASI-01');
  await t.say(STAFF, 'Ani');
  assert.match(t.gw.last(STAFF), /Apa masalah pada Printer etiket Farmasi/);
  await t.say(STAFF, 'macet terus');
  assert.match(t.gw.last(STAFF), /Kategori: Printer \/ Scanner/, 'kategori dari perangkat bila teks tidak memuat kata kunci');
  assert.equal(t.db.prepare('SELECT device FROM tickets').get().device, 'PRN-FARMASI-01');
});

test('kata kunci di teks mengalahkan kategori bawaan perangkat', async () => {
  const t = setup();
  await t.say(STAFF, '/trouble PRN-FARMASI-01 wifi putus');
  await t.say(STAFF, 'Ani');
  assert.match(t.gw.last(STAFF), /Kategori: Jaringan/);
});

test('unit dari perangkat kritis + kategori kritis otomatis mendesak', async () => {
  const t = setup();
  await t.say(STAFF, '/trouble PC-IGD-01 simrs error');
  await t.say(STAFF, 'Ani');
  assert.match(t.gw.last(STAFF), /Prioritas: Mendesak \(otomatis\)/);
});

test('kode tidak dikenal dianggap teks biasa, alur lama tetap jalan', async () => {
  const t = setup();
  await t.say(STAFF, '/trouble PC-NGAWUR-99 rusak');
  assert.match(t.gw.last(STAFF), /Kenalan dulu/);
  assert.match(t.gw.last(STAFF), /nomor unit/);
  await t.say(STAFF, 'Ani 5');
  assert.equal(t.db.prepare('SELECT description FROM tickets').get().description, 'PC-NGAWUR-99 rusak');
  assert.equal(t.db.prepare('SELECT device FROM tickets').get().device, null);
});

test('nama pendek atau angka saja ditolak saat daftar lewat perangkat', async () => {
  const t = setup();
  await t.say(STAFF, '/trouble PC-LAB-01 mouse rusak');
  await t.say(STAFF, '5');
  assert.match(t.gw.last(STAFF), /Tulis nama Anda saja/);
  await t.say(STAFF, 'Rina');
  assert.match(t.gw.last(STAFF), /IT-20\d{6}-001/);
});

test('/kondisi hanya untuk admin dan menampilkan status', async () => {
  const t = setup({}, { connected: () => false });
  await t.say(STAFF, '/kondisi');
  assert.match(t.gw.last(STAFF), /khusus admin/);
  await t.say(ADMIN, '/kondisi');
  assert.match(t.gw.last(ADMIN), /WhatsApp: TERPUTUS/);
  assert.match(t.gw.last(ADMIN), /Grup IT: belum dipasang/);
});

test('database lama tanpa kolom device dimigrasi tanpa kehilangan tiket', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mig-')), 'lama.db');
  const old = new Database(file);
  old.exec(`CREATE TABLE tickets (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, reporter_phone TEXT NOT NULL,
    reporter_name TEXT, unit TEXT NOT NULL, category TEXT NOT NULL, priority TEXT NOT NULL DEFAULT 'Biasa', description TEXT NOT NULL,
    attachment TEXT, status TEXT NOT NULL DEFAULT 'BARU', assignee_phone TEXT, rating INTEGER, created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL, closed_at TEXT, reminded_at TEXT, escalated_at TEXT);
    INSERT INTO tickets (code, reporter_phone, unit, category, description, created_at, updated_at) VALUES ('IT-20260101-001','62812','IGD','Lainnya','lama','x','x');`);
  old.close();
  const db = openDb(file);
  assert.equal(db.prepare('SELECT description FROM tickets').get().description, 'lama');
  assert.ok(db.prepare('PRAGMA table_info(tickets)').all().some((c) => c.name === 'device'));
  db.close();
  openDb(file).close(); // membuka lagi tidak error
});

// ---------- monitor ----------
function monitorHarness({ downAfterMs = 180_000, pingEveryMs = 300_000, withPing = true } = {}) {
  let t = 1_000_000;
  const h = { connected: true, events: [], pings: 0, failPing: false };
  const m = createMonitor({
    isConnected: () => h.connected,
    now: () => t,
    downAfterMs,
    pingEveryMs,
    log: { warn() {} },
    onDown: (ms) => h.events.push(['down', Math.round(ms / 1000)]),
    onUp: (ms) => h.events.push(['up', Math.round(ms / 1000)]),
    ping: withPing
      ? async () => {
          h.pings++;
          if (h.failPing) throw new Error('HTTP 500');
        }
      : null,
  });
  h.m = m;
  h.advance = (ms) => (t += ms);
  return h;
}

test('monitor: heartbeat dikirim sekali saat mulai lalu tiap interval, hanya saat terhubung', async () => {
  const h = monitorHarness();
  await h.m.tick();
  assert.equal(h.pings, 1);
  h.advance(60_000);
  await h.m.tick();
  assert.equal(h.pings, 1, 'belum waktunya');
  h.advance(240_000);
  await h.m.tick();
  assert.equal(h.pings, 2);
  h.connected = false;
  h.advance(600_000);
  await h.m.tick();
  assert.equal(h.pings, 2, 'tidak ada heartbeat saat WhatsApp terputus, supaya layanan luar bisa memberi peringatan');
});

test('monitor: peringatan terputus sekali setelah batas waktu, lalu kabar pulih', async () => {
  const h = monitorHarness({ withPing: false });
  await h.m.tick();
  h.connected = false;
  await h.m.tick();
  h.advance(120_000);
  await h.m.tick();
  assert.deepEqual(h.events, [], 'belum 3 menit');
  h.advance(70_000);
  await h.m.tick();
  assert.deepEqual(h.events, [['down', 190]]);
  h.advance(300_000);
  await h.m.tick();
  assert.equal(h.events.length, 1, 'tidak diulang');
  h.connected = true;
  await h.m.tick();
  assert.equal(h.events.at(-1)[0], 'up');
  await h.m.tick();
  assert.equal(h.events.length, 2);
});

test('monitor: gangguan singkat di bawah batas tidak menimbulkan peringatan', async () => {
  const h = monitorHarness({ withPing: false });
  h.connected = false;
  await h.m.tick();
  h.advance(60_000);
  h.connected = true;
  await h.m.tick();
  assert.deepEqual(h.events, []);
});

test('monitor: heartbeat gagal tidak menghentikan monitor', async () => {
  const h = monitorHarness();
  h.failPing = true;
  await h.m.tick();
  h.advance(300_000);
  h.failPing = false;
  await h.m.tick();
  assert.equal(h.pings, 2);
});
