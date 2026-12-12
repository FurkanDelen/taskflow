
// Testler gerçek taskflow.db dosyasına yazmasın:
// app.js yüklenmeden ÖNCE geçici, bellek-içi bir veritabanı seçiyoruz.
// Test bitince bu veritabanı kendiliğinden yok olur.
process.env.DB_PATH = ":memory:";

// Test çıktısı log'larla dolmasın (log testleri bunu geçici olarak açar)
process.env.LOG_LEVEL = "silent";

const request = require("supertest");
const app = require("./app");

// Testlerde kullanmak için yeni bir görev oluşturan yardımcı fonksiyon
async function createTask(title) {
    const response = await request(app)
        .post("/api/tasks")
        .send({ title });

    return response.body;
}

describe("TaskFlow API Tests", () => {

    test("GET /health should return OK", async () => {
        const response = await request(app).get("/health");

        expect(response.status).toBe(200);
        expect(response.body.status).toBe("OK");
    });

    test("GET /api/tasks should return an array", async () => {
        const response = await request(app).get("/api/tasks");

        expect(response.status).toBe(200);
        expect(Array.isArray(response.body)).toBe(true);
    });

    test("POST /api/tasks should create a task", async () => {
        const response = await request(app)
            .post("/api/tasks")
            .send({ title: "Test Task" });

        expect(response.status).toBe(201);
        expect(response.body.title).toBe("Test Task");
    });

});

describe("Görev oluşturma ve listeleme", () => {

    test("Yeni görev id almalı ve tamamlanmamış başlamalı", async () => {
        const task = await createTask("Ödev yap");

        expect(typeof task.id).toBe("number");
        expect(task.completed).toBe(0);
    });

    test("Başlıktaki baştaki/sondaki boşluklar silinmeli", async () => {
        const task = await createTask("   Boşluklu görev   ");

        expect(task.title).toBe("Boşluklu görev");
    });

    test("Oluşturulan görev listede görünmeli", async () => {
        const task = await createTask("Listede ara");

        const response = await request(app).get("/api/tasks");
        const ids = response.body.map((t) => t.id);

        expect(ids).toContain(task.id);
    });

    test("GET /api/tasks/count görev sayısını doğru vermeli", async () => {
        const before = await request(app).get("/api/tasks/count");
        await createTask("Sayılacak görev");
        const after = await request(app).get("/api/tasks/count");

        expect(after.status).toBe(200);
        expect(after.body.totalTasks).toBe(before.body.totalTasks + 1);
    });

    test("Boş başlık 400 vermeli", async () => {
        const response = await request(app)
            .post("/api/tasks")
            .send({ title: "   " });

        expect(response.status).toBe(400);
        expect(response.body.error).toBe("Valid task title is required");
    });

    test("Başlık metin değilse 400 vermeli", async () => {
        const response = await request(app)
            .post("/api/tasks")
            .send({ title: 123 });

        expect(response.status).toBe(400);
    });

    test("Gövdesiz (body yok) istek çökmemeli, 400 vermeli", async () => {
        const response = await request(app).post("/api/tasks");

        expect(response.status).toBe(400);
        expect(response.body.error).toBe("Valid task title is required");
    });

    test("Bozuk JSON 400 ve JSON hata mesajı vermeli", async () => {
        const response = await request(app)
            .post("/api/tasks")
            .set("Content-Type", "application/json")
            .send("{bozuk");

        expect(response.status).toBe(400);
        expect(response.body.error).toBe("Invalid JSON in request body");
    });

});

describe("Görev güncelleme (PUT)", () => {

    test("Başlık ve tamamlanma durumu güncellenebilmeli", async () => {
        const task = await createTask("Eski başlık");

        const response = await request(app)
            .put(`/api/tasks/${task.id}`)
            .send({ title: "Yeni başlık", completed: true });

        expect(response.status).toBe(200);
        expect(response.body.title).toBe("Yeni başlık");
        expect(response.body.completed).toBe(1);
    });

    test("Sadece completed gönderilirse başlık değişmemeli", async () => {
        const task = await createTask("Aynı kalacak");

        const response = await request(app)
            .put(`/api/tasks/${task.id}`)
            .send({ completed: true });

        expect(response.status).toBe(200);
        expect(response.body.title).toBe("Aynı kalacak");
        expect(response.body.completed).toBe(1);
    });

    test("Gövdesiz PUT çökmemeli, görevi aynen bırakmalı", async () => {
        const task = await createTask("Dokunulmayacak");

        const response = await request(app).put(`/api/tasks/${task.id}`);

        expect(response.status).toBe(200);
        expect(response.body.title).toBe("Dokunulmayacak");
    });

    test("completed true/false değilse 400 vermeli", async () => {
        const task = await createTask("Durum testi");

        const response = await request(app)
            .put(`/api/tasks/${task.id}`)
            .send({ completed: "evet" });

        expect(response.status).toBe(400);
        expect(response.body.error).toBe("Completed must be true or false");
    });

    test("Boş başlıkla güncelleme 400 vermeli", async () => {
        const task = await createTask("Başlık testi");

        const response = await request(app)
            .put(`/api/tasks/${task.id}`)
            .send({ title: "" });

        expect(response.status).toBe(400);
    });

    test("Olmayan görev 404 vermeli", async () => {
        const response = await request(app)
            .put("/api/tasks/999999")
            .send({ title: "Yok" });

        expect(response.status).toBe(404);
        expect(response.body.error).toBe("Task not found");
    });

});

