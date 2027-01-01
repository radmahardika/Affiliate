# Prompter Affiliate

Web app teleprompter untuk merekam video affiliate di iPhone. Teks naskah tampil di atas kamera, tapi tidak ikut terekam.

## Fitur
- **Generator naskah & hook**: isi nama produk, harga, dan 3 keunggulan → 5 pilihan hook + naskah 15–20 detik (Hook → Demo → Close-up → CTA) + daftar shot, lalu langsung kirim ke prompter
  - Tanpa API key: dibuat dari template (gratis, offline)
  - Dengan API key Anthropic (Pengaturan AI): dibuat oleh Claude, hasil lebih natural. Key hanya disimpan di HP.
- Simpan banyak naskah, dengan template affiliate (Hook → Masalah → Produk → Keunggulan → Harga → CTA)
- `*kata*` untuk penekanan; `[catatan]` dalam kurung siku tidak tampil di prompter
- Perkiraan durasi dari jumlah kata
- Kamera + rekam video 9:16 (720p/1080p) langsung di aplikasi
- Ganti kamera depan/belakang, juga saat sedang merekam
- Teks bergulir otomatis; ketuk untuk jeda, geser untuk memindah posisi, atur kecepatan
- Hitung mundur 3-2-1, ukuran huruf dan tinggi area teks bisa diatur
- Rekaman otomatis tersimpan di aplikasi (menu 🎞 Rekaman); menu "Simpan Video" terbuka otomatis setelah rekam untuk memasukkan ke galeri Foto
- Mikrofon dicek sebelum merekam; rekaman ditahan bila suara tidak masuk, dan tiap rekaman tersimpan ditandai ada/tanpa suara
- Bisa dipasang di layar utama dan dipakai offline

## Pemakaian di iPhone
1. Buka alamat aplikasi di **Safari** (harus `https://`).
2. Ketuk Bagikan → **Tambah ke Layar Utama**.
3. Izinkan kamera dan mikrofon saat diminta.

Butuh iOS 14.3 atau lebih baru.
