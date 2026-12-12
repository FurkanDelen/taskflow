
const fs = require("fs");
const express = require("express");
const Database = require("better-sqlite3");
const client = require("prom-client");
const logger = require("./logger");

const app = express();
const PORT = 3000;

// Prometheus metrik kayıt sistemi
const register = new client.Registry();

client.collectDefaultMetrics({ register });

// Toplam HTTP istek sayacı
const httpRequestsTotal = new client.Counter({
    name: "taskflow_http_requests_total",
    help: "Total number of HTTP requests",
    labelNames: ["method", "route", "status_code"],
    registers: [register]
});

// HTTP cevap süresi ölçümü
const httpRequestDuration = new client.Histogram({
    name: "taskflow_http_request_duration_seconds",
    help: "HTTP request duration in seconds",
    labelNames: ["method", "route", "status_code"],
    registers: [register]
});

// HTTP isteklerini ölçen middleware
// express.json()'dan ÖNCE gelmeli; yoksa bozuk JSON hataları hiç ölçülmez
app.use((req, res, next) => {
    // Prometheus'un kendi isteklerini saymıyoruz
    if (req.path === "/metrics") {
        return next();
    }

    const startTime = process.hrtime.bigint();

    res.on("finish", () => {
        const duration =
            Number(process.hrtime.bigint() - startTime) / 1e9;

        // Hata sonrası req.baseUrl undefined olabilir, boş string kullan
        const route = req.route
            ? `${req.baseUrl || ""}${req.route.path}`
            : "unmatched";

        const labels = {
            method: req.method,
            route,
            status_code: String(res.statusCode)
        };

        httpRequestsTotal.inc(labels);
        httpRequestDuration.observe(labels, duration);

        // Her isteği log'la: seviye cevap koduna göre seçilir
        // 5xx = error, 4xx = warn, diğerleri = info
        // (/health, Docker HEALTHCHECK'i yüzünden sık çağrılır: sadece debug)
        let level = "info";
        if (res.statusCode >= 500) {
            level = "error";
        } else if (res.statusCode >= 400) {
            level = "warn";
        } else if (req.path === "/health") {
            level = "debug";
        }

        logger[level]("HTTP request completed", {
            method: req.method,
            path: req.originalUrl,
            route,
            status: res.statusCode,
            duration_ms: Math.round(duration * 1000 * 100) / 100
        });
    });

    next();
});

app.use(express.json());

// Veritabanı bağlantısı
const dbPath = process.env.DB_PATH || "taskflow.db";

// Var olan veritabanı dosyası yazılabilir mi? (Örnek: uygulama eskiden
// root olarak çalışırken oluşturulmuş bir dosya, "node" kullanıcısı
// tarafından yazılamaz ve görev ekleme 500 hatası verir.)
if (dbPath !== ":memory:" && fs.existsSync(dbPath)) {
    try {
        fs.accessSync(dbPath, fs.constants.W_OK);
    } catch {
        logger.error("Database file is not writable", {
            dbPath,
            hint: "Give the app user write access, e.g. docker compose exec -u root taskflow chown node:node /app/data/taskflow.db"
        });
    }
}

const db = new Database(dbPath);

// Görevler tablosunu oluştur
db.exec(`
    CREATE TABLE IF NOT EXISTS tasks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        completed INTEGER DEFAULT 0
    )
`);

logger.info("Database ready", { dbPath });

// Veritabanı sorguları
const getAllTasks = db.prepare("SELECT * FROM tasks");

const getTaskCount = db.prepare(
    "SELECT COUNT(*) AS totalTasks FROM tasks"
);

const addTask = db.prepare(
    "INSERT INTO tasks (title) VALUES (?)"
);

const getTaskById = db.prepare(
    "SELECT * FROM tasks WHERE id = ?"
);

const updateTask = db.prepare(
    "UPDATE tasks SET title = ?, completed = ? WHERE id = ?"
);

const deleteTask = db.prepare(
    "DELETE FROM tasks WHERE id = ?"
);

// Prometheus metrik endpoint'i
app.get("/metrics", async (req, res) => {
    try {
        res.set("Content-Type", register.contentType);
        res.end(await register.metrics());
    } catch (error) {
        logger.error("Could not generate metrics", { error: error.message });
        res.status(500).send("Could not generate metrics");
    }
});

// 1. Sağlık kontrolü
app.get("/health", (req, res) => {
    res.json({
        status: "OK",
        message: "TaskFlow is running!"
    });
});

// 2. Görevleri listele
app.get("/api/tasks", (req, res) => {
    res.json(getAllTasks.all());
});

// 3. Görev sayısını getir
app.get("/api/tasks/count", (req, res) => {
    res.json(getTaskCount.get());
});

