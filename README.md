# Les Hijau — panduan pemasangan

Aplikasi administrasi dan keuangan les: murid, guru, pembayaran (dengan bukti foto/PDF), pengingat WhatsApp, pengeluaran, dashboard, dan laba rugi.

**Satu kode, jalan di HP dan web.** Data disimpan dulu di perangkat (bisa dipakai tanpa internet), lalu disalin ke Google Sheet lewat Google Apps Script. Bukti pembayaran disimpan di Google Drive.

```
Aplikasi HP (APK) ┐                         ┌─ Google Sheet (tab murid, guru, bayar, keluar, config)
                  ├─ sync ⇄ Apps Script ⇄ ──┤
Web (PWA)         ┘   (cek token, kunci      └─ Google Drive (folder "Les Hijau - Bukti Pembayaran")
   ⇅                   antrean, gabung data)
Penyimpanan lokal (IndexedDB)
```

## Isi folder

| Folder / file | Isi |
|---|---|
| `web/` | Aplikasinya (HTML, JS). Dipakai untuk web dan APK. |
| `web/js/store.js` | Penyimpanan lokal + antrean sinkronisasi. |
| `apps-script/Code.gs` | Back end yang ditempel ke Google Apps Script. |
| `.github/workflows/` | Merakit APK otomatis dan menayangkan web ke GitHub Pages. |
| `data-awal.json` | Data contoh dari versi sebelumnya (boleh diimpor, boleh tidak). |
| `test/` | Server tiruan untuk mencoba di komputer sendiri. |

---

## Langkah 1 — Google Sheet + Apps Script (±10 menit)

1. Buka Google Drive dengan akun Google usaha/keluarga, buat **Google Spreadsheet** baru, beri nama misalnya `Les Hijau Database`.
2. Di spreadsheet itu: **Extensions → Apps Script**.
3. Hapus isi `Code.gs`, lalu tempel seluruh isi file `apps-script/Code.gs`. Simpan.
4. (Disarankan) **Project Settings** (ikon roda gigi) → centang *Show "appsscript.json"* → buka file itu dan tempel isi `apps-script/appsscript.json`.
5. Di editor, pilih fungsi **`setup`** di menu atas, klik **Run**, lalu izinkan akses (Sheet dan Drive).
   - Fungsi ini membuat tab-tab Sheet, folder bukti di Drive, dan **OWNER_TOKEN**.
   - Buka **Execution log**: di sana tertulis token Owner. **Simpan baik-baik**, ini kunci Owner.
   - Token juga bisa dilihat/diganti di **Project Settings → Script Properties → OWNER_TOKEN**.
6. **Deploy → New deployment** → jenis **Web app**:
   - *Execute as*: **Me**
   - *Who has access*: **Anyone**
   - Klik **Deploy**, lalu salin **Web app URL** (berakhiran `/exec`). Ini "alamat server".

> "Anyone" diperlukan agar aplikasi bisa menghubungi server tanpa login Google. Keamanannya dijaga oleh token: tanpa token yang benar, server menolak semua permintaan.

**Mengubah kode server nanti:** edit `Code.gs` → **Deploy → Manage deployments** → ikon pensil → *Version: New version* → Deploy. Alamat server tetap sama.

## Langkah 2 — GitHub (web + APK otomatis)

1. Buat repositori baru di GitHub (misalnya `les-hijau`). Repositori **public** bisa memakai GitHub Pages gratis; aman karena tidak ada token di kode.
2. Unggah semua isi folder ini ke repositori (lewat *Add file → Upload files*, atau `git push`).
3. **Settings → Pages → Source: GitHub Actions.**
4. Buka tab **Actions**. Dua proses berjalan otomatis setiap ada perubahan di branch `main`:
   - **Deploy web (GitHub Pages)** → alamat web muncul di Settings → Pages, misalnya `https://namaanda.github.io/les-hijau/`.
   - **Build APK** → buka run terbaru → bagian **Artifacts** → unduh **les-hijau-apk** (berisi `les-hijau.apk`).
   - Setiap perubahan juga menjadi rilis baru di halaman **Releases**. Tautan unduhan tetap: `https://github.com/leshijau-app/les-hijau/releases/latest/download/les-hijau.apk` (bisa dibuka langsung di HP, tanpa akun GitHub).

## Langkah 3 — Pasang di perangkat

- **Laptop / HP lewat browser:** buka alamat GitHub Pages. Di Chrome pilih menu ⋮ → *Install app / Tambahkan ke layar utama*.
- **HP Android (APK):** unduh `les-hijau.apk`, buka, izinkan *Install unknown apps* bila diminta.

## Langkah 4 — Masuk dan mulai (versi 2)

1. Buka aplikasi. Pertama kali, aplikasi menampilkan **Buat akun Owner**: isi nama, username, password, dan **kode setup** (= nilai `OWNER_TOKEN` di Script Properties). Kode ini hanya dipakai sekali.
2. Berikutnya cukup **masuk dengan username + password**. Alamat server sudah tertanam di `web/js/config.js`.
3. Atur tarif, biaya daftar, buku, lokasi di **Pengaturan**, lalu isi data **Guru** dan **Murid**.

### Menambah akun guru / admin

1. Pastikan gurunya sudah ada di **Database → Guru**.
2. **Pengaturan → Akun & hak akses → +**: isi nama, pilih data guru, username, centang **Jadikan admin** bila perlu.
3. Password awal selalu **krakatau123**. Pesan berisi alamat, username, dan password disalin otomatis untuk dikirim lewat WhatsApp.
4. Saat pertama masuk, guru **wajib membuat password baru**.
5. Lupa password: Owner menekan **Reset password** (kembali ke krakatau123, sesi lama otomatis keluar).

