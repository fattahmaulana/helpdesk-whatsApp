# Helpdesk WhatsApp RSDI Kendal

Bot WhatsApp untuk tiket trouble IT di RSDI Kendal. Staf melapor lewat satu nomor WhatsApp khusus IT. Bot mencatat tiket, mengabari grup IT, dan memberi kabar ke pelapor setiap status berubah.

<p align="center">
  <img src="assets/demo-chat.svg" width="820" alt="Animasi alur: staf melapor printer rusak, bot membuat tiket, petugas mengambil dan menyelesaikan tiket dari grup IT, pelapor menerima kabar di setiap langkah.">
</p>

Teknologi: Node.js 20 ke atas, Baileys (WhatsApp tidak resmi, gratis), dan SQLite. Tidak perlu server database terpisah.

## Fitur

**Untuk pelapor**
- Lapor dalam satu pesan: `/trouble printer farmasi tidak bisa cetak`. Tidak ada menu bertingkat.
- Pelapor baru cukup sekali membalas nama dan nomor unit, misalnya `Ani 5`.
- Kategori dan prioritas terdeteksi otomatis dari kata kunci. Pelapor bisa menaikkan prioritas dengan membalas `1`.
- Kategori disesuaikan dengan **Simedic**: login dan hak akses, error atau lambat, data tidak muncul, billing dan kasir, resep dan farmasi, BPJS dan bridging, ditambah komputer, printer, dan jaringan.
- Kabar otomatis saat tiket diambil, ditunda, dan selesai. Pelapor menjawab "sudah beres?". Jika belum, tiket dibuka lagi.
- Cek tiket sendiri dengan `/tiketku` atau `/status <kode>`.
- **Scan QR di komputer atau printer**: unit dan perangkat langsung terbaca, jadi pelapor tinggal menulis masalahnya.

**Untuk petugas IT**
- Notifikasi masuk ke **satu grup WhatsApp IT**. Petugas mengambil dan menyelesaikan tiket langsung dari grup.
- Tiket yang masuk berdekatan **digabung menjadi satu pesan ringkasan**.
- Tiket Mendesak dikirim seketika ke grup dan ke chat pribadi petugas yang jaga.
- Satu tiket hanya bisa diambil satu petugas.
- Pengingat jika tiket belum diambil (digabung dalam satu pesan), lalu eskalasi ke admin.
- Piket sederhana dengan `/jaga` dan `/libur`.

**Koreksi data**
- Permintaan koreksi data punya jalur sendiri. Pelapor diingatkan bahwa koreksi perlu persetujuan atasan unit dan agar tidak menulis nama pasien.
- Petugas IT tidak bisa menutup tiket koreksi data tanpa catatan: data yang diubah dan siapa yang menyetujui. Catatan itu tersimpan di riwayat dan masuk laporan bulanan.

**Untuk manajemen**
- Nomor tiket otomatis seperti `IT-20261217-001`.
- Riwayat setiap perubahan status di tabel `ticket_events`.
- Laporan bulanan dalam CSV yang bisa dibuka di Excel.
- Nilai layanan 1 sampai 5 dari pelapor.

**Perlindungan nomor bot**
- Antrean kirim dengan jeda dan dua prioritas. Balasan ke pelapor selalu didahulukan.
- Batas jumlah pesan per nomor per menit.
- Peringatan otomatis jika nomor bot logout atau terblokir.
- Ganti nomor tanpa kehilangan data dan tanpa cetak ulang QR.
- Pemantau "bot masih hidup": peringatan ke HP petugas IT jika bot atau WhatsApp mati.
- Spanduk gangguan di halaman tautan, tanpa mengubah kode.

## Mulai cepat

```bash
npm install
cp .env.example .env     # isi ADMIN_PHONES dengan nomor admin (format 628xxx)
npm test                 # 65 tes otomatis
```

### Coba tanpa WhatsApp (mode demo)

```bash
npm run demo
```

Ketik di terminal dengan format `<nomor> <pesan>`. Untuk pesan dari grup IT, pakai `grup:<nomor> <pesan>`. Contoh, dengan `ADMIN_PHONES=081100000001` di `.env`:

```
grup:081100000001 /pasanggrup
081100000001 /tambahpetugas 081200000002 Budi
081300000003 /trouble printer farmasi tidak bisa cetak
081300000003 Ani 5
grup:081200000002 /ambil 1
```

