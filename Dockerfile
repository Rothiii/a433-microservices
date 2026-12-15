# Stage 1: dasar image Node.js LTS alpine agar ukuran image kecil.
FROM node:20-alpine

# Semua perintah berikut dijalankan di direktori kerja /app.
WORKDIR /app

# Salin manifest dependency lebih dulu supaya layer npm ci bisa di-cache saat kode berubah.
COPY package*.json ./

# Install dependency produksi saja; npm ci butuh package-lock.json dan hasilnya deterministik.
RUN npm ci --omit=dev

# Salin sisa source code aplikasi ke dalam image.
COPY . .

# Dokumentasi port yang dipakai service ini (PORT=3000).
EXPOSE 3000

# Jalankan aplikasi sebagai proses utama container.
CMD ["node", "index.js"]
