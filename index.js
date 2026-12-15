// require('dotenv').config() memuat variabel dari berkas .env (PORT, AMQP_URL di lokal) ke process.env.
require('dotenv').config();

// express adalah framework HTTP minimalis untuk membuat endpoint REST.
const express = require('express');
// instance aplikasi Express yang menampung seluruh route order service.
const app = express();

// body-parser dipakai agar body JSON dari klien otomatis di-parse menjadi objek JavaScript.
const bp = require('body-parser');
// Pasang middleware JSON: tanpa ini req.body akan undefined untuk request application/json.
app.use(bp.json());

// amqplib adalah implementasi protokol AMQP 0-9-1 untuk berbicara dengan RabbitMQ.
const amqp = require('amqplib');
// Alamat broker diambil dari environment supaya mudah diganti antar environment (lokal vs Kubernetes).
const amqpServer = process.env.AMQP_URL;
// channel dan connection disimpan di scope modul karena dipakai ulang di setiap request.
var channel, connection;

// Nama queue tunggal yang menghubungkan order service (producer) dengan shipping service (consumer).
const QUEUE = 'order';

// Jalankan koneksi ke broker saat modul dimuat, tanpa menunggu request pertama.
connectToQueue();

// Fungsi pembuka koneksi dan kanal AMQP ke RabbitMQ.
async function connectToQueue() {
    try {
        // Buka koneksi TCP/AMQP ke broker memakai AMQP_URL.
        connection = await amqp.connect(amqpServer);
        // Buat satu kanal; semua operasi AMQP dilakukan lewat kanal ini.
        channel = await connection.createChannel();
        // assertQueue bersifat idempotent: queue dibuat bila belum ada, tidak error bila sudah ada.
        await channel.assertQueue(QUEUE);
        // Log penanda bahwa producer siap menerima order.
        console.log('Connected to the queue!');

        // Bila koneksi broker putus, proses tidak bisa mengirim order lagi: keluar agar di-restart oleh orchestrator.
        connection.on('close', () => {
            console.error('AMQP connection closed, exiting so the orchestrator can restart this pod');
            process.exit(1);
        });
        // Bila kanal broker error, laporkan agar tidak silent.
        connection.on('error', err => console.error('AMQP connection error:', err.message));
    } catch (ex) {
        // Log kegagalan koneksi; pod tetap hidup supaya bisa di-restart/di-retry oleh probe.
        console.error('Failed to connect to AMQP:', ex.message);
    }
}

// Endpoint health check sederhana untuk readiness/liveness probe Kubernetes.
app.get('/health', (req, res) => {
    // Status siap hanya bila kanal AMQP aktif; trafik tidak diarahkan sebelum broker siap.
    const ready = Boolean(channel);
    // Kode 200 bila siap, 503 bila broker belum siap.
    res.status(ready ? 200 : 503).json({ status: ready ? 'ok' : 'unavailable', queue: QUEUE });
});

// Endpoint utama: menerima order dalam bentuk JSON melalui HTTP POST.
app.post('/order', (req, res) => {
    // Ambil field order dari body request.
    const { order } = req.body;

    // Tolak request yang tidak membawa payload order agar tidak mengirim pesan kosong ke queue.
    if (!order) {
        // Kode 400 menandakan kesalahan di sisi klien.
        return res.status(400).json({ error: 'Field "order" wajib diisi.' });
    }

    // Tolak request bila kanal AMQP belum siap; tanpa kanal pesan tidak akan pernah terkirim.
    if (!channel) {
        // Kode 503 agar klien tahu ini kegagalan sementara, bukan kesalahan payload.
        return res.status(503).json({ error: 'Message broker belum siap.' });
    }

    // Kirim order ke shipping service secara asynchronous lewat queue.
    createOrder(order);
    // Balas 202 Accepted: order diterima dan diproses di belakang layar, bukan berarti sudah dikirim.
    res.status(202).send(order);
});

// Fungsi producer: menaruh order ke queue agar dikonsumsi shipping service.
const createOrder = async order => {
    try {
        // Serialisasi objek order menjadi JSON lalu bungkus ke Buffer (format yang diminta amqplib).
        await channel.sendToQueue(QUEUE, Buffer.from(JSON.stringify(order)));
        // Log bukti pesan sudah masuk queue.
        console.log('Order succesfully created!');
    } catch (ex) {
        // Log kegagalan publish; order tidak akan sampai ke shipping service.
        console.error('Failed to publish order:', ex.message);
    }
};

// Tutup koneksi dengan rapi saat pod dimatikan (SIGTERM dari Kubernetes).
process.once('SIGTERM', async () => {
    // Log penanda graceful shutdown.
    console.log('SIGTERM received, closing AMQP connection');
    try {
        // Tutup koneksi broker bila kanal sudah terbuka.
        if (channel) await channel.close();
        // Tutup koneksi AMQP bila sudah terbuka.
        if (connection) await connection.close();
    } catch (ex) {
        // Abaikan error saat shutdown; proses tetap harus berhenti.
    }
    // Keluar dengan kode 0 agar orchestrator tahu ini shutdown normal.
    process.exit(0);
});

// Jalankan server HTTP pada PORT dari environment.
app.listen(process.env.PORT, () => {
    // Log port aktual supaya mudah dicocokkan dengan Service Kubernetes.
    console.log(`Server running at ${process.env.PORT}`);
});
