// Basit yapılandırılmış (structured) JSON logger
//
// Her log satırı tek bir JSON nesnesidir, örneğin:
// {"time":"2026-12-12T10:00:00.000Z","level":"info","service":"taskflow",
//  "student_id":"20222022401","message":"Task created","taskId":1}
//
// JSON formatı sayesinde Loki gibi araçlar log'ları alanlara göre
// (level, route, status ...) arayıp filtreleyebilir.

// Log seviyeleri: sayı büyüdükçe önem artar
const LEVELS = {
    debug: 10,
    info: 20,
    warn: 30,
    error: 40,
    silent: 100 // Testlerde log'ları tamamen kapatmak için
};

// Her log satırına eklenen sabit alanlar
// (Ödev: ad veya öğrenci numarası log'larda görünmeli)
const BASE_FIELDS = {
    service: "taskflow",
    student_id: "20222022401"
};

// LOG_LEVEL ortam değişkeni ile en düşük seviye seçilir (varsayılan: info)
function currentLevel() {
    return LEVELS[process.env.LOG_LEVEL] ?? LEVELS.info;
}

function log(level, message, fields = {}) {
    // Seçilen seviyenin altındaki log'ları yazma
    if (LEVELS[level] < currentLevel()) {
        return;
    }

    const entry = {
        time: new Date().toISOString(),
        level,
        ...BASE_FIELDS,
        message,
        ...fields
    };

    const line = JSON.stringify(entry);

    // Hatalar stderr'e, diğerleri stdout'a yazılır
    if (level === "error") {
        console.error(line);
    } else {
        console.log(line);
    }
}

module.exports = {
    debug: (message, fields) => log("debug", message, fields),
    info: (message, fields) => log("info", message, fields),
    warn: (message, fields) => log("warn", message, fields),
    error: (message, fields) => log("error", message, fields)
};