| Peran | Melihat | Mengubah |
|---|---|---|
| Owner | Semua, termasuk Laba rugi, Pengaturan, Akun, Activity log, Ekspor | Semua |
| Guru · Admin | Dashboard, pembayaran, database murid & guru, pengeluaran, kelas & honor sendiri | Pembayaran, bukti, murid, guru, pengeluaran |
| Guru | Kelas saya (murid yang ia ajar) dan Honor saya beserta buktinya (server hanya mengirim data itu) | Profil & password sendiri |

### Memperbarui tampilan dari mockup Claude

`web/index.html` dirakit dari mockup artifact Claude: `python3 tools/build-web.py mockup-index.html`. Skrip ini mengganti logo, memasang `store.js` (penyimpanan lokal + sinkron) dan menyisipkan `web/js/server.js` (masuk/akun/profil lewat Apps Script).

---

## Lima aturan yang membuat sistem ini jalan

1. **Simpan lokal dulu.** Aplikasi baca/tulis ke perangkat. Internet hanya untuk menyalin. Status sinkron tampil di bar tepat di bawah header (lihat bagian *Status bar sinkron*).
2. **Id unik per catatan.** Setiap catatan punya id, waktu edit (`updatedAt`), tanda hapus, dan isi.
3. **Edit terakhir menang.** Dua perangkat mengubah catatan yang sama → yang waktu editnya paling baru dipakai. (Pastikan jam HP/laptop benar.)
4. **Hapus = beri tanda.** Baris di Sheet tidak dibuang, hanya `deleted = TRUE`, supaya perangkat lain ikut menghapus.
5. **Username + password, sesi 30 hari.** Password hanya disimpan sebagai hash bergaram di tab `akun`. Token sesi acak, disimpan di perangkat; di server hanya hash-nya. Tidak ada rahasia di kode atau repositori.

## Status bar sinkron

Bar tipis di bawah header selalu menunjukkan keadaan data perangkat ini:

| Tampilan | Artinya |
|---|---|
| 🟢 **Tersinkron 12.10** | Data di perangkat sama dengan Google Sheet. Di bawahnya tertulis berapa yang terkirim / diterima. |
| 🟡 **Mengunggah bukti 1 dari 2… / Mengirim 3 perubahan… / Mengambil data terbaru…** | Sedang sinkron, dengan garis progres. |
| 🟡 **n perubahan belum terkirim** | Ada catatan baru; dikirim otomatis dalam beberapa detik. |
| ⚪ **Offline** | Tidak ada internet. Aplikasi tetap bisa dipakai; perubahan disimpan di perangkat. |
| 🔴 **Gagal sinkron** | Server menolak atau error. Ketuk tombol sinkron untuk coba lagi. |
| 🔴 **Belum tersambung ke server** | Belum masuk dengan alamat server + token (menu *Akun saya*). |

Sinkron berjalan **otomatis** saat web/aplikasi dibuka, saat aplikasi dibuka lagi dari latar belakang, saat internet kembali, beberapa detik setelah ada perubahan, dan setiap menit. Sinkron **manual**: ketuk tombol ⟳ di ujung kanan bar (di laptop bertuliskan *Sinkronkan*), atau tombol *Sinkronkan sekarang* di Pengaturan / Akun saya.

## Struktur Google Sheet

Setiap tab (`murid`, `guru`, `bayar`, `keluar`, `config`, `log`) memiliki kolom teknis di kiri dan kolom mudah dibaca di kanan:

`key | updatedAt | deleted | updatedBy | syncedAt | json | …kolom yang mudah dibaca`

- Jangan mengubah kolom `key` s.d. `json` secara manual. Kolom di kanannya boleh dipakai untuk filter, rumus, atau laporan.
- Untuk mengubah data, gunakan aplikasi (perubahan manual di Sheet tidak dikirim balik ke perangkat).

## Bukti pembayaran

- Saat mencatat pembayaran, pilih **Bukti pembayaran** (foto atau PDF, maks. 8 MB). Foto otomatis diperkecil.
- Jika offline, bukti disimpan di perangkat dan diunggah otomatis saat tersambung.
- File tersimpan di Drive: `Les Hijau - Bukti Pembayaran / 2026-12 / …`, dan tautannya tercatat di kolom `bukti` tab `bayar`.
- Tombol **Bukti** di daftar transaksi membuka file lewat server (hanya Owner dan admin), jadi folder Drive tidak perlu dibagikan.

## Mencoba di komputer sendiri (opsional)

```bash
npm run dev        # server tiruan + aplikasi di http://localhost:8787
npm test           # uji protokol server (Code.gs asli dijalankan dengan tiruan Google)
```
Di aplikasi lokal: alamat server `http://localhost:8787/exec`, token `owner-test-token-123`.

## Batasan yang perlu diketahui

- APK yang dirakit adalah versi *debug*: cukup untuk dipasang sendiri dan dibagikan ke guru, belum untuk Play Store (perlu kunci tanda tangan rilis).
- Pembatasan menu Laba rugi untuk admin dilakukan di aplikasi. Guru biasa benar-benar hanya menerima data miliknya dari server.
- Apps Script punya kuota harian akun Google; untuk les skala keluarga jauh dari batas.
- Data yang tersimpan di perangkat dihapus saat **Keluar dari perangkat ini** (menu Akun saya). Perubahan yang belum terkirim akan diperingatkan dulu.