Ketik satu baris, tunggu balasan, lalu lanjut.

### Jalankan dengan WhatsApp

1. Siapkan SIM khusus, lalu aktifkan WhatsApp di nomor itu.
2. Pastikan `GATEWAY=baileys` di `.env`.
3. Jalankan `npm start`. Terminal menampilkan QR.
4. Di HP nomor bot, buka WhatsApp > Perangkat tertaut > Tautkan perangkat, lalu scan QR.
5. Dari nomor admin, kirim `/tambahpetugas 08123456789 Budi` ke bot untuk setiap petugas IT.
6. Pasang grup IT (lihat bagian berikut).

Sesi login tersimpan di `data/auth`. Folder ini rahasia dan sudah masuk `.gitignore`.

## QR per perangkat

Tempel stiker QR di setiap komputer dan printer. Staf scan dengan kamera HP, WhatsApp terbuka dengan pesan siap kirim:

```
/trouble PC-FARMASI-01 
```

Pelapor tinggal menambahkan masalahnya dan menekan kirim. Bot langsung tahu **unit** dan **perangkat**, jadi tidak ada pertanyaan tambahan. Staf yang baru pertama kali melapor hanya ditanya nama.

```
Staf: /trouble PC-FARMASI-01 tidak bisa login simrs
Bot : Halo. Kenalan dulu, cukup sekali. Tulis nama Anda saja. Unit terbaca dari perangkat: Farmasi.
Staf: Ani
Bot : Tiket tercatat: IT-20261217-004 | Perangkat: Komputer Farmasi 1 | Kategori: SIMRS / Aplikasi
```

**Cara menyiapkan:**
1. Isi daftar aset di `config/devices.json`. Satu baris per perangkat: `code` (huruf, angka, tanda hubung), `unit` (harus sama dengan nama di `config/units.json`), `label`, dan `category` (opsional, dipakai jika teks laporan tidak memuat kata kunci apa pun).
2. Isi `pageUrl` di `docs/config.json` dengan alamat halaman tautan Anda.
3. Jalankan `npm run qr`. Hasilnya `qr/stiker.html`: satu poster umum dan satu stiker per perangkat.
4. Buka `qr/stiker.html` di browser, lalu cetak di kertas stiker. Potong mengikuti garis putus-putus.

QR mengarah ke halaman tautan, bukan langsung ke nomor WhatsApp. Saat nomor bot diganti, cukup ubah `number` di `docs/config.json`. Stiker tidak perlu dicetak ulang.

Kode perangkat yang tidak dikenal diperlakukan sebagai teks biasa, jadi laporan tidak pernah gagal karena salah ketik.

## Spanduk gangguan

Jika bot sedang bermasalah, ubah `notice` di `docs/config.json`, lalu push ke GitHub:

```json
"notice": "Bot WhatsApp sedang gangguan. Hubungi telepon ekstensi 123."
```

Semua QR dan tautan akan menampilkan pengumuman itu dan berhenti membuka WhatsApp otomatis. Staf tetap bisa menekan tombol untuk mencoba. Kosongkan lagi `notice` saat bot pulih. Baris `fallback` selalu tampil sebagai nomor telepon cadangan.

## Pemantauan bot

Program yang mati tidak bisa memberi tahu bahwa dirinya mati. Karena itu ada dua lapis:

1. **Heartbeat dari luar.** Selama WhatsApp terhubung, bot menghubungi `HEARTBEAT_URL` tiap 5 menit. Daftarkan alamat dari layanan pemantau, misalnya healthchecks.io atau Uptime Kuma (cek ketentuan paket gratisnya). Jika kiriman berhenti, layanan itu mengirim peringatan ke email atau HP. Ini menangkap komputer mati, listrik padam, internet putus, dan program crash. Atur periode 5 menit dan toleransi 5 menit di layanan itu.
2. **Peringatan langsung.** Jika program hidup tetapi WhatsApp terputus lebih dari `DISCONNECT_ALERT_MINUTES` (bawaan 3 menit), bot mengirim peringatan ke `ALERT_URL`, lalu memberi kabar saat pulih. Bot juga mengirim kabar setiap kali menyala, jadi Anda tahu setelah listrik padam.

Admin bisa mengirim `/kondisi` ke bot untuk melihat status WhatsApp, lama menyala, antrean kirim, jumlah tiket terbuka, dan apakah grup IT terpasang.

