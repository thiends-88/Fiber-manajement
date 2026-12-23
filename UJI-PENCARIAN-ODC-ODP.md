# Pengujian autocomplete perangkat ODC / ODP

## Cakupan dan status

Perubahan pada working branch `arena/86daf7a0-fiber-manajement`, berbasis
`db76bff8b9bd6061ff584ce8b02e41259edfb8a3`. Dokumen ini mencatat pengujian lokal
serta live preview sintetis, **bukan bukti deployment ke Proxmox**. Tidak ada
merge, reinstall, perubahan akun/password produksi, atau reset database pengguna.

Sesuai pilihan **Hanya kolom pencarian**:

- Manajemen ODC dan ODP: saran lokal → ID tepat → area input yang sudah ada.
- Alur Core / Diagram: saran mengikuti sumber aktif → kelompok jalur yang
  memuat ID tepat → hasil/sorotan/rincian, dengan jalur lengkap tetap terbaca.
- Laporan Per Interface / Alur Core ODC / Power ODP: saran kontekstual → hasil
  dan ekspor terfilter. Pemilihan ODC pada Power ODP berarti induk inventaris,
  bukan konfirmasi asal fisik.
- Dropdown native ODC/ODP pada Mapping/form, pencarian OLT, pencarian segmen
  kabel dan Rekap Core tidak diubah. Peta mempertahankan dukungan OLT/ODC/ODP,
  zoom/popup ringkas, label permanen, GPS kosong, layar penuh dan ekspor KMZ.
- Perluasan berikutnya: **pencarian ODC/ODP di dalam peta layar penuh**. Pilihan
  menuju titik dan popup yang sama tanpa keluar, query tersinkron, mengikuti
  filter aktif dan menyediakan reset. GPS kosong diberi nama/induk inventaris
  serta pesan/fokus di dalam dialog, bukan sidebar di belakangnya.

Helper/komponen pencarian dipakai bersama agar normalisasi, urutan, paginasi
20 opsi, keyboard/IME dan tampilan HP konsisten. Tidak ada paket baru, endpoint,
migrasi atau penulisan data pencarian. `Dockerfile` menyertakan helper lokal
baru karena CLI preflight memakai `interface-routes.js`; layout runtime tanpa
`node_modules` dan preflight ikut diuji, bukan hanya build frontend.

## Hasil akhir

| Perintah / pengujian | Hasil |
| --- | --- |
| `npm run build` | Lulus; peringatan ukuran chunk >500 kB yang sudah ada tetap dilaporkan. |
| `npm test` | Seluruh rangkaian lulus, termasuk logika, API, UI, laporan, keamanan/runtime, migrasi dan preservasi. |
| `npm run test:search` | 12 logika + 21 skenario UI lulus; ikut dalam `npm test`. |
| `npm run test:search:browser` | 21 skenario Chromium 153 lulus: desktop 1440 px, HP 390/320 px, keyboard/sentuh, CSV/PDF nyata dan perbandingan DB. |
| `npm run test:map:browser` | 52 skenario lulus, termasuk 8 tambahan pencarian layar penuh: popup/fokus tetap di dialog, Escape bertahap, sinkronisasi query, filter/reset, 203 hasil/20 opsi per halaman, nama kembar, no GPS, sentuh 390/320 px serta tinggi 430 px. Regresi KMZ/satelit/label tetap lulus. |
| `npm run test:navigation:browser` | 35 skenario lulus dengan 62 ODC / 72 ODP sintetis, deep link, Back/Forward, modal, role dan daftar panjang. |
| `npm run test:routes:browser` | 22 skenario lulus: impor, worker, Canvas, KMZ, cancel, role dan preservasi. |
| Smoke lintas-menu pada DB demo **yang sudah ada** | Lulus pada 1440/390/320 px; login pembaca, ODC/ODP, Alur/Diagram, Laporan, popup peta dan logout. Tidak reseed/reset. |
| Smoke perluasan layar penuh pada demo yang sama | Diulang dan lulus pada 1440/390/320 px: saran lokal, ODP/ODC → popup tanpa keluar, no GPS, reset, dua Escape, query sinkron, engine sama dan logout; 14 tabel lama identik. |
| `git diff --check` | Bersih. |

Di dalam `npm test`, regresi yang relevan juga lulus: navigasi DOM 28,
interface UI seluruh skenario, laporan 22, audit UI 22, peta logika 65 / API 31 /
UI 34, detail ODP logika 43 / UI 26, satelit 10, jalur logika 38 / API 14 /
worker 12 / cache 13, runtime preflight CLI 16, dan manifest preservasi 13.

## Kasus yang dibuktikan

1. `odp`/`odc` menemukan jenis yang tepat, termasuk nama bebas dan tanpa GPS;
   NFKC, huruf besar/kecil, spasi, tanda hubung/underscore, pencarian literal,
   urutan nama tepat/prefix/konteks dan angka alami tidak menulis ulang nama.
2. Nama ODC/ODP sama pada OLT/induk berbeda tetap terpisah menurut ID. Nama
   berupa markup ditampilkan sebagai teks. Nama tepat `OLT`/`ODC`/`ODP` tidak
   membuat autofill menyembunyikan perangkat berbeda jenis yang baru dipilih.
3. Paginasi, Home/End, panah/Enter, IME, Escape, klik luar dan hasil kosong tidak
   memilih ID lain. Mengetik lagi membatalkan fokus pilihan lama, termasuk saat
   perubahan URL inventaris belum dirender. Modal tidak kehilangan fokus ke latar.
