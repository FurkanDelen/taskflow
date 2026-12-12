# TaskFlow

[![TaskFlow CI](https://github.com/FurkanDelen/taskflow/actions/workflows/ci.yml/badge.svg)](https://github.com/FurkanDelen/taskflow/actions/workflows/ci.yml)

TaskFlow is a simple **REST API** for creating, listing, updating and deleting tasks.
It was built as the **ESOF401 Final Project** and demonstrates the following end to end:

- A REST API with **Express + SQLite**
- Automated tests with **Jest + Supertest**
- Metrics collection with **Prometheus**
- A ready-made monitoring dashboard and alert rules in **Grafana / Prometheus**
- Structured JSON logs collected by **Grafana Alloy** into **Grafana Loki** (bonus 4th tool)
- One-command startup with **Docker / Docker Compose**
- CI/CD with **GitHub Actions**: build → test → package (Docker image, smoke test, push to GHCR)

---

## Table of contents

1. [Tech stack](#tech-stack)
2. [Architecture](#architecture)
3. [Why these tools](#why-these-tools)
4. [Project structure](#project-structure)
5. [Quick start (Docker Compose)](#quick-start-docker-compose)
6. [Running without Docker](#running-without-docker)
7. [API endpoints](#api-endpoints)
8. [Generating traffic](#generating-traffic)
9. [Tests](#tests)
10. [Monitoring with Prometheus and Grafana](#monitoring-with-prometheus-and-grafana)
11. [Logging with Loki (bonus)](#logging-with-loki-bonus)
12. [CI/CD: GitHub Actions](#cicd-github-actions)
13. [Environment variables](#environment-variables)
14. [Troubleshooting](#troubleshooting)

The most important lines of every configuration file are explained in **[docs/CONFIGURATION.md](docs/CONFIGURATION.md)**.

---

## Tech stack

| Area | Technology |
|---|---|
| Runtime | Node.js 24 |
| Web framework | Express 5 |
| Database | SQLite (`better-sqlite3`) |
| Metrics | `prom-client` + Prometheus 3.17 |
| Visualization | Grafana 13.4 |
| Logging | Structured JSON logs, Grafana Loki 3.7, Grafana Alloy 1.22 |
| Tests | Jest + Supertest |
| Containers | Docker (multi-stage build, non-root user, health check), Docker Compose |
| CI | GitHub Actions, GitHub Container Registry (GHCR) |

---

## Architecture

```mermaid
flowchart TB
    subgraph CODE["Code flow (CI/CD)"]
        DEV[Developer] -->|git push| GH[GitHub repository]
        GH --> B[GitHub Actions<br/>build]
        B --> T[test]
        T --> PK[package<br/>Docker image + smoke test]
        PK -->|main branch| REG[(GHCR<br/>image registry)]
    end

    subgraph RUN["Runtime (Docker Compose)"]
        U[User / traffic script] -->|HTTP :3000| A[TaskFlow API<br/>Express]
        A -->|reads / writes| D[(SQLite<br/>data/taskflow.db)]
        P[Prometheus :9090<br/>alert rules] -->|metrics: GET /metrics every 5 s| A
        A -->|JSON logs on stdout| DK[Docker logs]
        AL[Grafana Alloy] -->|reads| DK
        AL -->|pushes logs| L[Loki :3100]
        G[Grafana :3001<br/>dashboard] -->|PromQL| P
        G -->|LogQL| L
    end

    GH -->|git clone +<br/>docker compose up --build| A
```

- **Code:** every push to `main` runs the GitHub Actions stages build → test → package; the tested image is published to GHCR. Locally, Docker Compose builds the image from the cloned repository.
- **Metrics:** the app exposes `/metrics`; **Prometheus** scrapes it every 5 seconds, stores the data and evaluates the alert rules.
- **Logs:** the app writes one JSON line per event; **Grafana Alloy** reads the container logs, turns `level` into a label and pushes them to **Loki**.
- **Dashboard:** **Grafana** shows metrics and logs together. Data sources and dashboard are provisioned automatically.
- **Traces:** tracing is not one of the chosen tools.

---

## Why these tools

The assignment asks for 3 tools from 3 different phases, plus an optional 4th tool for a bonus. TaskFlow uses:

| Phase | Chosen tool | Alternative in the list |
|---|---|---|
| Packaging | **Docker + Docker Compose** | Podman |
| Deployment (CI/CD) | **GitHub Actions** | Jenkins |
| Monitoring | **Prometheus + Grafana** | (only option in the list; compared with ELK below) |
| Logging (bonus) | **Grafana Loki** (with Grafana Alloy) | ELK Stack, Graylog Open |

**Docker vs. Podman.** Docker is the most widely used container tool, runs on Windows through Docker Desktop and is already installed on GitHub Actions runners, so the same image is built locally and in CI. Docker Compose starts the app and all four tools with one command. Podman is daemonless and rootless, but its Compose support on Windows is less mature and there are fewer tutorials.

**GitHub Actions vs. Jenkins.** The code is already on GitHub, and GitHub Actions is free for public repositories with hosted runners, so there is no server to install, secure or keep running. The pipeline is a YAML file in the repository and can push to GitHub Container Registry with the built-in `GITHUB_TOKEN`, with no stored secrets. Jenkins is very flexible but needs its own server, plugins and more RAM, which is a lot of extra work for a small project.

**Prometheus + Grafana.** Prometheus pulls metrics from a simple `/metrics` endpoint, the `prom-client` library adds it to Express in a few lines, and PromQL makes rates and percentiles (p95) easy. Grafana shows those metrics on a dashboard that is stored as code (provisioning), and the same Grafana also shows the Loki logs. Collecting metrics with the ELK Stack (Metricbeat + Elasticsearch) would also work, but it is much heavier and is mainly designed for logs.

**Loki vs. ELK and Graylog.** Loki indexes only a few labels (`service`, `level`) instead of every word, so it needs far less memory and disk than Elasticsearch; the whole stack runs comfortably on an 8 GB laptop (the assignment recommends 16 GB for ELK or Graylog). Logs are viewed in the same Grafana as the metrics, and LogQL looks like PromQL, so there is only one tool and one query style to learn. **Grafana Alloy** collects the logs because Promtail, Loki's older collector, is deprecated and Alloy is its official replacement. Tracing with Jaeger was not chosen, because structured logs were required anyway and Loki builds directly on them.

---

## Project structure

```text
taskflow/
├── app.js                     # Express API, SQLite connection, Prometheus metrics, logs
├── logger.js                  # Small structured JSON logger
├── app.test.js                # Jest + Supertest API tests
├── logger.test.js             # Logger tests
├── package.json
├── Dockerfile                 # Multi-stage application image
├── docker-compose.yml         # App + Prometheus + Grafana + Loki + Alloy
├── monitoring/
│   ├── prometheus.yml         # Prometheus scrape configuration
│   ├── alert-rules.yml        # Prometheus alert rules
│   ├── loki-config.yml        # Loki configuration
│   ├── config.alloy           # Alloy: collect container logs and send them to Loki
│   └── grafana/
│       ├── provisioning/
│       │   ├── datasources/prometheus.yml   # Prometheus data source
│       │   ├── datasources/loki.yml         # Loki data source
│       │   └── dashboards/dashboards.yml    # Dashboard provider
│       └── dashboards/taskflow.json         # Ready-made dashboard
├── scripts/generate-traffic.js  # Sends normal requests and errors for the demo
├── docs/CONFIGURATION.md      # Key configuration lines explained, tool by tool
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

This starts five services together:

| Service | URL | Notes |
|---|---|---|
| TaskFlow API | http://localhost:3000/health | REST API |
| Prometheus | http://localhost:9090/targets | The `taskflow` target should be **UP** |
| Grafana | http://localhost:3001 | User: `admin`, password: `admin` (you are asked to change it on first login) |
| Loki | http://localhost:3100/ready | Log storage; returns `ready` when it is up |
| Alloy | http://localhost:12345 | Log collector UI (shows the log pipeline) |

To open the dashboard in Grafana: **Dashboards → TaskFlow → TaskFlow - Uygulama İzleme | Furkan Delen (20222022401)** ("Application Monitoring").

To stop:

```bash
docker compose down        # Stops the containers, data is kept
docker compose down -v     # Also deletes the Grafana and Loki data (volumes)
```

> Task data is stored in `./data/taskflow.db`, so it is not lost when the container is removed.

### About the Docker image

The [`Dockerfile`](Dockerfile) follows common best practices:

- **Multi-stage build:** the build tools needed to compile `better-sqlite3` (`python3`, `make`, `g++`) are only used in the first stage and are not included in the final image. This keeps the image at about **380 MB** instead of about 980 MB.
- **Non-root user:** the app runs as the unprivileged `node` user instead of `root`.
- **Health check:** Docker calls `/health` every 15 seconds. `docker compose ps` shows the app as `healthy` or `unhealthy`.
- **Pinned versions:** Prometheus (`v3.17.0`), Grafana (`13.4.0`), Loki (`3.7.11`) and Alloy (`v1.22.1`) use fixed versions instead of `latest`, so a future release cannot silently break the setup.
- **Graceful shutdown:** on `docker stop` the app logs `Shutting down`, closes the database and exits cleanly.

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

**Demo endpoints** (they create problems on purpose, so the monitoring and logging tools have something to show):

| Method | Path | Description | Response |
|---|---|---|---|
| `GET` | `/api/simulate-error` | Throws an error on purpose: error log, 5xx metric, `TaskFlowHighErrorRate` alert | `500` `{"error":"Internal server error"}` |
| `GET` | `/api/simulate-slow?ms=1500` | Waits before answering (0-5000 ms, default 1000): response-time panels, `TaskFlowSlowResponses` alert | `200` `{"message":"Slow response finished","delayMs":1500}` |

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

## Generating traffic

To see data in the dashboards, logs and alerts, run the traffic generator while the system is running:

```bash
npm run traffic                                 # 120 seconds (default)
node scripts/generate-traffic.js --duration 60  # choose the duration in seconds
```

It sends about 5 requests per second to http://localhost:3000 (change it with `--url`):

| Share | Requests | What you see |
|---|---|---|
| ~68% | List, count, create, update, delete tasks, `/health` | `info` logs, request-rate panels |
| ~15% | Empty title, malformed JSON, unknown task / path (400 / 404) | `warn` logs, 4xx in "requests by status code" |
| ~10% | `/api/simulate-error` (500) | `error` logs, 5xx error rate, `TaskFlowHighErrorRate` alert |
| ~7% | `/api/simulate-slow?ms=1500` | p95 / p99 response time, `TaskFlowSlowResponses` alert |

When it finishes, it deletes the tasks it created and prints how many responses it got per status code. About 2-3 minutes after the traffic starts, `TaskFlowHighErrorRate` and `TaskFlowSlowResponses` are **FIRING** at http://localhost:9090/alerts; they return to normal a few minutes after the traffic stops.

> The generator needs Node.js on your computer. If you only have Docker, run it in a container instead:
>
> - Windows / macOS: `docker run --rm -v "${PWD}/scripts:/scripts" node:24-slim node /scripts/generate-traffic.js --url http://host.docker.internal:3000`
> - Linux: `docker run --rm --network host -v "$PWD/scripts:/scripts" node:24-slim node /scripts/generate-traffic.js`

---

## Tests

```bash
npm test
```

- There are **32 tests** covering creating, listing, counting, updating and deleting tasks, error cases (400 / 404), malformed JSON, the `/metrics` output and the JSON logger.
- The tests use an **in-memory SQLite** database (`DB_PATH=":memory:"`), so nothing is written to the real `taskflow.db` file.
- The tests send HTTP requests with **Supertest**, so there is no need to start the server separately.
- Logs are turned off during tests (`LOG_LEVEL=silent`); the log tests turn them on temporarily and check the JSON output.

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

To see `TaskFlowDown` fire, stop the app with `docker compose stop taskflow`, wait about a minute and open http://localhost:9090/alerts. Start it again with `docker compose start taskflow`. The other two alerts fire while the [traffic generator](#generating-traffic) is running.

### Grafana dashboard

On startup Grafana reads the `monitoring/grafana/provisioning` folder, so:

- The **Prometheus** and **Loki** data sources are added automatically (`http://prometheus:9090`, `http://loki:3100`).
- The **"TaskFlow - Uygulama İzleme | Furkan Delen (20222022401)"** dashboard is loaded automatically.

No manual setup is needed. The dashboard has 15 panels in 5 sections (panel titles are in Turkish):

| Section | Panels |
|---|---|
| General status | App status (UP/DOWN), request rate, requests in the last 15 minutes, 5xx error rate, active alerts |
| HTTP traffic | Request rate by route, requests by status code |
| Response time | p50 / p95 / p99 response time, average response time by route |
| Node.js process | Memory usage, CPU usage, event loop lag |
| Logs (Loki) | Log lines per minute by level, error logs, all logs filtered by the **"Log seviyesi"** (log level) selector and the **"Ara"** (search) box at the top |

> If you change the dashboard in the Grafana UI, the change only stays in that Grafana instance. To make it permanent, export the dashboard as JSON and save it to `monitoring/grafana/dashboards/taskflow.json`.

---

## Logging with Loki (bonus)

### Log format

The app writes **one JSON object per line** to stdout ([`logger.js`](logger.js)). Every line has the same base fields, so logs can be searched and filtered by field:

```json
{"time":"2026-12-12T12:22:01.561Z","level":"warn","service":"taskflow","student_id":"20222022401","message":"Task update failed: task not found","taskId":"999999"}
```

| Level | Used for |
|---|---|
| `info` | App started, database ready, task created / updated / deleted, successful requests |
| `warn` | Invalid input, task not found, malformed JSON, every 4xx response |
| `error` | Unexpected server errors, every 5xx response |
| `debug` | `/health` requests (hidden by default, because Docker calls `/health` every 15 seconds) |

Every HTTP request is also logged with `method`, `path`, `route`, `status` and `duration_ms`.

### How logs reach Loki

1. Docker stores everything the app writes to stdout as container logs.
2. **Grafana Alloy** ([`monitoring/config.alloy`](monitoring/config.alloy)) finds the `taskflow-app` container through the Docker socket and reads its logs.
3. Alloy parses each JSON line, turns the `level` field into a label and adds `service="taskflow"` and `container="taskflow-app"` labels.
4. Alloy pushes the logs to **Loki** ([`monitoring/loki-config.yml`](monitoring/loki-config.yml)), which stores them in the `loki-data` volume.
5. Grafana queries Loki with **LogQL**.

> Alloy needs read access to `/var/run/docker.sock` to read container logs. This is fine for a local demo, but in production you would restrict this access.

### Searching and filtering logs

On the dashboard, use the **"Log seviyesi"** (log level) selector to show only some levels and the **"Ara"** (search) box to search in the log text.

You can also use **Grafana → Explore → Loki** with LogQL queries like these:

```logql
# All TaskFlow logs
{service="taskflow"}

# Filter by log level: only errors
{service="taskflow", level="error"}

# Warnings and errors
{service="taskflow", level=~"warn|error"}

# Search: logs that contain "not found"
{service="taskflow"} |= "not found"

# Parse the JSON and filter by a field: requests slower than 100 ms
{service="taskflow"} | json | duration_ms > 100

# Number of log lines per level in the last 5 minutes
sum by (level) (count_over_time({service="taskflow"}[5m]))
```

---

## CI/CD: GitHub Actions

Pipeline file: [`.github/workflows/ci.yml`](.github/workflows/ci.yml). It runs on every push to `main`, on every pull request targeting `main`, and manually from the **Actions** tab (**Run workflow**).

```mermaid
flowchart LR
    A[Push / PR /<br/>manual run] --> B[build<br/>npm ci + syntax check]
    B -->|on success| C[test<br/>npm test]
    C -->|on success| D[package<br/>build Docker image]
    D --> E[Smoke test<br/>health, metrics,<br/>DB write, HEALTHCHECK]
    E -->|main branch only| F[Push to GHCR<br/>latest + sha-xxxxxxx]
```

The pipeline has three stages (jobs). Each one starts only if the previous one succeeded:

| Stage | Steps |
|---|---|
| `build` | Check out code → set up Node.js 24 → `npm ci` → check that every JavaScript file compiles (`node --check`) |
| `test` | Check out code → set up Node.js 24 → `npm ci` → `npm test` (36 tests) |
| `package` | Build the Docker image → **smoke test**: start the container and check `/health`, `/metrics`, that a task can be created (201) and that the Docker `HEALTHCHECK` becomes `healthy` → **on the `main` branch only**, push the image to GitHub Container Registry |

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
| No logs in the Loki panels | Check that `taskflow-loki` and `taskflow-alloy` are running (`docker compose ps`) and open http://localhost:12345 to see whether Alloy found the `taskflow-app` container. |
| The Prometheus target is DOWN | Run `docker compose ps` and check that the `taskflow-app` container is running. |
| Code changes do not show up in Docker | Rebuild the image: `docker compose up -d --build` |
| `SQLITE_CANTOPEN` / permission error on Linux | The app runs as the `node` user (UID 1000) and must be able to write to `./data`. Give that user ownership: `sudo chown -R 1000:1000 data` |
| Creating a task returns 500 and the log says `attempt to write a readonly database` (or `Database file is not writable` at startup) | `data/taskflow.db` was created by an older image that ran as `root`. Give the file to the `node` user and restart: `docker compose exec -u root taskflow chown node:node /app/data/taskflow.db` then `docker compose restart taskflow` |

---

**Course:** ESOF401 Final Project · **Author:** Furkan Delen
