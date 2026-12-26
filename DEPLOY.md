# Panduan Deploy (Render, paket gratis)

Aplikasi ini hanya memakai Node.js 22 tanpa dependensi tambahan, sehingga deploy cukup menghubungkan repo GitHub.

## Langkah

1. Buka https://render.com lalu pilih **Get Started** dan masuk dengan akun GitHub.
2. Klik **New +**, pilih **Blueprint**, lalu pilih repo `Chatbot-Layanan-Fakultas-UC-3-4-Kelompok-4-D`. Render membaca `render.yaml` dan mengisi semua pengaturan otomatis.
3. Klik **Apply** dan tunggu status **Live** (sekitar 1 sampai 3 menit).
4. Buka alamat yang tampil di bagian atas halaman layanan (bentuknya `https://nama-layanan.onrender.com`).

Cara manual (bila Blueprint tidak dipakai): **New + > Web Service**, pilih repo, isi:

| Kolom | Isi |
|-------|-----|
| Runtime | Node |
| Build Command | `echo ok` |
| Start Command | `node --no-warnings src/server.js` |
| Health Check Path | `/api/health` |
| Environment | `NODE_VERSION=22`, `TRUST_PROXY=true`, `ADMIN_KEY=<kunci rahasia>` |

## Variabel lingkungan

| Nama | Fungsi |
|------|--------|
| `PORT` | Diisi otomatis oleh hosting |
| `TRUST_PROXY` | `true` agar pembatas laju membaca alamat pengguna asli di belakang proxy |
| `ADMIN_KEY` | Kunci panel statistik. Bila kosong, panel terbuka untuk siapa saja |
| `DB_FILE` | Jalur berkas basis data. Kosong berarti basis data di memori |

## Catatan paket gratis

- Layanan tidur setelah sekitar 15 menit tanpa akses. Akses pertama setelah tidur bisa memakan waktu sekitar satu menit. **Buka alamatnya beberapa menit sebelum demo.**
- Basis data di memori dibuat ulang saat layanan restart: FAQ dan dokumen kembali ke data awal, tetapi riwayat percakapan dan statistik ikut hilang. Untuk menyimpan permanen, pasang disk berbayar lalu isi `DB_FILE` dengan jalur disk tersebut.
- Kebijakan paket gratis hosting dapat berubah. Periksa halaman harga sebelum dipakai.

## Alternatif hosting

Railway, Koyeb, Fly.io, atau VPS apa pun dapat dipakai. Untuk layanan berbasis Docker, gunakan `Dockerfile` pada repo ini. Untuk VPS biasa: pasang Node.js 22, jalankan `git clone`, lalu `PORT=3000 TRUST_PROXY=true ADMIN_KEY=... node --no-warnings src/server.js` (disarankan dengan `pm2` atau `systemd` agar hidup kembali setelah restart).

## Catatan versi RAG (knowledge base dokumen)

- Jalankan `npm install` pada server (dependensi `unpdf` untuk PDF). Tanpa itu aplikasi tetap berjalan, tetapi PDF berstatus Failed dengan pesan jelas; DOCX, TXT, dan MD tetap berfungsi.
- Basis data berkas default `data/chatbot.db` (dokumen unggahan, indeks, riwayat). Pada hosting dengan disk sementara, arahkan `DB_FILE` ke folder permanen atau terima bahwa unggahan hilang saat server dibuat ulang; SK Rektor di folder `knowledge/` dimasukkan ulang otomatis.
- Atur `ADMIN_KEY` agar pengelolaan dokumen aktif (tanpa kunci, endpoint admin menjawab 403). `STAFF_KEY` opsional.