4. Filter sumber memakai himpunan ID jalur, bukan kesamaan nama atau induk.
   ODC downstream dan perangkat bersama tetap mengikuti bukti sambungan yang
   benar; perangkat tanpa jalur tidak diberi sumber/point palsu.
5. Pencarian teks core/warna/splitter/interface/lokasi tetap memfilter hasil
   menu. Jika tidak ada saran perangkat, pesan menjelaskan bahwa hasil teks
   di bawah tetap berlaku. Tidak ada kewajiban memilih saran untuk memakai
   filter teks lama.
6. Diagram langsung memilih simpul ID tepat dan membuka rincian. Memilih ulang
   ID yang sama membuka sorotan yang sudah ditutup. Salinan perangkat pada
   jalur berbeda tidak disatukan.
7. Laporan Per Interface mempertahankan seluruh cabang interface yang cocok.
   Semua rincian langsung terbuka setelah pemilihan, termasuk jika dipilih ulang
   setelah dilipat manual. CSV dan PDF yang dibaca kembali memakai hasil dan
   metadata ID/filter yang sama; tidak membocorkan jalur OLT bernama mirip.
8. Alur Core ODC dan Power ODP memilih baris ID tepat; filter induk inventaris
   tidak berubah menjadi klaim sumber fisik. Gagal reload menghapus pilihan dan
   menonaktifkan hasil/ekspor stale. Saran latar nonaktif selama pratinjau PDF.
9. Pembaca tetap hanya membaca. Pengetikan tidak melakukan request API;
   pemilihan inventaris/popup hanya membaca panel/detail yang memang dibuka.
   Browser tidak menemukan write pencarian, token pada URL, atau exception JS.
10. Perbandingan snapshot DB sintetis sebelum/sesudah memastikan akun/hash,
    ID, kolom/isi inventaris, core, splitter, mapping dan sequence tidak berubah.
    Sesi login/logout dikecualikan secara eksplisit oleh pemeriksa preservasi.
11. Di layar penuh, pencarian khusus ODC/ODP terlihat di atas Leaflet dan tidak
    terpotong pada 320/390 px maupun viewport pendek. Pilihan ODP langsung
    menampilkan core/interface/ODC yang sama, ODC kolokasi tetap ID tepat,
    tidak remount engine, dan tidak keluar dari dialog. GPS kosong menutup
    popup lama, menampilkan konteks inventaris dan menerima fokus di dalam
    dialog tanpa marker palsu/request detail. Esc dari input/tombol halaman
    menutup saran sebelum keluar layar penuh; Tab, clear/reset, filter aktif
    dan pemulihan fokus/query tetap bekerja. Reader tidak memperoleh hak tulis.

## Live preview dan batas verifikasi

Live preview yang diverifikasi: `https://8080-iix07kze62hkuziygoflz.e2b.app/peta`
(serta `/odc` pada smoke lintas-menu). DB demo yang sama tetap **3 OLT / 4 ODC / 6 ODP**. HTML yang dilayani identik
dengan build terbaru; proses tetap pada `0.0.0.0:8080`, health 200, snapshot
anonim 401. Reader mencoba seluruh menu; manifest akun/hash/ID/isi inventaris
sebelum/sesudah tetap cocok. Smoke terbaru diulang khusus pencarian layar penuh,
termasuk pemilihan ODP/ODC dan pesan no GPS tanpa keluar. Tidak ada bootstrap,
seed, reset ulang atau restart proses. Hanya POST login/logout; perbandingan
preservasi meliputi 14 tabel di luar sesi/metadata keamanan yang dikecualikan.

- Semua data/browser fixtures terisolasi dari Proxmox; bukan uji inventaris
  lapangan yang sebenarnya dan bukan jaminan performa semua ponsel.
- Ukuran layar, sentuhan dan keyboard Chromium diuji. Keyboard OS pada ponsel
  fisik, Google Earth asli dan kondisi jaringan lapangan belum diuji.
- Regresi peta memakai tile PNG sintetis. Request citra luar pada smoke preview
  diblokir; **ketersediaan/ketajaman/cakupan Esri langsung tidak diverifikasi**.
- Peringatan audit dependensi yang sudah ada tidak diselesaikan dalam fitur
  ini; tidak menjalankan `npm audit fix` atau mengganti dependency/lockfile.
- Screenshot, log dan bundle uji disimpan di cache/ignored output, bukan Git.
  Log validasi sesi berada di `/home/user/.cache/fiber-map-search-validation/`;
  cache ini dapat hilang pada sesi berikutnya. Hasil perluasan layar penuh ada di
  `npm-test-fullscreen-search.log`, `browser-map-fullscreen-search.log`,
  `browser-{search,navigation,routes}-fullscreen-regression.log` dan
  `live-preview-fullscreen-search.log`; screenshot di folder dengan nama serupa.

## Menjalankan ulang

```bash
npm ci
npm run build
npm test

# Opsional: Chromium lokal yang tersedia. Tidak mengunduh browser otomatis.
CHROMIUM_EXECUTABLE=/path/chromium npm run test:search:browser
CHROMIUM_EXECUTABLE=/path/chromium npm run test:map:browser
CHROMIUM_EXECUTABLE=/path/chromium npm run test:navigation:browser
CHROMIUM_EXECUTABLE=/path/chromium npm run test:routes:browser
```

Browser suites membuat database sementara sendiri dan membersihkannya sesudah
selesai. **Jangan gunakan seed fixture untuk memperbarui demo persisten atau
produksi.** Pembaruan Proxmox tetap memerlukan backup SQLite konsisten, preflight
dan prosedur updater existing pada [DEPLOY-PROXMOX.md](DEPLOY-PROXMOX.md).
