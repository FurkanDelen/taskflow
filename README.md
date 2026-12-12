# TaskFlow

[![TaskFlow CI](https://github.com/FurkanDelen/taskflow/actions/workflows/ci.yml/badge.svg)](https://github.com/FurkanDelen/taskflow/actions/workflows/ci.yml)

TaskFlow is a simple **REST API** for creating, listing, updating and deleting tasks.
It was built as the **ESOF401 Final Project** and demonstrates the following end to end:

- A REST API with **Express + SQLite**
- Automated tests with **Jest + Supertest**
- Metrics collection with **Prometheus**
- A ready-made monitoring dashboard in **Grafana**
- One-command startup with **Docker / Docker Compose**
- CI with **GitHub Actions**: test → build Docker image → smoke test → package to GHCR

---

## Table of contents

1. [Tech stack](#tech-stack)
2. [Architecture](#architecture)
3. [Project structure](#project-structure)
4. [Quick start (Docker Compose)](#quick-start-docker-compose)
5. [Running without Docker](#running-without-docker)
6. [API endpoints](#api-endpoints)
7. [Tests](#tests)
8. [Monitoring with Prometheus and Grafana](#monitoring-with-prometheus-and-grafana)
9. [CI/CD: GitHub Actions](#cicd-github-actions)
10. [Environment variables](#environment-variables)
11. [Troubleshooting](#troubleshooting)

---

## Tech stack

| Area | Technology |
|---|---|
| Runtime | Node.js 24 |
| Web framework | Express 5 |
| Database | SQLite (`better-sqlite3`) |
| Metrics | `prom-client` + Prometheus 3.17 |
| Visualization | Grafana 13.4 |
| Tests | Jest + Supertest |
| Containers | Docker (multi-stage build, non-root user, health check), Docker Compose |
| CI | GitHub Actions, GitHub Container Registry (GHCR) |

---

## Architecture

```mermaid
flowchart LR
    U[User / curl] -->|HTTP :3000| A[TaskFlow API<br/>Express]
    A -->|reads / writes| D[(SQLite<br/>data/taskflow.db)]
    P[Prometheus :9090] -->|every 5 s<br/>GET /metrics| A
    G[Grafana :3001] -->|PromQL queries| P
```

- The **TaskFlow API** counts every HTTP request, measures its duration and exposes the results at `/metrics`.
- **Prometheus** reads (scrapes) `/metrics` every 5 seconds and stores the data.
- **Grafana** turns the data in Prometheus into charts. The data source and the dashboard are loaded automatically (provisioning).

---

## Project structure

```text
taskflow/
├── app.js                     # Express API, SQLite connection, Prometheus metrics
├── app.test.js                # Jest + Supertest tests (26 tests)
├── package.json
├── Dockerfile                 # Multi-stage application image
├── docker-compose.yml         # App + Prometheus + Grafana
├── monitoring/
│   ├── prometheus.yml         # Prometheus scrape configuration
│   ├── alert-rules.yml        # Prometheus alert rules
│   └── grafana/
│       ├── provisioning/
│       │   ├── datasources/prometheus.yml   # Prometheus data source
│       │   └── dashboards/dashboards.yml    # Dashboard provider
│       └── dashboards/taskflow.json         # Ready-made dashboard
├── data/                      # SQLite database, mounted into the container (contents not committed)
└── .github/workflows/ci.yml   # CI pipeline
```

---

## Quick start (Docker Compose)

**Requirements:** [Docker Desktop](https://www.docker.com/products/docker-desktop/) (includes Docker Compose).

```bash
git clone https://github.com/FurkanDelen/taskflow.git
cd taskflow
docker compose up -d --build
```

This starts three services together:

| Service | URL | Notes |
|---|---|---|
| TaskFlow API | http://localhost:3000/health | REST API |
| Prometheus | http://localhost:9090/targets | The `taskflow` target should be **UP** |
| Grafana | http://localhost:3001 | User: `admin`, password: `admin` (you are asked to change it on first login) |

To open the dashboard in Grafana: **Dashboards → TaskFlow → TaskFlow - Uygulama İzleme | Furkan Delen (20222022401)** ("Application Monitoring").

To stop:

```bash
docker compose down        # Stops the containers, data is kept
docker compose down -v     # Also deletes the Grafana data (volume)
```

> Task data is stored in `./data/taskflow.db`, so it is not lost when the container is removed.

### About the Docker image

The [`Dockerfile`](Dockerfile) follows common best practices:

- **Multi-stage build:** the build tools needed to compile `better-sqlite3` (`python3`, `make`, `g++`) are only used in the first stage and are not included in the final image. This keeps the image at about **380 MB** instead of about 980 MB.
- **Non-root user:** the app runs as the unprivileged `node` user instead of `root`.
- **Health check:** Docker calls `/health` every 15 seconds. `docker compose ps` shows the app as `healthy` or `unhealthy`.
- **Pinned versions:** Prometheus (`v3.17.0`) and Grafana (`13.4.0`) use fixed versions instead of `latest`, so a future release cannot silently break the setup.

---

## Running without Docker

**Requirements:** Node.js 24 and npm.

```bash
npm install
npm start
```

The app starts at http://localhost:3000. By default the database is the `taskflow.db` file in the project folder.

---

## API endpoints

| Method | Path | Description | Success response |
|---|---|---|---|
| `GET` | `/health` | Is the app running? | `200` `{"status":"OK","message":"TaskFlow is running!"}` |
| `GET` | `/api/tasks` | Lists all tasks | `200` array of tasks |
| `GET` | `/api/tasks/count` | Returns the number of tasks | `200` `{"totalTasks": 3}` |
| `POST` | `/api/tasks` | Creates a task. Body: `{"title": "..."}` | `201` the created task |
| `PUT` | `/api/tasks/:id` | Updates a task. Body: `{"title": "...", "completed": true}` (both optional) | `200` the updated task |
| `DELETE` | `/api/tasks/:id` | Deletes a task | `200` `{"message":"Task deleted successfully"}` |
| `GET` | `/metrics` | Prometheus metrics | `200` text (Prometheus format) |

A task looks like this:

```json
{ "id": 1, "title": "Finish homework", "completed": 0 }
```

The `completed` field is stored in the database as `0` (not done) or `1` (done). When updating, send `true` / `false`.

### Error responses

All errors are returned as JSON:

| Case | Code | Response |
|---|---|---|
| Title is empty, missing or not a string | `400` | `{"error":"Valid task title is required"}` |
| `completed` is not true/false | `400` | `{"error":"Completed must be true or false"}` |
| Malformed JSON body | `400` | `{"error":"Invalid JSON in request body"}` |
| Task not found | `404` | `{"error":"Task not found"}` |
| Unknown path | `404` | `{"error":"Route not found"}` |
| Unexpected server error | `500` | `{"error":"Internal server error"}` |

### Example requests

**Git Bash / macOS / Linux (curl):**

```bash
# Create a task
curl -X POST http://localhost:3000/api/tasks \
     -H "Content-Type: application/json" \
     -d '{"title": "Finish homework"}'

# List tasks
curl http://localhost:3000/api/tasks

# Mark a task as completed
curl -X PUT http://localhost:3000/api/tasks/1 \
     -H "Content-Type: application/json" \
     -d '{"completed": true}'

# Delete a task
curl -X DELETE http://localhost:3000/api/tasks/1
```

**Windows PowerShell:**

```powershell
Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/tasks -ContentType "application/json" -Body '{"title": "Finish homework"}'
Invoke-RestMethod http://localhost:3000/api/tasks
Invoke-RestMethod -Method Put -Uri http://localhost:3000/api/tasks/1 -ContentType "application/json" -Body '{"completed": true}'
Invoke-RestMethod -Method Delete -Uri http://localhost:3000/api/tasks/1
```

---

## Tests

```bash
npm test
```

- There are **26 tests** covering creating, listing, counting, updating and deleting tasks, error cases (400 / 404), malformed JSON and the `/metrics` output.
- The tests use an **in-memory SQLite** database (`DB_PATH=":memory:"`), so nothing is written to the real `taskflow.db` file.
- The tests send HTTP requests with **Supertest**, so there is no need to start the server separately.

---

## Monitoring with Prometheus and Grafana

### Metrics exposed by the app

| Metric | Type | Description |
|---|---|---|
| `taskflow_http_requests_total` | Counter | Total number of HTTP requests. Labels: `method`, `route`, `status_code` |
| `taskflow_http_request_duration_seconds` | Histogram | HTTP response time in seconds. Same labels |
| `process_*`, `nodejs_*` | Various | Default Node.js metrics from `prom-client` (memory, CPU, event loop) |

Notes:

- The `route` label uses the **route pattern** instead of the real path (for example `/api/tasks/:id`), so a separate series is not created for every id.
- Requests that do not match any route (unknown paths, malformed JSON) are counted as `route="unmatched"`.
- Requests to `/metrics` itself are not counted.

### Prometheus

`monitoring/prometheus.yml` tells Prometheus to read `taskflow:3000/metrics` **every 5 seconds**. To check, the `taskflow` target should be **UP** at http://localhost:9090/targets.

Example PromQL queries (http://localhost:9090/graph):

```promql
# Requests per second
sum(rate(taskflow_http_requests_total[1m]))

# Requests per second by route
sum by (method, route) (rate(taskflow_http_requests_total[1m]))

# Time within which 95% of requests were answered (p95)
histogram_quantile(0.95, sum by (le) (rate(taskflow_http_request_duration_seconds_bucket[5m])))
```

### Alert rules

`monitoring/alert-rules.yml` defines three alerts. Prometheus evaluates them every 15 seconds; an alert becomes **FIRING** when its condition stays true for the `for` duration. You can see them at http://localhost:9090/alerts, and the **"Aktif alarmlar"** (active alerts) panel on the dashboard shows how many are firing.

| Alert | Condition | For | Severity |
|---|---|---|---|
| `TaskFlowDown` | Prometheus cannot scrape the app (`up == 0`) | 30 s | critical |
| `TaskFlowHighErrorRate` | More than 5% of requests end with a 5xx error | 1 min | warning |
| `TaskFlowSlowResponses` | p95 response time is above 500 ms | 2 min | warning |

To see `TaskFlowDown` fire, stop the app with `docker compose stop taskflow`, wait about a minute and open http://localhost:9090/alerts. Start it again with `docker compose start taskflow`.

### Grafana dashboard

On startup Grafana reads the `monitoring/grafana/provisioning` folder, so:

- The **Prometheus data source** is added automatically (`http://prometheus:9090`).
- The **"TaskFlow - Uygulama İzleme | Furkan Delen (20222022401)"** dashboard is loaded automatically.

No manual setup is needed. The dashboard has 12 panels in 4 sections (panel titles are in Turkish):

| Section | Panels |
|---|---|
| General status | App status (UP/DOWN), request rate, requests in the last 15 minutes, 5xx error rate, active alerts |
| HTTP traffic | Request rate by route, requests by status code |
| Response time | p50 / p95 / p99 response time, average response time by route |
| Node.js process | Memory usage, CPU usage, event loop lag |

> If you change the dashboard in the Grafana UI, the change only stays in that Grafana instance. To make it permanent, export the dashboard as JSON and save it to `monitoring/grafana/dashboards/taskflow.json`.

---

## CI/CD: GitHub Actions

Pipeline file: [`.github/workflows/ci.yml`](.github/workflows/ci.yml). It runs on every push to `main` and on every pull request targeting `main`.

```mermaid
flowchart LR
    A[Push / PR] --> B[test<br/>npm ci + npm test]
    B -->|on success| C[docker<br/>build image]
    C --> D[Smoke test<br/>/health + /metrics]
    D -->|push to main only| E[Push to GHCR<br/>latest + sha-xxxxxxx]
```

| Job | Steps |
|---|---|
| `test` | Check out code → set up Node.js 24 → `npm ci` → `npm test` |
| `docker` | Starts only if `test` passes → build the Docker image → run the container and check `/health` and `/metrics` (smoke test) → **on pushes to `main` only**, push the image to GitHub Container Registry |

Published image tags:

- `ghcr.io/furkandelen/taskflow:latest`
- `ghcr.io/furkandelen/taskflow:sha-<short commit hash>`

On pull requests the image is only built and tested, not pushed. Pushing needs no extra secrets; it uses GitHub's built-in `GITHUB_TOKEN`.

To run the packaged image:

```bash
docker pull ghcr.io/furkandelen/taskflow:latest
docker run -p 3000:3000 ghcr.io/furkandelen/taskflow:latest
```

> If the package is private on GitHub, log in first with `docker login ghcr.io`. To let anyone download it, set the package visibility to **Public** on its GitHub **Packages** page.

---

## Environment variables

| Variable | Default | Description |
|---|---|---|
| `DB_PATH` | `taskflow.db` (`/app/data/taskflow.db` in the Docker image) | Path to the SQLite database file. Tests use `:memory:` |
| `LOG_LEVEL` | `info` | Lowest log level that is written: `debug`, `info`, `warn`, `error` or `silent`. Tests use `silent` |

The app always listens on port **3000**.

---

## Troubleshooting

| Problem | Solution |
|---|---|
| `port is already allocated` | Another program is using port 3000, 3001 or 9090. Close it, or change the left-hand port number in `docker-compose.yml`. |
| The Grafana dashboard is empty | Send a few requests (for example, open `http://localhost:3000/api/tasks` a few times). Metrics only appear after requests arrive. |
| The Prometheus target is DOWN | Run `docker compose ps` and check that the `taskflow-app` container is running. |
| Code changes do not show up in Docker | Rebuild the image: `docker compose up -d --build` |
| `SQLITE_CANTOPEN` / permission error on Linux | The app runs as the `node` user (UID 1000) and must be able to write to `./data`. Give that user ownership: `sudo chown -R 1000:1000 data` |

---

**Course:** ESOF401 Final Project · **Author:** Furkan Delen