## Grup IT

Bot tetap memakai satu nomor. Petugasnya boleh banyak, dan semuanya berkumpul di satu grup.

1. Buat grup WhatsApp khusus petugas IT, misalnya "IT RSDI".
2. Masukkan nomor bot ke grup itu.
3. Admin mengetik `/pasanggrup` di grup tersebut.

Setelah itu:
- Tiket baru dikirim **satu kali** ke grup, berapa pun jumlah petugasnya.
- Petugas membalas di grup, misalnya `/ambil 4` atau `/selesai 4 toner diganti`. Bot mengenali pengirim dari nomornya, jadi hanya petugas terdaftar yang bisa mengambil tiket.
- Obrolan biasa di grup diabaikan bot. Hanya pesan yang diawali `/` yang diproses.
- Pesan dari grup lain diabaikan.
- Kabar ke pelapor tetap lewat chat pribadi.
- Tiket Mendesak juga dikirim ke chat pribadi petugas yang jaga (`URGENT_DM=1`). Petugas sebaiknya pernah chat bot lebih dulu, misalnya mengirim "halo".

Ketik `/lepasgrup` di grup untuk kembali ke notifikasi chat pribadi. Tanpa grup, bot mengirim notifikasi ke setiap petugas yang jaga.

Anggota grup bisa membaca nama pelapor dan unit, jadi grup ini khusus petugas IT.

## Penggabungan notifikasi

Tiket biasa ditampung selama `BATCH_SECONDS` (bawaan 20 detik). Jika dalam jendela itu masuk beberapa tiket, grup menerima satu ringkasan:

```
*3 tiket baru*
*#2* Komputer / Laptop, Kasir
   komputer hang
*#3* Jaringan / WiFi, Poli
   wifi lambat
*#4* Printer / Scanner, Farmasi
   printer farmasi tidak bisa cetak

Ambil dengan /ambil <nomor>, contoh /ambil 2
```

Tiket yang sudah diambil sebelum ringkasan terkirim tidak ikut diringkas. Tiket Mendesak tidak ditampung. Isi `BATCH_SECONDS=0` untuk mengirim satu per satu.

## Banyak staf melapor bersamaan

Uji beban dengan `npm run load-test -- <jumlah staf> <jumlah petugas>`. Skrip ini menyimulasikan staf yang melapor di detik yang sama, tanpa WhatsApp. Hasil dengan 4 petugas jaga dan jeda kirim 1,5 detik:

| Skenario | Pesan keluar | Notifikasi ke tim | Balasan terakhir ke pelapor | Tim melihat semua tiket |
|---|---|---|---|---|
| 10 staf, chat pribadi tanpa gabung | 60 | 50 | 16 detik | 107 detik |
| 10 staf, grup IT dan gabung | 11 | 1 | 17 detik | 19 detik |
| 20 staf, chat pribadi tanpa gabung | 120 | 100 | 34 detik | 217 detik |
| 20 staf, grup IT dan gabung | 21 | 1 | 34 detik | 35 detik |

Tidak ada nomor tiket yang kembar atau hilang. Pesan dari satu orang diproses berurutan. Jeda 1,5 detik antar pesan keluar sengaja dipertahankan untuk menekan risiko banned.

## Perintah

| Siapa | Di mana | Perintah |
|---|---|---|
| Semua | Chat pribadi | `/trouble <masalah>`, `/tiketku`, `/status <kode>`, `/buka <kode>`, `/batal <kode>`, `/profil`, `/menu` |
| Petugas | Grup IT atau pribadi | `/daftar`, `/ambil <kode>`, `/selesai <kode> <catatan>`, `/tunda <kode> <alasan>`, `/alih <kode> <nomor>`, `/detail <kode>`, `/foto <kode>`, `/jaga`, `/libur`, `/rekap` |
| Admin | Chat pribadi | `/tambahpetugas <nomor> <nama>`, `/hapuspetugas <nomor>`, `/petugas`, `/kondisi` |
| Admin | Grup IT | `/pasanggrup`, `/lepasgrup` |

Kode boleh disingkat dengan nomor urut hari ini, misalnya `/ambil 4`.

Tambah petugas lewat terminal: `npm run add-user -- 08123456789 "Budi" tech`.

