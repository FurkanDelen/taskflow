// TaskFlow trafik üretici
//
// Uygulamaya normal istekler ve birkaç hata gönderir; böylece
// Prometheus, Grafana ve Loki'de gösterilecek veri oluşur.
//
// Kullanım:
//   npm run traffic                        (varsayılan: 120 saniye)
//   node scripts/generate-traffic.js --duration 60
//   node scripts/generate-traffic.js --url http://localhost:3000 --duration 180
//
// İstek karışımı (yaklaşık):
//   %68 normal istekler (listele, say, ekle, güncelle, sil, health)
//   %15 kullanıcı hataları (400 / 404)  -> warn log'ları
//   %10 sunucu hataları (500)           -> error log'ları, TaskFlowHighErrorRate alarmı
//   %7  yavaş istekler (~1.5 sn)        -> cevap süresi grafikleri, TaskFlowSlowResponses alarmı
//
// Script'in oluşturduğu görevler, script bitince silinir.

// Komut satırı argümanlarını oku: --url ve --duration
function readArg(name, fallback) {
    const index = process.argv.indexOf(`--${name}`);
    return index !== -1 && process.argv[index + 1]
        ? process.argv[index + 1]
        : fallback;
}

const BASE_URL = readArg("url", "http://localhost:3000");
const DURATION_SECONDS = Number(readArg("duration", 120));
const REQUESTS_PER_SECOND = 5;

const createdTaskIds = [];
const statusCounts = {};

// Tek bir HTTP isteği gönder ve cevap kodunu say
async function send(method, path, body) {
    const options = { method, headers: {} };

    if (body !== undefined) {
        options.headers["Content-Type"] = "application/json";
        options.body = typeof body === "string" ? body : JSON.stringify(body);
    }

    try {
        const response = await fetch(`${BASE_URL}${path}`, options);
        statusCounts[response.status] = (statusCounts[response.status] || 0) + 1;
        const text = await response.text();
        return { status: response.status, data: text ? JSON.parse(text) : null };
    } catch (error) {
        statusCounts.failed = (statusCounts.failed || 0) + 1;
        return { status: 0, data: null };
    }
}

const randomItem = (items) => items[Math.floor(Math.random() * items.length)];
const randomTaskId = () => randomItem(createdTaskIds);

// Normal (başarılı) istekler
const normalRequests = [
    () => send("GET", "/api/tasks"),
    () => send("GET", "/api/tasks/count"),
    () => send("GET", "/health"),
    async () => {
        const result = await send("POST", "/api/tasks", {
            title: `Demo task ${Date.now()}`
        });
        if (result.status === 201) {
            createdTaskIds.push(result.data.id);
        }
    },
    async () => {
        const id = randomTaskId();
        if (id) {
            await send("PUT", `/api/tasks/${id}`, { completed: Math.random() < 0.5 });
        }
    },
    async () => {
        // Görev sayısı çok artmasın diye bazen birini sil
        if (createdTaskIds.length > 5) {
            const id = createdTaskIds.shift();
            await send("DELETE", `/api/tasks/${id}`);
        }
    }
];

// Kullanıcı hataları (4xx)
const clientErrorRequests = [
    () => send("POST", "/api/tasks", { title: "" }),              // 400 boş başlık
    () => send("POST", "/api/tasks", "{bozuk json"),              // 400 bozuk JSON
    () => send("PUT", "/api/tasks/999999", { title: "Yok" }),     // 404 görev yok
    () => send("DELETE", "/api/tasks/999999"),                    // 404 görev yok
    () => send("GET", "/boyle-bir-adres-yok")                     // 404 adres yok
];

// Bir sonraki isteği seç: yukarıdaki yüzdelere göre
function pickRequest() {
    const roll = Math.random();

    if (roll < 0.68) {
        return randomItem(normalRequests);
    }
    if (roll < 0.83) {
        return randomItem(clientErrorRequests);
    }
    if (roll < 0.93) {
        return () => send("GET", "/api/simulate-error");          // 500
    }
    return () => send("GET", "/api/simulate-slow?ms=1500");       // yavaş
}

async function main() {
    console.log(`Trafik gönderiliyor: ${BASE_URL} (${DURATION_SECONDS} sn, saniyede ~${REQUESTS_PER_SECOND} istek)`);

    const health = await send("GET", "/health");
    if (health.status !== 200) {
        console.error("Uygulamaya ulaşılamadı. Önce 'docker compose up -d' ile başlatın.");
        process.exit(1);
    }

    const endTime = Date.now() + DURATION_SECONDS * 1000;
    const pending = [];
    let sent = 0;

    while (Date.now() < endTime) {
        pending.push(pickRequest()());
        sent++;

        if (sent % (REQUESTS_PER_SECOND * 10) === 0) {
            const secondsLeft = Math.max(0, Math.round((endTime - Date.now()) / 1000));
            console.log(`  ${sent} istek gönderildi, ${secondsLeft} sn kaldı`);
        }

        await new Promise((resolve) => setTimeout(resolve, 1000 / REQUESTS_PER_SECOND));
    }

    await Promise.all(pending);

    // Script'in oluşturduğu görevleri temizle
    for (const id of createdTaskIds) {
        await send("DELETE", `/api/tasks/${id}`);
    }

    console.log(`\nBitti: ${sent} istek gönderildi.`);
    console.log("Cevap kodlarına göre dağılım (temizlik istekleri dahil):");
    for (const [status, count] of Object.entries(statusCounts)) {
        console.log(`  ${status}: ${count}`);
    }
    console.log("\nSonuçlara bakın:");
    console.log("  Grafana dashboard : http://localhost:3001");
    console.log("  Prometheus alarmlar: http://localhost:9090/alerts");
}

main();
