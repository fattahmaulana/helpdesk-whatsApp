// Membuat lembar stiker QR siap cetak.
// Pakai: npm run qr
// Hasil: qr/stiker.html (buka di browser, lalu Cetak). Daftar perangkat ada di config/devices.json.
//
// QR mengarah ke halaman tautan (docs/), bukan langsung ke nomor WhatsApp.
// Saat nomor bot diganti, cukup ubah docs/config.json. Stiker tidak perlu dicetak ulang.
import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';
import { loadConfig, ROOT } from '../src/config.js';

const pageCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'config.json'), 'utf8'));
const base = (pageCfg.pageUrl || '').trim();
if (!/^https:\/\//.test(base)) {
  console.error('Isi "pageUrl" di docs/config.json dengan alamat halaman tautan (https://...), lalu jalankan lagi.');
  process.exit(1);
}
const root = base.endsWith('/') ? base : `${base}/`;
const { devices, units } = loadConfig();

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const qrSvg = async (url) => (await QRCode.toString(url, { type: 'svg', errorCorrectionLevel: 'M', margin: 1 })).replace(/<\?xml[^>]*\?>/, '');

const cards = [];
for (const d of devices) {
  const url = `${root}?d=${encodeURIComponent(d.code)}`;
  cards.push(`
    <div class="card">
      <div class="head">Lapor IT</div>
      <div class="qr">${await qrSvg(url)}</div>
      <div class="code">${esc(d.code)}</div>
      <div class="label">${esc(d.label || d.unit)}</div>
      <div class="foot">Scan, tulis masalah, kirim</div>
    </div>`);
}

const generic = await qrSvg(root);
const html = `<!DOCTYPE html>
<html lang="id"><head><meta charset="utf-8"><title>Stiker QR Lapor IT</title>
<style>
  @page { size: A4; margin: 10mm; }
  * { box-sizing: border-box; }
  body { font-family: system-ui, sans-serif; margin: 0; color: #111; }
  .poster { text-align: center; padding: 20mm 10mm; page-break-after: always; }
  .poster h1 { font-size: 40pt; margin: 0 0 6mm; }
  .poster .qr svg { width: 110mm; height: 110mm; }
  .poster p { font-size: 18pt; margin: 6mm 0 0; }
  .sheet { display: grid; grid-template-columns: repeat(3, 62mm); gap: 4mm; justify-content: center; }
  .card { border: 0.3mm dashed #888; border-radius: 3mm; padding: 3mm; text-align: center; height: 72mm; break-inside: avoid; }
  .head { font-weight: 700; font-size: 11pt; }
  .qr svg { width: 42mm; height: 42mm; }
  .code { font-weight: 700; font-size: 10.5pt; letter-spacing: .3pt; }
  .label { font-size: 8.5pt; color: #333; }
  .foot { font-size: 7.5pt; color: #555; margin-top: 1mm; }
  .note { font-size: 9pt; color: #666; text-align: center; margin: 0 0 4mm; }
  @media print { .note { display: none; } }
</style></head>
<body>
  <section class="poster">
    <h1>Lapor Trouble IT</h1>
    <div class="qr">${generic}</div>
    <p>Scan dengan kamera HP, lalu kirim pesan di WhatsApp.</p>
    <p style="font-size:13pt;color:#555">${esc(pageCfg.fallback || '')}</p>
  </section>
  <p class="note">Potong mengikuti garis putus-putus. ${devices.length} stiker perangkat, ${units.length} unit terdaftar.</p>
  <section class="sheet">${cards.join('')}</section>
</body></html>`;

const outDir = path.join(ROOT, 'qr');
fs.mkdirSync(outDir, { recursive: true });
const out = path.join(outDir, 'stiker.html');
fs.writeFileSync(out, html, 'utf8');
console.log(`Selesai: ${out}`);
console.log(`1 poster umum + ${devices.length} stiker perangkat. Contoh alamat: ${root}?d=${devices[0]?.code ?? 'KODE'}`);
