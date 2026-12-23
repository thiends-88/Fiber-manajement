# Fiber Manajement Core

Aplikasi manajemen fiber optik (OLT → ODC → ODP) yang **dibangun dari nol**
untuk lingkungan Arena. Fitur dipelajari dari aplikasi aslinya
(tanpa memakai kode aplikasi lama): manajemen OLT + card + port GPON, ODC/ODP dengan
tipe kabel standar, penugasan core berwarna TIA/EIA-598, laporan CSV, dan
manajemen user berbasis peran.

Fokusnya satu: **memperlihatkan alur core kabel dari OLT → ODC → ODP dengan
jelas** — port GPON mana, core warna apa, lewat splitter berapa tingkat, sampai
ke ODP mana. Aplikasi ini **tidak menghitung redaman/daya optik**; yang
ditampilkan hanya alur dan nama perangkat, supaya cepat dibaca teknisi di
lapangan.

## Fitur inti

1. **OLT** — perangkat, card (slot/tipe), port GPON + status, SFP/serial.
2. **ODC** — induk OLT, tipe kabel, lokasi, dan **port feeder OLT** yang
   menyuplai ODC tersebut — **boleh lebih dari satu port** (satu ODC bisa
   ditarik dari beberapa port feeder). Port feeder wajib milik OLT induk ODC.
3. **ODP** — induk ODC, tipe kabel, lokasi.
4. **Core** — penugasan core per kabel dengan warna standar TIA/EIA-598
   (12 warna per tube), status idle/terpakai/reserved/rusak, pelanggan,
   dan tujuan per core.
5. **Alur Core (halaman utama)** — begitu masuk, teknisi langsung melihat
   pohon jalur per core, urut seperti kenyataan di lapangan:

   ```
   OLT-PST-01 → ODC-001 (kabel 24 core)
     └─ Core 1 · Biru · Tube 1
         └─ SPL-1 (Splitter 1:4, input core 1)
             ├─ via out 1 → SPL-2 (Splitter 1:8)
             │     ├─ out 1 → ODP-001  (Splitter di dalam ODP: SPL-ODP1 1:8)
             │     └─ out 2 → ODP-003
             └─ 2 output belum diarahkan
   ```

   Contoh di atas berarti **1 port GPON** dipecah 1:4 lalu 1:8 di dalam ODC, dan
   tiap ODP memecah lagi 1:8 — cukup untuk menggambarkan kapasitas satu port
   tanpa perlu angka redaman. Sambungan **kabel langsung** (1 core ODC → 1 ODP
   tanpa splitter) dipisahkan di bawah pohon supaya tidak tercampur.
6. **Splitter bertingkat** — pilih rasio **1:2 / 1:4 / 1:8 / 1:16 / 1:32**,
   di dalam **ODC**. Aturan aplikasi yang sudah ada untuk **ODP adalah splitter
   1:8 bawaan/permanen**; jangan menganggap model ini sudah mendukung semua ODP
   tanpa splitter atau rasio berbeda. Cocokkan dengan keadaan lapangan. Setiap output splitter bisa
   diarahkan **ke ODP**, **di-cascade ke splitter berikutnya dalam ODC/ODP yang
   sama**, atau **ke ODC lain**. Jika beberapa output splitter harus masuk ke kabinet
   ODC yang sama, tiap output diarahkan ke **splitter penerima yang tepat** di ODC
   tersebut. Jalur dibedakan berdasarkan splitter penerima; nomor core/warna boleh
   berulang jika berasal dari kabel yang berbeda. Peta alur menampilkan tiap sumber,
   output, ODC tujuan, splitter penerima, lalu ODP. Daftar splitter ditampilkan sebagai
   jenjang bersarang (mis. **1:4 awal → output 1 → 1:4 kedua**); input core tahap
   lanjutan mengikuti induknya otomatis sehingga tidak dihitung sebagai core feeder baru.
   Topologi splitter bertingkat (mis. OLT → SPL 1:4 → SPL 1:8 di dalam ODC →
   ODP dengan SPL 1:8) bisa dimodelkan penuh, dan aplikasi otomatis membaca
   rantainya sesuai rasio splitter yang terpasang.
   Data demo memakai persis alur ini: **OLT → ODC-001 [SPL-1 1:4 → SPL-2 1:8] →
   ODP-001/ODP-003 [SPL 1:8]**, plus satu cabang **ODC anak**.