## Ganti nomor jika kena banned

Database tidak menyimpan nomor bot. Semua tiket, riwayat, petugas, dan pengaturan grup tetap aman.

1. Siapkan SIM baru dan aktifkan WhatsApp di nomor itu.
2. Hentikan bot.
3. Hapus atau pindahkan folder `data/auth`.
4. Jalankan bot lagi dan scan QR dengan nomor baru.
5. Masukkan nomor baru ke grup IT yang sama. Pengaturan grup tidak perlu diulang.
6. Ubah `number` di `docs/config.json`, lalu push ke GitHub.
7. Pasang `notice` sementara di `docs/config.json` jika perlu, dan kabari kepala unit lewat grup koordinasi. Minta staf menyimpan nomor baru dengan nama yang sama, "IT RSDI Kendal".

Poster dan stiker QR tidak perlu dicetak ulang.

### Tautan tetap dan QR tetap

Folder `docs/` berisi halaman kecil yang membaca nomor dari `docs/config.json`, lalu membuka WhatsApp ke nomor itu dengan pesan `/trouble` sudah terisi.

1. Di GitHub, buka Settings > Pages, lalu pilih branch `main` dan folder `/docs`.
2. Alamatnya menjadi `https://<akun>.github.io/<repo>/`.
3. Buat QR dari alamat itu, lalu cetak untuk setiap unit.
4. Saat nomor ganti, cukup ubah `docs/config.json`.

GitHub Pages dari repo private butuh paket berbayar. Jika repo ini private dan akun gratis, taruh folder `docs/` di repo publik terpisah. Isinya hanya nomor bot.

### Jika nomor logout atau terblokir

Bot mengirim peringatan ke `ALERT_URL` (opsional), lalu berhenti. Cara termudah: pasang aplikasi ntfy di HP petugas IT, buat topik rahasia, lalu isi `ALERT_URL=https://ntfy.sh/<topik>`.

Siapkan kanal darurat selama bot mati, misalnya nomor ekstensi telepon IT.

### Mengurangi risiko banned

- Bot hanya membalas dan tidak memulai chat ke nomor asing.
- Tidak ada fitur broadcast.
- Notifikasi tim lewat satu grup memangkas jumlah pesan keluar sekitar 80 persen.
- Pesan keluar diberi jeda (`SEND_DELAY_MS`), dan tiap nomor dibatasi `MAX_MSG_PER_MINUTE`.
- Pakai nomor khusus yang sudah aktif beberapa hari sebelum go live.
- Minta staf menyimpan nomor bot dan tidak memblokir atau melaporkannya.

## Catatan penting tentang jalur gratis

Baileys adalah library tidak resmi dan melanggar ketentuan layanan WhatsApp. Nomor bisa diblokir kapan saja. Kode ini dirancang agar ganti nomor murah, tetapi jalur ini tetap tidak stabil untuk layanan penting. Semua kode WhatsApp ada di `src/gateway/baileys.js`, jadi bisa diganti dengan WhatsApp Business Platform resmi tanpa mengubah logika tiket.

Logika tiket, grup, dan penggabungan diuji lewat tes otomatis dan mode demo. Sambungan nyata ke WhatsApp, termasuk pesan grup, belum diuji dengan nomor sungguhan. Coba dulu dengan satu nomor uji.

WhatsApp kadang menyamarkan nomor pengirim dengan id berakhiran `@lid`, terutama di grup. Bot memakai nomor asli bila tersedia, dan mencatat peringatan di log jika tidak. Jika petugas di grup tidak dikenali, periksa log tersebut.

## Menjalankan terus-menerus

Di komputer atau server rumah sakit yang selalu menyala:

```bash
npm install -g pm2
pm2 start src/index.js --name helpdesk-wa
pm2 save
pm2 startup
```

Backup rutin folder `data/` (file `tiket.db` dan folder `auth`). Pakai `sqlite3 data/tiket.db ".backup backup.db"` agar salinan konsisten.

## Laporan bulanan

```bash
npm run report -- 2026-12
```

Hasil: `reports/laporan-2026-12.csv` dan ringkasan di layar. Isinya jumlah per status, kategori, dan unit, serta rata-rata menit sampai diambil dan sampai selesai. Kolom CSV mencakup perangkat, penanda perlu persetujuan, dan catatan penyelesaian. Karena kategori dipecah per modul Simedic, laporan ini menunjukkan modul mana yang paling sering bermasalah.

