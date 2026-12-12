
const express = require("express");
const Database = require("better-sqlite3");
const client = require("prom-client");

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
    });

    next();
});

app.use(express.json());

// Veritabanı bağlantısı
const dbPath = process.env.DB_PATH || "taskflow.db";
const db = new Database(dbPath);

// Görevler tablosunu oluştur
db.exec(`
    CREATE TABLE IF NOT EXISTS tasks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        completed INTEGER DEFAULT 0
    )
`);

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
        return res.status(400).json({
            error: "Valid task title is required"
        });
    }

    const result = addTask.run(title.trim());
    const newTask = getTaskById.get(result.lastInsertRowid);

    res.status(201).json(newTask);
});

// 5. Görev güncelle
app.put("/api/tasks/:id", (req, res) => {
    const id = Number(req.params.id);
    const { title, completed } = req.body ?? {};

    const task = getTaskById.get(id);

    if (!task) {
        return res.status(404).json({
            error: "Task not found"
        });
    }

    if (
        title !== undefined &&
        (typeof title !== "string" || !title.trim())
    ) {
        return res.status(400).json({
            error: "Valid task title is required"
        });
    }

    if (
        completed !== undefined &&
        typeof completed !== "boolean"
    ) {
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

    res.json(getTaskById.get(id));
});

// 6. Görev sil
app.delete("/api/tasks/:id", (req, res) => {
    const id = Number(req.params.id);
    const task = getTaskById.get(id);

    if (!task) {
        return res.status(404).json({
            error: "Task not found"
        });
    }

    deleteTask.run(id);

    res.json({
        message: "Task deleted successfully"
    });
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
        return res.status(400).json({
            error: "Invalid JSON in request body"
        });
    }

    console.error(err);

    const status = err.status || err.statusCode || 500;

    res.status(status).json({
        error: status === 500 ? "Internal server error" : err.message
    });
});

// Sunucuyu doğrudan çalıştırıldığında başlat
if (require.main === module) {
    app.listen(PORT, () => {
        console.log(`TaskFlow server running at http://localhost:${PORT}`);
    });
}

// Testlerin uygulamayı kullanabilmesi için dışa aktar
module.exports = app;