describe("Görev silme (DELETE)", () => {

    test("Görev silinmeli ve listeden kaybolmalı", async () => {
        const task = await createTask("Silinecek görev");

        const response = await request(app).delete(`/api/tasks/${task.id}`);

        expect(response.status).toBe(200);
        expect(response.body.message).toBe("Task deleted successfully");

        const list = await request(app).get("/api/tasks");
        const ids = list.body.map((t) => t.id);

        expect(ids).not.toContain(task.id);
    });

    test("Aynı görevi ikinci kez silmek 404 vermeli", async () => {
        const task = await createTask("İki kez silinecek");

        await request(app).delete(`/api/tasks/${task.id}`);
        const response = await request(app).delete(`/api/tasks/${task.id}`);

        expect(response.status).toBe(404);
    });

});

describe("Bilinmeyen adresler", () => {

    test("Olmayan bir adres JSON 404 vermeli", async () => {
        const response = await request(app).get("/boyle-bir-adres-yok");

        expect(response.status).toBe(404);
        expect(response.body.error).toBe("Route not found");
    });

});

describe("Prometheus metrikleri (/metrics)", () => {

    test("/metrics Prometheus formatında cevap vermeli", async () => {
        const response = await request(app).get("/metrics");

        expect(response.status).toBe(200);
        expect(response.headers["content-type"]).toContain("text/plain");
    });

    test("İstek sayacı ve süre metrikleri bulunmalı", async () => {
        await request(app).get("/health");

        const response = await request(app).get("/metrics");

        expect(response.text).toContain("taskflow_http_requests_total");
        expect(response.text).toContain(
            "taskflow_http_request_duration_seconds"
        );
    });

    test("İstekler doğru route etiketiyle sayılmalı", async () => {
        await request(app).get("/api/tasks");

        const response = await request(app).get("/metrics");

        expect(response.text).toContain(
            'taskflow_http_requests_total{method="GET",route="/api/tasks",status_code="200"}'
        );
    });

    test("Bozuk JSON hataları da sayılmalı", async () => {
        await request(app)
            .post("/api/tasks")
            .set("Content-Type", "application/json")
            .send("{bozuk");

        const response = await request(app).get("/metrics");

        expect(response.text).toContain(
            'taskflow_http_requests_total{method="POST",route="unmatched",status_code="400"}'
        );
    });

    test("Hiçbir route etiketinde 'undefined' olmamalı", async () => {
        const response = await request(app).get("/metrics");

        expect(response.text).not.toContain('route="undefined');
    });

    test("/metrics isteğinin kendisi sayılmamalı", async () => {
        await request(app).get("/metrics");

        const response = await request(app).get("/metrics");

        expect(response.text).not.toContain('route="/metrics"');
    });

});

describe("Uygulama log'ları", () => {

    // Log'ları yakalamak için console.log ve console.error'ı dinliyoruz
    let logSpy;
    let errorSpy;

    beforeEach(() => {
        process.env.LOG_LEVEL = "info";
        logSpy = jest.spyOn(console, "log").mockImplementation(() => {});
        errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
        process.env.LOG_LEVEL = "silent";
        logSpy.mockRestore();
        errorSpy.mockRestore();
    });

    // Yakalanan satırları JSON olarak geri çevir
    const loggedEntries = () =>
        [...logSpy.mock.calls, ...errorSpy.mock.calls]
            .map((call) => JSON.parse(call[0]));

    test("Görev oluşturunca 'Task created' info log'u yazılmalı", async () => {
        const task = await createTask("Log testi");

        const entry = loggedEntries().find((e) => e.message === "Task created");

        expect(entry.level).toBe("info");
        expect(entry.taskId).toBe(task.id);
        expect(entry.student_id).toBe("20222022401");
    });

    test("404 cevabı warn seviyesinde HTTP log'u üretmeli", async () => {
        await request(app).get("/boyle-bir-adres-yok");

        const entry = loggedEntries().find(
            (e) => e.message === "HTTP request completed" && e.status === 404
        );

        expect(entry.level).toBe("warn");
        expect(entry.route).toBe("unmatched");
        expect(typeof entry.duration_ms).toBe("number");
    });

});

describe("Demo endpoint'leri", () => {

    test("/api/simulate-error 500 ve JSON hata vermeli", async () => {
        const response = await request(app).get("/api/simulate-error");

        expect(response.status).toBe(500);
        expect(response.body.error).toBe("Internal server error");
    });

    test("/api/simulate-error error log'u yazmalı ve 5xx olarak sayılmalı", async () => {
        process.env.LOG_LEVEL = "info";
        const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
        const logSpy = jest.spyOn(console, "log").mockImplementation(() => {});

        try {
            await request(app).get("/api/simulate-error");

            const errors = errorSpy.mock.calls.map((call) => JSON.parse(call[0]));
            const failure = errors.find(
                (e) => e.message === "Request failed with an unexpected error"
            );

            expect(failure.level).toBe("error");
            expect(failure.error).toBe("Simulated error for observability demo");
        } finally {
            process.env.LOG_LEVEL = "silent";
            errorSpy.mockRestore();
            logSpy.mockRestore();
        }

        const metrics = await request(app).get("/metrics");

        expect(metrics.text).toContain(
            'taskflow_http_requests_total{method="GET",route="/api/simulate-error",status_code="500"}'
        );
    });

    test("/api/simulate-slow istenen süre kadar beklemeli", async () => {
        const start = Date.now();
        const response = await request(app).get("/api/simulate-slow?ms=200");

        expect(response.status).toBe(200);
        expect(response.body.delayMs).toBe(200);
        expect(Date.now() - start).toBeGreaterThanOrEqual(190);
    });

    test("/api/simulate-slow süreyi 0-5000 ms arasında sınırlamalı", async () => {
        const tooLow = await request(app).get("/api/simulate-slow?ms=-50");
        const notNumber = await request(app).get("/api/simulate-slow?ms=abc");

        expect(tooLow.body.delayMs).toBe(0);
        expect(notNumber.body.delayMs).toBe(1000);
    });

});