## Pengaturan

| Variabel `.env` | Bawaan | Fungsi |
|---|---|---|
| `ADMIN_PHONES` | | Nomor admin, pisahkan dengan koma |
| `BATCH_SECONDS` | 20 | Lama tiket biasa ditampung sebelum dikirim sebagai ringkasan |
| `URGENT_DM` | 1 | Kirim salinan tiket Mendesak ke chat pribadi petugas jaga |
| `REMINDER_MINUTES` | 10 | Pengingat untuk tiket yang belum diambil (Mendesak: separuhnya) |
| `ESCALATE_MINUTES` | 30 | Eskalasi ke admin (Mendesak: separuhnya) |
| `SEND_DELAY_MS` | 1500 | Jeda antar pesan keluar |
| `MAX_MSG_PER_MINUTE` | 15 | Batas pesan masuk per nomor per menit |
| `ALERT_URL` | | Alamat peringatan (misalnya ntfy.sh) untuk bot menyala, WhatsApp terputus, dan logout |
| `HEARTBEAT_URL` | | Alamat pemantau luar yang dihubungi bot tiap `HEARTBEAT_MINUTES` |
| `HEARTBEAT_MINUTES` | 5 | Jarak antar heartbeat |
| `DISCONNECT_ALERT_MINUTES` | 3 | Lama WhatsApp terputus sebelum peringatan dikirim |
| `CONTACT_NAME` | IT RSDI Kendal | Nama kontak yang diminta bot untuk disimpan staf |

`config/keywords.json` berisi kata kunci tiap kategori dan kata pemicu Mendesak. Tambahkan kata yang sering dipakai staf, misalnya nama menu atau istilah di Simedic.
- Kategori dengan skor kata kunci tertinggi menang. Jika seri, kategori yang lebih atas di `config/categories.json` menang.
- Kata di daftar `weak` (misalnya "simedic" dan "aplikasi") hanya bernilai setengah, supaya tidak mengalahkan kata yang lebih spesifik seperti "tagihan" atau "tidak muncul".
- Kata pendek (4 huruf ke bawah) harus cocok utuh, kata panjang cocok dari awal kata.
- Jika tidak ada yang cocok, kategorinya Lainnya. Tinjau tiket Lainnya secara berkala untuk menambah kata kunci.

`config/devices.json` berisi daftar komputer dan printer untuk stiker QR. Isi contohnya hanya contoh, ganti sesuai aset rumah sakit.

`config/units.json` dan `config/categories.json` berisi daftar unit dan kategori. Tandai `"critical": true` pada unit dan kategori yang otomatis Mendesak bila keduanya cocok.

Kategori juga bisa memakai dua pengaturan tambahan:
- `"requiresApproval": true` : tiket hanya bisa ditutup dengan catatan (data yang diubah dan penyetuju), dan petugas diberi tahu bahwa perlu persetujuan.
- `"replyNote": "..."` : kalimat tambahan yang dikirim ke pelapor saat tiket dibuat.

Keduanya dipakai oleh kategori "Koreksi Data". Sesuaikan kalimatnya dengan aturan rumah sakit.

## Struktur

```
src/
  index.js            titik masuk
  config.js           baca .env dan config/*.json
  db.js               skema SQLite
  core/
    bot.js            alur percakapan, perintah, pengingat
    tickets.js        aturan status tiket dan riwayat
    users.js          pelapor, petugas, admin
    notifier.js       notifikasi tim: grup, penggabungan, Mendesak
    outbox.js         antrean kirim dengan jeda dan prioritas
    monitor.js        heartbeat dan peringatan WhatsApp terputus
  gateway/
    baileys.js        satu-satunya file yang bicara ke WhatsApp
    console.js        mode demo
    memory.js         untuk tes
scripts/              laporan bulanan, tambah petugas, uji beban, pembuat stiker QR
assets/               animasi README
docs/                 halaman tautan untuk GitHub Pages (nomor, spanduk gangguan, kode perangkat)
tests/                tes otomatis
```

## Privasi

Bot meminta pelapor tidak mengirim data pasien. Tetap sosialisasikan lewat kebijakan rumah sakit. Batasi akses ke server, folder `data/`, dan anggota grup IT, karena ada nomor telepon dan nama staf di sana.
