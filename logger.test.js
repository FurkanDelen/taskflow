
const logger = require("./logger");

describe("JSON logger", () => {

    let logSpy;
    let errorSpy;

    beforeEach(() => {
        process.env.LOG_LEVEL = "info";
        logSpy = jest.spyOn(console, "log").mockImplementation(() => {});
        errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
        delete process.env.LOG_LEVEL;
        logSpy.mockRestore();
        errorSpy.mockRestore();
    });

    test("Her log tek satırlık geçerli JSON olmalı", () => {
        logger.info("Merhaba", { taskId: 5 });

        const entry = JSON.parse(logSpy.mock.calls[0][0]);

        expect(entry.level).toBe("info");
        expect(entry.message).toBe("Merhaba");
        expect(entry.service).toBe("taskflow");
        expect(entry.student_id).toBe("20222022401");
        expect(entry.taskId).toBe(5);
        expect(new Date(entry.time).toString()).not.toBe("Invalid Date");
    });

    test("error log'ları stderr'e (console.error) yazılmalı", () => {
        logger.error("Bir şey bozuldu");

        expect(errorSpy).toHaveBeenCalledTimes(1);
        expect(logSpy).not.toHaveBeenCalled();
        expect(JSON.parse(errorSpy.mock.calls[0][0]).level).toBe("error");
    });

    test("LOG_LEVEL altındaki log'lar yazılmamalı", () => {
        process.env.LOG_LEVEL = "warn";

        logger.debug("gizli");
        logger.info("gizli");
        logger.warn("görünür");

        expect(logSpy).toHaveBeenCalledTimes(1);
        expect(JSON.parse(logSpy.mock.calls[0][0]).message).toBe("görünür");
    });

    test("LOG_LEVEL=silent iken hiçbir şey yazılmamalı", () => {
        process.env.LOG_LEVEL = "silent";

        logger.error("gizli");

        expect(errorSpy).not.toHaveBeenCalled();
    });

});
