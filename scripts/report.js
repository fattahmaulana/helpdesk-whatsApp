// Pakai: npm run report -- 2026-12
// Hasil: reports/laporan-2026-12.csv (bisa dibuka di Excel) dan ringkasan di layar.
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, ROOT } from '../src/config.js';
import { openDb } from '../src/db.js';

const config = loadConfig();
const month = process.argv[2] || new Intl.DateTimeFormat('en-CA', { timeZone: config.tz }).format(new Date()).slice(0, 7);
if (!/^\d{4}-\d{2}$/.test(month)) {
  console.error('Format bulan: YYYY-MM, contoh 2026-12');
  process.exit(1);
}

const db = openDb(config.dbPath);
const approval = new Set(config.categories.filter((c) => c.requiresApproval).map((c) => c.name));
const localDay = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: config.tz }).format(new Date(iso));
const localTime = (iso) => (iso ? new Date(iso).toLocaleString('id-ID', { timeZone: config.tz, dateStyle: 'medium', timeStyle: 'short' }) : '');

const rows = db
  .prepare(
    `SELECT t.*, u.name AS assignee_name,
       (SELECT MIN(created_at) FROM ticket_events e WHERE e.ticket_id = t.id AND e.to_status = 'DIPROSES') AS first_taken_at,
       (SELECT MAX(created_at) FROM ticket_events e WHERE e.ticket_id = t.id AND e.to_status = 'SELESAI') AS finished_at,
       (SELECT note FROM ticket_events e WHERE e.ticket_id = t.id AND e.to_status = 'SELESAI' ORDER BY e.id DESC LIMIT 1) AS finish_note
     FROM tickets t LEFT JOIN users u ON u.phone = t.assignee_phone ORDER BY t.id`,
  )
  .all()
  .filter((t) => localDay(t.created_at).startsWith(month));

const minutes = (a, b) => (a && b ? Math.round((new Date(b) - new Date(a)) / 60000) : '');
const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

const header = ['Kode', 'Dibuat', 'Unit', 'Kategori', 'Prioritas', 'Pelapor', 'Nomor Pelapor', 'Masalah', 'Status', 'Petugas', 'Menit sampai diambil', 'Menit sampai selesai', 'Nilai', 'Perangkat', 'Perlu persetujuan', 'Catatan penyelesaian'];
const lines = [header.map(csvCell).join(',')];
for (const t of rows) {
  lines.push(
    [
      t.code, localTime(t.created_at), t.unit, t.category, t.priority, t.reporter_name, t.reporter_phone, t.description,
      t.status, t.assignee_name || t.assignee_phone || '', minutes(t.created_at, t.first_taken_at), minutes(t.created_at, t.finished_at), t.rating ?? '',
      t.device ?? '', approval.has(t.category) ? 'ya' : 'tidak', t.finish_note ?? '',
    ].map(csvCell).join(','),
  );
}

const dir = path.join(ROOT, 'reports');
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, `laporan-${month}.csv`);
fs.writeFileSync(file, '\ufeff' + lines.join('\n'), 'utf8'); // BOM agar Excel membaca UTF-8

const count = (key) => rows.reduce((m, t) => ((m[t[key]] = (m[t[key]] || 0) + 1), m), {});
const avg = (vals) => {
  const v = vals.filter((x) => x !== '');
  return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : '-';
};
console.log(`Laporan ${month}: ${rows.length} tiket`);
console.log('Per status  :', count('status'));
console.log('Per kategori:', count('category'));
console.log('Per unit    :', count('unit'));
console.log('Rata-rata menit sampai diambil :', avg(rows.map((t) => minutes(t.created_at, t.first_taken_at))));
console.log('Rata-rata menit sampai selesai :', avg(rows.map((t) => minutes(t.created_at, t.finished_at))));
console.log(`File: ${file}`);
