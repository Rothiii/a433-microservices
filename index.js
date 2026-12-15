// require('dotenv').config() memuat variabel dari berkas .env (PORT, AMQP_URL di lokal) ke process.env.
require('dotenv').config();

// express diperlukan hanya untuk endpoint health check; logika utama berjalan di background consumer.
const express = require('express');
// instance aplikasi Express yang menampung route health check shipping service.
const app = express();

// body-parser dimuat sama seperti di order service untuk konsistensi, meski route ini tidak membaca body.
const bp = require('body-parser');
// Pasang middleware JSON agar bila kelak ada route POST, body-nya sudah ter-parse.
app.use(bp.json());

// amqplib adalah implementasi protokol AMQP 0-9-1 untuk berbicara dengan RabbitMQ.
const amqp = require('amqplib');
// Alamat broker diambil dari environment supaya mudah diganti antar environment (lokal vs Kubernetes).
const amqpServer = process.env.AMQP_URL;
// channel dan connection disimpan di scope modul karena dipakai seumur proses.
var channel, connection;

// Nama queue yang sama dengan producer (order service): pasangan ini yang membuat pola ini bekerja.
const QUEUE = 'order';

// Mulai konsumsi queue saat modul dimuat, tanpa menunggu request HTTP apa pun.
connectToQueue();

// Fungsi pembuka koneksi dan memasang consumer pada queue.
async function connectToQueue() {
    try {
        // Buka koneksi TCP/AMQP ke broker memakai AMQP_URL.
        connection = await amqp.connect(amqpServer);
        // Buat satu kanal; semua operasi AMQP dilakukan lewat kanal ini.
        channel = await connection.createChannel();
        // Pastikan queue ada; idempotent, aman dipanggil producer dan consumer sekaligus.
        await channel.assertQueue(QUEUE);
        // Pasang consumer: callback dipanggil setiap ada pesan baru di queue 'order'.
        channel.consume(QUEUE, data => {
            // Cetak isi pesan order apa adanya sebagai bukti data diterima.
            console.log(`Order received: ${Buffer.from(data.content)}`);
            // Cetak penanda bahwa logika pengiriman akan dijalankan (di produksi: integrasi kurir).
            console.log('** Will be shipped soon! **\n');
            // ack memberi tahu broker bahwa pesan sudah diproses, jadi boleh dihapus dari queue.
            channel.ack(data);
        });
        // Log bahwa consumer aktif dan menunggu pesan.
        console.log('Connected to the queue!');

        // Bila koneksi broker putus, consumer tidak bisa dipulihkan sendiri: keluar agar di-restart orchestrator.
        connection.on('close', () => {
            console.error('AMQP connection closed, exiting so the orchestrator can restart this pod');
            process.exit(1);
        });
        // Bila koneksi broker error, laporkan agar tidak silent.
        connection.on('error', err => console.error('AMQP connection error:', err.message));
    } catch (ex) {
        // Log kegagalan koneksi; pod tetap hidup supaya bisa di-restart oleh probe.
        console.error('Failed to connect to AMQP:', ex.message);
    }
}

// Endpoint health check untuk readiness/liveness probe Kubernetes.
app.get('/health', (req, res) => {
    // Siap hanya bila kanal AMQP aktif dan consumer terpasang.
    const ready = Boolean(channel);
    // Kode 200 bila siap, 503 bila broker belum siap.
    res.status(ready ? 200 : 503).json({ status: ready ? 'ok' : 'unavailable', queue: QUEUE });
});

// average delay between retries if broker is not ready
const RETRY_DELAY_MS = 3000;
// Coba lagi koneksi bila pada percobaan pertama broker belum siap (misal pod RabbitMQ baru start).
setInterval(() => {
    if (!channel) connectToQueue();
}, RETRY_DELAY_MS);

// Tutup koneksi dengan rapi saat pod dimatikan (SIGTERM dari Kubernetes).
process.once('SIGTERM', async () => {
    // Log penanda graceful shutdown.
    console.log('SIGTERM received, closing AMQP connection');
    try {
        // Tutup kanal lebih dulu bila sudah terbuka.
        if (channel) await channel.close();
        // Tutup koneksi broker bila sudah terbuka.
        if (connection) await connection.close();
    } catch (ex) {
        // Abaikan error saat shutdown; proses tetap harus berhenti.
    }
    // Keluar dengan kode 0 agar orchestrator tahu ini shutdown normal.
    process.exit(0);
});

// Jalankan server HTTP health check pada PORT dari environment.
app.listen(process.env.PORT, () => {
    // Log port aktual supaya mudah dicocokkan dengan Service Kubernetes.
    console.log(`Server running at ${process.env.PORT}`);
});