7. **ODC induk / ODC anak** — sebuah output splitter yang berada **di dalam ODC**
   bisa diarahkan ke **ODC lain**, sehingga ODC tujuan menjadi *ODC anak* dari
   ODC sumber (*induks*). Setiap jalur masuk ditautkan ke **splitter penerima tertentu**
   di ODC tujuan. Dengan demikian, nomor/warna core yang sama boleh tercatat pada
   kabel berbeda tanpa menyatukan jalur. Halaman ODC menampilkan semua jalur masuk
   (sumber, port, dan splitter penerima). Diperbolehkan
   berlapis (anak → cucu). Server menolak arah yang membentuk **lingkaran**
   (mis. ODC anak diarahkan balik ke induknya) dengan pesan
   *"Akan membentuk lingkaran ODC induk/anak"*, dan hanya splitter di dalam ODC
   yang boleh menargetkan ODC. Halaman **Alur Core** menelusuri seluruh rantai
   ODC induk → anak sampai ke ODP-nya.
7. **Mapping Core** — tempat **mencatat** sambungan: core ODC mana tersambung
   ke ODP mana, lengkap dengan penanda core yang sudah/belum tersambung. Satu
   core hanya boleh memiliki satu sambungan (dijaga di sisi server).
   **Peta Jalur Core** menampilkan **pohon jalur per core ODC**: 1 core masuk
   splitter lalu bercabang — output **→ ODP**, **→ cascade splitter lain**,
   atau **→ ODC anak** (lanjut ke splitter di dalamnya); port output yang belum
   diarahkan **diringkas** (tidak digambar satu per satu). **Sambungan kabel
   langsung** (1 core → 1 ODP tanpa splitter) dipisahkan dan diberi label
   tersendiri.