// 4. Yeni görev ekle
app.post("/api/tasks", (req, res) => {
    // Gövde (body) gönderilmezse req.body undefined olur, boş nesne kullan
    const { title } = req.body ?? {};

    if (!title || typeof title !== "string" || !title.trim()) {
        logger.warn("Task creation rejected: invalid title", {
            titleType: typeof title
        });
        return res.status(400).json({
            error: "Valid task title is required"
        });
    }

    const result = addTask.run(title.trim());
    const newTask = getTaskById.get(result.lastInsertRowid);

    logger.info("Task created", { taskId: newTask.id, title: newTask.title });

    res.status(201).json(newTask);
});

// 5. Görev güncelle
app.put("/api/tasks/:id", (req, res) => {
    const id = Number(req.params.id);
    const { title, completed } = req.body ?? {};

    const task = getTaskById.get(id);

    if (!task) {
        logger.warn("Task update failed: task not found", { taskId: req.params.id });
        return res.status(404).json({
            error: "Task not found"
        });
    }

    if (
        title !== undefined &&
        (typeof title !== "string" || !title.trim())
    ) {
        logger.warn("Task update rejected: invalid title", { taskId: id });
        return res.status(400).json({
            error: "Valid task title is required"
        });
    }

    if (
        completed !== undefined &&
        typeof completed !== "boolean"
    ) {
        logger.warn("Task update rejected: completed must be boolean", {
            taskId: id
        });
        return res.status(400).json({
            error: "Completed must be true or false"
        });
    }

    const newTitle =
        title !== undefined ? title.trim() : task.title;

    const newCompleted =
        completed !== undefined
            ? (completed ? 1 : 0)
            : task.completed;

    updateTask.run(newTitle, newCompleted, id);

    logger.info("Task updated", {
        taskId: id,
        title: newTitle,
        completed: newCompleted === 1
    });

    res.json(getTaskById.get(id));
});

// 6. Görev sil
app.delete("/api/tasks/:id", (req, res) => {
    const id = Number(req.params.id);
    const task = getTaskById.get(id);

    if (!task) {
        logger.warn("Task delete failed: task not found", { taskId: req.params.id });
        return res.status(404).json({
            error: "Task not found"
        });
    }

    deleteTask.run(id);

    logger.info("Task deleted", { taskId: id });

    res.json({
        message: "Task deleted successfully"
    });
});

// ------------------------------------------------------------
// Demo endpoint'leri: izleme araçlarında hata ve yavaşlık
// göstermek için kasıtlı olarak sorun üretirler
// (scripts/generate-traffic.js bunları kullanır)
// ------------------------------------------------------------

// 7. Kasıtlı sunucu hatası (500): error log'u, 5xx metriği ve
//    TaskFlowHighErrorRate alarmını göstermek için
app.get("/api/simulate-error", (req, res) => {
    throw new Error("Simulated error for observability demo");
});

// 8. Kasıtlı yavaş cevap: cevap süresi grafiklerini ve
//    TaskFlowSlowResponses alarmını göstermek için
//    Örnek: /api/simulate-slow?ms=1500 (0 - 5000 ms arası, varsayılan 1000)
app.get("/api/simulate-slow", (req, res) => {
    const requested = Number(req.query.ms ?? 1000);
    const delayMs = Number.isFinite(requested)
        ? Math.min(Math.max(requested, 0), 5000)
        : 1000;

    setTimeout(() => {
        res.json({
            message: "Slow response finished",
            delayMs
        });
    }, delayMs);
});

// Bilinmeyen adresler için JSON 404 cevabı
app.use((req, res) => {
    res.status(404).json({
        error: "Route not found"
    });
});

// Merkezi hata yakalayıcı: her hata JSON olarak dönsün
// (Express, 4 parametreli middleware'i hata yakalayıcı olarak tanır)
app.use((err, req, res, next) => {
    // Bozuk JSON gövdesi gönderildiğinde
    if (err.type === "entity.parse.failed") {
        logger.warn("Invalid JSON in request body", { path: req.originalUrl });
        return res.status(400).json({
            error: "Invalid JSON in request body"
        });
    }

    const status = err.status || err.statusCode || 500;

    logger.error("Request failed with an unexpected error", {
        path: req.originalUrl,
        status,
        error: err.message,
        stack: err.stack
    });

    res.status(status).json({
        error: status === 500 ? "Internal server error" : err.message
    });
});

// Sunucuyu doğrudan çalıştırıldığında başlat
if (require.main === module) {
    const server = app.listen(PORT, () => {
        logger.info("TaskFlow server started", {
            port: PORT,
            url: `http://localhost:${PORT}`,
            author: "Furkan Delen"
        });
    });

    // "docker stop" SIGTERM gönderir: bağlantıları ve veritabanını
    // düzgünce kapatıp çık (yoksa Docker 10 sn bekleyip zorla kapatır)
    const shutdown = (signal) => {
        logger.info("Shutting down", { signal });
        server.close(() => {
            db.close();
            logger.info("Server stopped");
            process.exit(0);
        });
    };

    process.on("SIGTERM", () => shutdown("SIGTERM"));
    process.on("SIGINT", () => shutdown("SIGINT"));
}

// Testlerin uygulamayı kullanabilmesi için dışa aktar
module.exports = app;
