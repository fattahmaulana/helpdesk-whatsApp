# Tiket WA RSDI

Bot WhatsApp untuk ticketing trouble IT di RSDI Kendal. Staf lapor lewat satu nomor WhatsApp khusus IT. Tiket tersimpan di database, petugas IT dapat notifikasi, pelapor dapat kabar setiap status berubah.

Tumpukan teknologi: Node.js 20 atau lebih baru, Baileys (WhatsApp tidak resmi, gratis), SQLite. Tidak butuh server database terpisah.

## Fitur

- Lapor dalam satu pesan: `/trouble printer farmasi tidak bisa cetak`. Tidak ada menu dan tidak ada pertanyaan lanjutan.
- Kategori dan prioritas dideteksi otomatis dari kata kunci di `config/keywords.json`. Pelapor bisa menaikkan prioritas dengan membalas `1`.
- Nomor tiket otomatis: `IT-20261217-001`.
- Pelapor baru cukup membalas satu pesan seperti `Ani 5` (nama dan nomor unit), lalu diingat dari nomor WhatsApp-nya.
- Unit kritis (IGD, ICU, Farmasi) dengan masalah jaringan atau SIMRS otomatis berprioritas Mendesak. Kata seperti "darurat" dan "mati total" juga memicu Mendesak.
- Foto lampiran disimpan dan bisa dilihat petugas dengan `/foto`.
- Tiket serupa dari unit yang sama dalam 24 jam diberi catatan, tanpa pertanyaan tambahan.
- Petugas mengambil, menunda, mengalihkan, dan menyelesaikan tiket dari WhatsApp.
- Hanya satu petugas yang bisa mengambil satu tiket.
- Jadwal piket sederhana: `/jaga` dan `/libur`. Notifikasi hanya ke petugas yang jaga.
- Pengingat jika tiket belum diambil, lalu eskalasi ke admin.
- Pelapor konfirmasi "sudah beres?". Jika belum, tiket dibuka lagi.
- Nilai layanan 1 sampai 5.
- Riwayat setiap perubahan status di tabel `ticket_events`.
- Laporan bulanan ke file CSV (bisa dibuka di Excel).
- Antrean kirim dengan jeda, batas pesan per nomor, dan peringatan jika nomor bot logout.

## Mulai cepat

```bash
npm install
cp .env.example .env     # lalu isi ADMIN_PHONES dengan nomor admin (format 628xxx)
npm test                 # 18 tes otomatis
```

### Coba tanpa WhatsApp (mode demo)

```bash
npm run demo
```

Ketik di terminal dengan format `<nomor> <pesan>`. Contoh:

```
0811111 /tambahpetugas 0822222 Budi
081333 /trouble printer farmasi tidak bisa cetak
081333 Ani 5
0822222 /ambil 1
```

Ketik satu baris, tunggu balasan, lalu lanjut. Jangan tempel banyak baris sekaligus karena pesan dari nomor berbeda diproses bersamaan.

### Jalankan dengan WhatsApp

1. Siapkan SIM khusus dan aktifkan WhatsApp di nomor itu (di HP biasa).
2. Pastikan `GATEWAY=baileys` di `.env`.
3. Jalankan `npm start`. Terminal menampilkan QR.
4. Di HP nomor bot: WhatsApp > Perangkat tertaut > Tautkan perangkat > scan QR.
5. Dari nomor admin, kirim `/tambahpetugas 08123456789 Budi` untuk menambah petugas IT.

Sesi login tersimpan di `data/auth`. Folder ini rahasia. Jangan di-commit (sudah ada di `.gitignore`).

## Perintah

| Siapa | Perintah |
|---|---|
| Semua | `/trouble`, `/tiketku`, `/status <kode>`, `/buka <kode>`, `/batal <kode>`, `/profil`, `/menu` |
| Petugas | `/daftar`, `/ambil <kode>`, `/selesai <kode> <catatan>`, `/tunda <kode> <alasan>`, `/alih <kode> <nomor>`, `/detail <kode>`, `/foto <kode>`, `/jaga`, `/libur`, `/rekap` |
| Admin | `/tambahpetugas <nomor> <nama>`, `/hapuspetugas <nomor>`, `/petugas` |

Kode boleh disingkat nomor urut hari ini, misalnya `/ambil 4`.

Tambah petugas lewat terminal (tanpa WhatsApp): `npm run add-user -- 08123456789 "Budi" tech`.

## Ganti nomor jika kena banned

Sistem sengaja memisahkan nomor bot dari data. Database tidak menyimpan nomor bot, jadi semua tiket dan riwayat tetap aman.

1. Siapkan SIM baru dan aktifkan WhatsApp di nomor itu.
2. Hentikan bot.
3. Hapus atau pindahkan folder `data/auth`.
4. Jalankan bot lagi dan scan QR dengan nomor baru.
5. Ubah `number` di `docs/config.json` menjadi nomor baru, lalu push ke GitHub.
6. Minta petugas IT menyimpan nomor baru dan mengirim satu pesan "halo" ke nomor itu.

Poster QR di unit tidak perlu dicetak ulang. Lihat bagian berikut.

### Tautan tetap dan QR tetap

