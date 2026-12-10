
const request = require("supertest");
const app = require("./app");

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