8. **Alur Core / Diagram** — halaman utama dengan **dua tampilan**:
   * **Alur Core** (bawaan) — pohon jalur per core seperti contoh di poin 5.
   * **Diagram** — gambar alur jaringan dari kiri ke kanan: OLT → port feeder →
     ODC → splitter (termasuk cascade bertingkat dan cabang ke **ODC anak**) →
     ODP → splitter di dalam ODP.
     Garis diberi label (porta feeder, core masuk, out N, dan `C1→C2` untuk
     sambungan core yang diwarnai sesuai standar TIA/EIA-598). Klik simpul untuk
     menyorot seluruh jalurnya, bisa zoom, dan label bisa disembunyikan.
     ODP yang belum dipetakan core ditandai garis putus-putus.
     **Warna core mengalir**: garis feed, cascade, dan output diwarnai sesuai core kabel ODC asal (TIA/EIA-598); titik warna di kanan-bawah ODP menunjukkan core yang masuk, dan Mapping menampilkan chip "core N · Warna" di tiap ODP.
     Klik simpul untuk menyorot jalurnya dan melihat **"Alur core sampai ke
     sini"** — rantai penuh dari OLT ke simpul itu (mis. `OLT-PST-01 → ODC-001 →
     SPL-1 → SPL-2 → ODP-001`), jawaban cepat untuk "core ini datang dari mana?".
9. **Laporan** — tab **Per Interface** dengan filter OLT/interface, ringkasan
   ODC/ODP unik dan rincian jalur sampai ODP; CSV/PDF mengikuti filter yang sama.
   Jalur belum dipetakan/perlu diperiksa tetap terpisah. Laporan Alur Core ODC,
   Power ODP dan Rekap Core tetap tersedia. Akses berbasis peran (admin/operator/user).

10. **Dashboard → Perangkat OLT** — rincian setiap OLT (nama/model), jumlah tiap
    tipe card, posisi shelf/slot, kapasitas, port tercatat, port aktif manual dan
    port terpakai berdasarkan mapping interface → core feeder. Feeder yang belum
    memiliki mapping valid ditandai terpisah. Rincian bisa dilipat dan ditautkan
    langsung ke OLT terkait; tombol **Muat ulang** mengambil data terbaru. OLT
    fixed-port ditampilkan sebagai port bawaan, bukan card fisik fiktif. Lihat
    [cara membaca angkanya](PANDUAN-INTERFACE.md#ringkasan-perangkat-olt-di-dashboard).

11. **Peta Jaringan / KMZ** — peta **citra satelit Esri** untuk seluruh OLT, ODC, dan ODP
    yang memiliki GPS valid, termasuk titik yang belum dipetakan sumbernya. Ikon
    dibedakan, **nama OLT/ODC/ODP langsung terlihat di samping simbol** tanpa
    perlu klik/hover. Titik bertumpuk dikelompokkan; nama mengikuti ikon saat grup
    dibuka/diperbesar. **Cari / pilih perangkat:** ketik `odp`, `odc`, `olt`, atau
    nama/lokasi/induk untuk menampilkan pilihan dari data yang sudah dimuat.
    Memilih hasil langsung memfokuskan titik dan membuka popup/detail, tanpa
    klik ikon kedua; perangkat tanpa GPS tetap dapat dipilih untuk melihat detail.
    Pilihan mengikuti filter aktif, mendukung keyboard/HP dan 20 hasil per halaman,
    tanpa request per ketikan atau perubahan inventaris. Tersedia **Tampilkan
    Semua Titik**, **Peta layar penuh**, dan **Unduh KMZ Lengkap** untuk Google
    Earth. Pada layar penuh tersedia **Cari ODC / ODP…** di atas: pilih hasil
    langsung menuju titik dan popup **tanpa keluar layar penuh**. GPS kosong
    diberi pesan di dalam peta; reset filter juga tersedia. Esc menutup saran
    dahulu, lalu Esc berikutnya/tombol keluar kembali ke tampilan biasa. Kolom Lokasi lama
    tetap disimpan; GPS dapat diisi terpisah atau dinonaktifkan tanpa menghapus
    alamat. **Impor jalur KMZ/KML/XML/CSV** dengan pratinjau dan konfirmasi,
    warna/belokan sumber, tampil/sembunyi/fokus/hapus per kumpulan, serta detail
    segmen. Koneksi skematis **dihapus dari peta dan KMZ**; mapping tetap utuh. Jalur
    impor **tidak membuktikan sambungan port/core**. KMZ lengkap menyertakan
    semua titik dan semua jalur tersimpan, meski layer disembunyikan. Peta/worker
    dimuat sesuai kebutuhan, geometri terpisah dari dashboard, jalur memakai
    Canvas dan batas ukuran untuk menjaga akses ringan. Zoom hingga **level 22**
    memakai pembesaran citra sumber, dengan fallback tile induk yang terbatas
    bila detail tidak tersedia. **Klik ikon ODP** langsung menampilkan popup
    sederhana: **nama ODP · bulatan warna core power · interface — ODC asal**,
    misalnya `1/2/1 — ODC0001`. Tidak perlu membuka modal atau keluar layar penuh.
    Rincian jalur, status dan catatan tetap opsional melalui sidebar/daftar. Asal
    belum dipetakan/konflik ditandai, bukan ditebak dari induk atau GPS. Data popup
    dimuat hanya saat dibuka, baca-saja; core power bukan pengukuran dBm. Citra dapat
    dimatikan untuk menghemat kuota. Lihat [panduan peta/GPS/KMZ dan impor jalur](PANDUAN-PETA-KMZ.md).

**Database lokal:** SQLite bawaan Node (`node:sqlite`), data utama di
`data/fiberops.db` dengan jurnal WAL/SHM. Tidak memakai Supabase/database eksternal.
Backup aktif harus melalui SQLite; **jangan menyalin `.db` saja atau menghapus DB
produksi untuk reset/login**. Demo otomatis hanya untuk pengembangan; produksi
memakai bootstrap admin tanpa menambah inventaris fiktif.

## Interface OLT dan penelusuran sampai ODP

- **ZTE C300/C320:** identitas `GPON 1/1/1` dari shelf / slot / port, dengan
  pratinjau nama CLI `gpon-olt_1/1/1`. Posisi dan kapasitas card mengikuti perangkat.
- **Multi-vendor:** profil port PON langsung (mis. HSGQ) tanpa form card, atau nama
  interface manual sesuai model OLT. Bukan integrasi SSH/SNMP/monitoring otomatis.
- **Pemetaan eksplisit:** pilih feeder di Edit ODC, lalu catat interface → core
  kabel feeder pada **Mapping Core → Interface OLT → Core Feeder**. Bagian yang
  sama tersedia pada detail ODC. Daftar feeder saja tidak menentukan asal core.
- **Alur Core / Diagram:** filter OLT + interface hanya menampilkan cabang sumber
  tersebut, termasuk cascade dan ODC anak. ODC/jalur masuk berbeda tidak digabung
  sehingga sumber tidak tertukar pada kabinet bersama.
- **Detail ODP:** tampilkan semua jalur asal hingga interface OLT. Tautan interface
  membuka Alur Core dengan filter yang sesuai; pilihan juga tersimpan pada URL.
- **Laporan → Per Interface:** pilih OLT dan interface untuk membaca core
  feeder (warna/tube), output splitter, ODC anak dan ODP tujuan. Pencarian
  memilih interface beserta seluruh cabangnya. CSV/PDF memuat hasil filter,
  status manual, lokasi dan catatan; ODP dihitung unik walau memiliki beberapa
  jalur. Tersedia Muat ulang, port tanpa mapping, dan kelompok sumber belum pasti.
- **Data lama aman:** migrasi tidak membuat mapping secara otomatis. Tersedia
  penanda/filter **Belum dipetakan**, perlindungan hapus port/card/feeder yang masih
  dipakai, dan peringatan input core ganda. Status port tetap catatan manual.

**Panduan teknisi, contoh ZTE, penyiapan HSGQ, dan cakupan model kabel:**
[PANDUAN-INTERFACE.md](PANDUAN-INTERFACE.md).

## Langsung ke input ODC / ODP

Untuk daftar perangkat yang panjang, **klik nama atau baris ODC/ODP**: tampilan
langsung berpindah ke area input perangkat itu, tanpa menggulir daftar manual.
Nama/induk perangkat tetap terlihat agar input tidak tertukar.

- Gunakan tombol **Core**, **Interface feeder / Asal interface**, atau **Splitter**
  untuk menuju bagian yang dibutuhkan.
- **Kembali ke daftar ODC/ODP** membawa fokus ke perangkat yang sama; filter
  pencarian tetap dipertahankan. **Ke area input ODC/ODP** membuka kembali panel.
- Klik perangkat yang sama tidak menutup pilihan atau memuat ulang data.
  Keyboard **Enter/Space**, URL pilihan, Back/Forward dan tampilan HP didukung.
- Membuka area input hanya navigasi, **bukan menyimpan/mengubah inventaris**.
  Form, ID, hak akses dan data lama tetap dipakai; peran pembaca tetap mode baca.

Fitur ini ditambahkan pada **PR #11**, bukan PR #10. Gunakan setelah perubahan
sudah di-merge dan instalasi diperbarui; hasil uji/batas jaminan tercatat di
[laporan update dan navigasi](UJI-UPDATE-EXISTING-2026-11-06.md).

## Pencarian ODC/ODP dengan pilihan langsung

Kolom pencarian pada **ODC**, **ODP**, **Alur Core / Diagram**, serta
**Laporan → Per Interface / Alur Core ODC / Power ODP** menampilkan saran dari
perangkat yang sudah tercatat. Ketik `odp` atau `odc`, lalu klik/sentuh satu
hasil atau gunakan **↑/↓ + Enter**. Nama sama tetap dibedakan menurut ID.

- **ODC/ODP:** langsung menuju area input perangkat tersebut, tanpa klik baris
  kedua atau menggulir daftar panjang. Hak tulis tetap mengikuti peran.
- **Alur Core/Diagram:** memilih jalur yang memuat ID perangkat, mempertahankan
  asal dan cabang lengkap; diagram langsung membuka sorotan/rinciannya.
- **Laporan:** menyaring hasil dan ekspor CSV/PDF menurut pilihan. Per Interface
  tetap menampilkan seluruh jalur interface yang memuat perangkat, bukan hanya
  satu baris ODP. Di Power ODP, memilih ODC berarti **induk inventaris**,
  bukan bukti sumber fisik.
- Pencarian teks biasa (core, warna, splitter, interface, lokasi) tetap bekerja
  sesuai menu. Saran mengikuti filter aktif, maksimal **20 per halaman**, lokal
  dari data yang sudah dimuat, tanpa request per ketikan atau perubahan DB.
- **Dropdown Pilih ODC/ODP pada Mapping/form, pencarian OLT dan pencarian segmen
  tidak diubah.** Peta tetap mendukung pencarian OLT/ODC/ODP dan popup ringkasnya.

Lihat [cara memakai pencarian](PANDUAN-INTERFACE.md#pencarian-odcodp-di-menu-terkait)
dan [cakupan pengujiannya](UJI-PENCARIAN-ODC-ODP.md). Perubahan di working branch
belum otomatis terpasang pada server Proxmox.

## Tampilan (mode + warna)

Tampilan diatur dari **tombol di pojok kanan atas** (tersedia juga di halaman
login). Panel tertutup secara bawaan — hanya berupa ikon kecil — sehingga tidak
mengganggu tampilan aplikasi; klik untuk membuka, klik di luar atau tekan Esc
untuk menutup. Pilihan tersimpan otomatis di browser. Dua pilihan yang bebas
dikombinasikan:

**Mode tampilan**

| Mode | Keterangan |
| --- | --- |
| Terang | putih bersih, cocok untuk ruangan terang / presentasi |
| Gelap (default) | abu gelap, nyaman untuk pemakaian lama |
| Pekat | hitam pekat (hemat daya di layar OLED) |
| Auto | otomatis mengikuti pengaturan terang/gelap sistem operasi |

**Warna aksen:** Aurora (ungu+cyan), Samudra (biru), Zamrud (hijau),
Senja (merah muda+jingga), Neon (lime+magenta).

Menambah pilihan cukup: tambahkan entri di `src/lib/theme.js` dan blok CSS
`html[data-mode="..."]` / `html[data-accent="..."]` di `src/styles.css`.

## Menjalankan (pengembangan)

```bash
npm install            # sekali saja
node server.mjs        # API di port 4500
npm run dev            # frontend di port 8080 (proxy /api → 4500)
```

## Produksi / deploy (mis. Proxmox)

Syarat: **Node.js 22.13+**; diuji pada Node 22.22.3. Runtime memakai SQLite
bawaan Node dan tidak membutuhkan `node_modules` setelah frontend di-build.
Satu proses `node server.mjs` melayani API dan frontend.

**Produksi berbeda dari demo:** wajib `NODE_ENV=production`, path DB/volume yang
benar, admin dengan password pribadi, dan build `dist/`. Startup menolak DB/build
hilang atau pengguna kosong; tidak membuat perangkat demo. Password pabrik
`Arena123!` dan sesi akun yang masih memakainya diblokir pada mode produksi.

```bash
npm ci
npm run build
# Pemeriksaan read-only pada DB yang SUDAH ada (bukan membuat DB baru):
node scripts/preflight.mjs /path/database-anda/fiberops.db
```

**Update instalasi existing tanpa mengganti akun/password atau mereset input:**
ikuti **[PERINTAH-UPDATE-PROXMOX.md](PERINTAH-UPDATE-PROXMOX.md)**. Jalur ini
mempertahankan unit/mode/path DB, mencadangkan data, menguji migrasi pada salinan,
dan memeriksa seluruh nilai/ID lama. Helper baru harus sudah masuk `main` terlebih
dahulu. Bukti sampel dan batas jaminan:
**[UJI-UPDATE-EXISTING-2026-11-06.md](UJI-UPDATE-EXISTING-2026-11-06.md)**.

Untuk **instalasi baru atau hardening produksi**, ikuti
**[DEPLOY-PROXMOX.md](DEPLOY-PROXMOX.md)**: bootstrap/rotasi password melalui stdin,
systemd, HTTPS/origin, ownership Docker, backup dan rollback. Hardening ini
terpisah dari pembaruan kode existing, bukan syarat mengubah akun secara otomatis.
**Jangan update hanya dengan `git pull` lalu restart**, jangan menghapus DB agar
login berhasil, dan jangan mengganti volume.
Setelah upgrade keamanan, hard-refresh sebelum login ulang; sesi lama dicabut
sekali untuk menutup risiko token yang pernah masuk URL/log. Tunggu PR/release
perubahan disetujui dan di-merge; panduan ini tidak menyatakan semua perubahan
pada branch review sudah ada di `main`.

## Uji otomatis halaman (anti "halaman blank")

Uji ini merender **semua halaman** memakai jsdom + data sungguhan dari server,
lalu memastikan data demo ikut tampil (mis. `Alur Core`, `SPL-1`, `ODC-001`,
badge `ODC anak`, `Sambungan Kabel Langsung`) dan tidak ada pesan error render:

```bash
node server.mjs            # server harus jalan (data demo)
npm run test:render        # hasil: SEMUA HALAMAN TAMPIL NORMAL
```

Kanvas geografis pada smoke test jsdom diganti renderer sederhana (jsdom tidak
memiliki layout/SVG peta nyata). Pengujian Leaflet, clustering, tile gagal, dan
unduhan KMZ sebenarnya berada di `npm run test:map:browser` dan
`npm run test:routes:browser` (impor/ekspor worker dan Canvas jalur).
Uji render menunggu data/cascade yang belum selesai (batas 5 detik), bukan
hanya jeda tetap setelah klik. Untuk menguji respons lambat tanpa mengubah server:
`UJI_RENDER_SPLITTER_DELAY_MS=750 npm run test:render`.
Hasil, batas verifikasi, dan bukti preservasi migrasi dicatat di
[validasi Peta/KMZ 31 Oktober 2026](AUDIT-PETA-KMZ-2026-10-31.md).

Kalau ada halaman yang kosong/error (mis. `X is not defined`), uji ini GAGAL
dan menyebutkan rutenya. Port server bisa diganti: `ARENA_API_PORT=3000 npm run test:render`.

## Uji otomatis lainnya (sebelum masuk Proxmox)

```bash
npm run build         # siapkan dist untuk uji tata letak runtime
npm test              # seluruh regresi, termasuk audit sesi, data, dan interaksi UI
npm run test:logic    # topologi, alur core, data kabel, peta jalur core (murni, 70 pemeriksaan)
npm run test:api      # login, hak akses, CRUD semua entitas, penjaga validasi
npm run test:interfaces # penamaan, sumber jalur, API baru, persistensi, migrasi
npm run test:interfaces:ui # alur pencatatan interface → ODC → mapping → ODP
npm run test:audit    # 47 skenario: sesi, pengamanan sambungan, race UI
npm run test:dashboard # 31 skenario API/UI: per OLT/card, hitungan, port bawaan, refresh
npm run test:navigation # 28 cek DOM: pilih ODC/ODP langsung ke input; termasuk npm test
npm run test:layout   # server tetap jalan hanya dengan file yang disalin Dockerfile
npm run test:predeploy # 57 pemeriksaan keamanan, restart, bootstrap, backup WAL, preflight
npm run test:regression # 46 regresi: otorisasi tertunda, simpan atomik, dependency
npm run test:map      # peta/GPS/KMZ, detail sambungan ODP + impor/store/API/worker/cache jalur
npm run test:odp-detail # 43 logika/kontrak + 26 UI: popup ringkas/rincian ODP, core, sumber, race, baca-saja
npm run test:routes   # 77 pemeriksaan jalur saja (bagian dari test:map/npm test)
# Opt-in: Chromium lokal terpasang; tidak mengunduh browser otomatis:
CHROMIUM_EXECUTABLE=/usr/bin/chromium npm run test:navigation:browser # 35 cek nyata desktop/HP, no-write dan pelestarian data
CHROMIUM_EXECUTABLE=/usr/bin/chromium npm run test:browser # 20 skenario browser produksi
CHROMIUM_EXECUTABLE=/usr/bin/chromium npm run test:map:browser # 52 skenario Leaflet/KMZ/GPS/pencarian layar penuh/popup ODP
CHROMIUM_EXECUTABLE=/usr/bin/chromium npm run test:routes:browser # 22 skenario impor/Canvas/worker/mobile
npm run test:render   # semua halaman ter-render (butuh server demo jalan)
# Opt-in, hanya lingkungan uji Linux dengan sudo -n; Git/npm/systemctl dimock:
npm run test:update-native # 15 skenario updater dengan SQLite/API nyata
npm run test:preservation  # 13 unit manifest read-only, termasuk hash/BigInt/sequence
# Opt-in, Linux + sudo -n/root; Git/SQLite/API/UID nyata, systemctl dimock:
npm run test:update-existing # 27 skenario upgrade, 35 cek integrasi + 13 unit; npm nyata pada legacy
```

Yang diperiksa `npm run test:api`: login/logout & token, hak akses per peran
(admin/operator/user), CRUD OLT–kartu–port, ODC + port feeder banyak input, ODP,
splitter (rasio sah, tempat di ODC/ODP, cascade, output → ODC anak, cegah
lingkaran), mapping core (core ganda → 409), manajemen user, dashboard/laporan,
input rusak tidak membuat server mati, serta penjaga bahwa **API tidak menyajikan field redaman/daya sebagai fitur aktif**
(`tx_power`, `rx_power`, `power_dbm`, `feeder_loss_db`, `loss_db`). Kolom/nilai legacy
jika ada tetap disimpan di DB/backup, bukan dibuang saat restart.

Hasil audit dan perbaikan alur, aturan receiver/kabel yang dipertahankan,
serta batas pengujian dicatat di **[AUDIT-ALUR.md](AUDIT-ALUR.md)**.
Sesi diverifikasi ke server saat membuka aplikasi dan berlaku maksimal tujuh hari.

Audit pra-deploy lanjutan, reproduksi masalah, hasil browser production dan batas
jaminan ada di **[AUDIT-PRA-DEPLOY.md](AUDIT-PRA-DEPLOY.md)**. Pengujian aplikasi
bukan pengganti pemeriksaan host Proxmox, firewall/TLS dan sambungan fisik.
Hasil pemeriksaan **29 Oktober 2026**, perbaikan request tertunda/transaksi/
form, pembaruan DOMPurify, dan bukti pelestarian data ada di
**[AUDIT-LANJUTAN-2026-10-29.md](AUDIT-LANJUTAN-2026-10-29.md)**.
Audit menyeluruh terbaru **4 November 2026** mencakup perbaikan logout yang belum
terkonfirmasi, loop antar-ODP, dan validasi email akun; seluruh suite, 71 skenario
browser, 12 pemeriksaan render, dan 15 skenario updater lulus. Reproduksi,
hasil, dan batas verifikasi ada di
**[AUDIT-MENYELURUH-2026-11-04.md](AUDIT-MENYELURUH-2026-11-04.md)**.
Panduan operasional: **[DEPLOY-PROXMOX.md](DEPLOY-PROXMOX.md)**.

## Login demo (hanya pengembangan, bukan produksi)

Akun berikut dibuat pada database demo pengembangan, bukan pada startup production.
Jangan mengekspos dev server/data demo ke internet sebagai deployment produksi.


| Peran    | Email                 | Password    |
| -------- | --------------------- | ----------- |
| admin    | `admin@arena.test`    | `Arena123!` |
| operator | `operator@arena.test` | `Arena123!` |

- **admin**: kelola data + kelola user
- **operator**: kelola data jaringan
- **user**: hanya baca

## Struktur

| File | Isi |
| --- | --- |
| `server.mjs` | API HTTP + skema & seed SQLite (tanpa dependensi npm), termasuk migrasi otomatis DB lama |
| `src/lib/interfaces.js` | Profil dan penamaan interface multi-vendor |
| `src/lib/interface-routes.js` | Penelusuran sumber interface ke ODP tanpa menebak daftar feeder |
| `src/lib/interface-topology.js` | Graf terpisah per core/jalur masuk untuk menjaga sumber tetap benar |
| `src/lib/fiber.js` | Konstanta kabel, warna core TIA/EIA-598, status |
| `src/lib/topology.js` | Tata letak diagram + `buildUpstreamChains()` (alur core ke hulu) — murni, bisa diuji via node |
| `src/components/JalurCore.jsx` | Komponen gambar alur core (chip warna core, pohon jalur) — dipakai Alur Core & Mapping |
| `src/lib/jalur-core.js` | Pohon jalur per core ODC: 1 core → splitter → ODP / ODC anak (murni, bisa diuji via node) |
| `src/components/TopologiDiagram.jsx` | Diagram SVG interaktif OLT → ODC → splitter → ODP |
| `src/pages/Mapping.jsx` | Catat sambungan core ODC → ODP (pohon splitter + sambungan kabel langsung) |
| `src/pages/Topologi.jsx` | **Halaman utama "Alur Core"**: pohon jalur per core + tampilan Diagram |
| `src/components/SplitterManager.jsx` | Kelola splitter (rasio, input core) & arah tiap output (ODP / cascade / ODC anak) |
| `src/lib/api.js` | Klien fetch + sesi token |
| `src/components/CoreManager.jsx` | Grid core interaktif (dipakai ODC & ODP) |
| `src/pages/*` | Alur Core (halaman utama), Dashboard, OLT, ODC, ODP, Mapping Core, Peta/KMZ, Laporan, Users |
| `data/fiberops.db` | DB utama; WAL/SHM dan backup privat diabaikan Git; seed demo hanya pengembangan |
| `server/security.mjs` | Hash/password, origin, cookie, redaksi URL dan pembatas login |
| `scripts/create-admin.mjs` / `set-password.mjs` | Provisioning/rotasi lokal via stdin, tanpa menimpa identitas inventaris |
| `scripts/preflight.mjs` / `backup.mjs` | Pemeriksaan read-only dan snapshot SQLite konsisten |