Folder `docs/` berisi halaman kecil yang membaca nomor dari `docs/config.json`, lalu membuka WhatsApp ke nomor itu dengan pesan `/trouble` sudah terisi.

1. Di GitHub: Settings > Pages > Source: branch `main`, folder `/docs`.
2. Alamatnya jadi `https://<akun>.github.io/<repo>/`.
3. Buat QR code dari alamat itu (generator QR gratis mana pun) dan cetak untuk setiap unit.
4. Saat nomor ganti, cukup ubah `docs/config.json`.

Jika rumah sakit punya domain sendiri, arahkan subdomain seperti `lapor.rsdikendal.id` ke halaman ini, lalu cetak QR dari alamat itu.

### Jika nomor kena banned atau logout

Bot mengirim peringatan ke `ALERT_URL` (opsional) lalu berhenti. Cara termudah: pasang aplikasi ntfy di HP petugas IT, buat topik rahasia, dan isi `ALERT_URL=https://ntfy.sh/<topik>`.

Siapkan juga kanal darurat selama bot mati: nomor ekstensi telepon IT atau formulir web sederhana.

### Mengurangi risiko banned

- Bot hanya membalas. Ia tidak memulai chat ke nomor asing.
- Tidak ada fitur broadcast.
- Pesan keluar diberi jeda (`SEND_DELAY_MS`) dan satu nomor dibatasi `MAX_MSG_PER_MINUTE`.
- Gunakan nomor khusus yang sudah dipakai beberapa hari sebelum go live.
- Minta staf tidak memblokir atau melaporkan nomor bot.
- Pelapor sebaiknya yang chat duluan, dan petugas IT menyimpan nomor bot di kontak.

## Catatan penting tentang jalur gratis

Baileys adalah library tidak resmi. Penggunaannya melanggar ketentuan layanan WhatsApp, jadi nomor bisa diblokir kapan saja tanpa pemberitahuan. Kode ini sudah dirancang agar penggantian nomor murah, tetapi ini tetap bukan jalur yang stabil untuk layanan penting. Jika manajemen ingin kepastian, lapisan WhatsApp ada di satu file (`src/gateway/baileys.js`) dan bisa diganti dengan WhatsApp Business Platform resmi tanpa mengubah logika tiket.

Kode WhatsApp di repo ini diuji sampai tahap impor modul. Logika tiket diuji penuh lewat tes otomatis. Sambungan nyata ke WhatsApp perlu dicoba sendiri dengan satu nomor uji sebelum dipakai.

Jika pesan dari satu orang terbaca dengan nomor aneh (jid berakhiran `@lid`), kode memakai nomor asli bila WhatsApp menyediakannya. Jika tidak, periksa log dan sesuaikan `src/gateway/baileys.js`.

## Menjalankan terus-menerus

Di komputer atau server rumah sakit yang selalu menyala:

```bash
npm install -g pm2
pm2 start src/index.js --name tiket-wa
pm2 save
pm2 startup
```

Backup rutin folder `data/` (file `tiket.db` dan folder `auth`). Hentikan bot sebentar atau gunakan `sqlite3 data/tiket.db ".backup backup.db"` agar salinan konsisten.

## Laporan bulanan

```bash
npm run report -- 2026-12
```

Hasil: `reports/laporan-2026-12.csv` dan ringkasan di layar (jumlah per status, kategori, unit, rata-rata menit sampai diambil, rata-rata menit sampai selesai).

## Alur lapor singkat

Staf lama: satu pesan.

```
/trouble printer farmasi tidak bisa cetak
```

Staf baru: dua pesan. Bot meminta nama dan nomor unit sekali, lalu laporan yang sudah ditulis langsung dibuat menjadi tiket.

```
/trouble printer farmasi tidak bisa cetak
Ani 5
```

Bot membalas dengan nomor tiket, kategori, dan prioritas. Jika kategori meleset, petugas IT melihat uraian aslinya, jadi tidak ada laporan yang hilang.

## Mengubah kata kunci

`config/keywords.json` berisi kata kunci tiap kategori dan daftar kata yang memicu prioritas Mendesak. Tambahkan kata yang sering dipakai staf, misalnya nama aplikasi internal. Kata pendek (4 huruf ke bawah) harus cocok utuh, kata panjang cocok dari awal kata. Jika tidak ada yang cocok, kategorinya Lainnya.

## Mengubah unit dan kategori

Edit `config/units.json` dan `config/categories.json`. Tambahkan `"critical": true` untuk unit atau kategori yang otomatis menaikkan prioritas bila keduanya cocok. Urutan daftar menentukan angka pilihan di chat. Jika urutan berubah, pelapor lama yang unitnya tersimpan tetap aman karena yang disimpan adalah nama unit.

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
    outbox.js         antrean kirim dengan jeda
  gateway/
    baileys.js        satu-satunya file yang bicara ke WhatsApp
    console.js        mode demo
    memory.js         untuk tes
scripts/              laporan bulanan, tambah petugas
docs/                 halaman pengalih nomor untuk GitHub Pages
tests/                tes otomatis
```

## Privasi

Bot meminta pelapor tidak mengirim data pasien. Tetap beri tahu staf lewat kebijakan rumah sakit. Batasi akses ke server dan folder `data/`, karena berisi nomor telepon staf dan sesi WhatsApp.
