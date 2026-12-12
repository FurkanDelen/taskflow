# Configuration explained

This document explains the most important lines of every configuration file in TaskFlow, tool by tool.
For how to run the system, see the [README](../README.md).

> The code snippets below are shortened to the important lines (`...` marks removed parts). The full files are linked in the table.

| Phase | Tool | Configuration files |
|---|---|---|
| Packaging | Docker, Docker Compose | [`Dockerfile`](../Dockerfile), [`docker-compose.yml`](../docker-compose.yml), [`.dockerignore`](../.dockerignore) |
| Deployment (CI/CD) | GitHub Actions | [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) |
| Monitoring | Prometheus + Grafana | [`app.js`](../app.js) (metrics), [`monitoring/prometheus.yml`](../monitoring/prometheus.yml), [`monitoring/alert-rules.yml`](../monitoring/alert-rules.yml), [`monitoring/grafana/`](../monitoring/grafana) |
| Logging (bonus) | Grafana Loki + Grafana Alloy | [`logger.js`](../logger.js), [`monitoring/loki-config.yml`](../monitoring/loki-config.yml), [`monitoring/config.alloy`](../monitoring/config.alloy), [`monitoring/grafana/provisioning/datasources/loki.yml`](../monitoring/grafana/provisioning/datasources/loki.yml) |

---

## 1. Packaging: Docker

### `Dockerfile`

The Dockerfile has **two stages**. The first stage compiles the native SQLite module; the second stage is the small image that actually runs.

```dockerfile
FROM node:24-bookworm-slim AS deps
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    make \
    g++ \
    && rm -rf /var/lib/apt/lists/*
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
```

| Line | What it does |
|---|---|
| `FROM node:24-bookworm-slim AS deps` | Starts the first stage from the official slim Node.js 24 image and names it `deps`. |
| `apt-get install ... python3 make g++` | Installs the compilers `better-sqlite3` needs to build its native code. `--no-install-recommends` and `rm -rf /var/lib/apt/lists/*` keep this layer small. |
| `COPY package*.json ./` | Copies only `package.json` and `package-lock.json` first. Docker caches this layer, so dependencies are not reinstalled when only the code changes. |
| `npm ci --omit=dev` | Installs exactly the versions in `package-lock.json`, without test tools (Jest, Supertest). |

```dockerfile
FROM node:24-bookworm-slim
ENV NODE_ENV=production
ENV DB_PATH=/app/data/taskflow.db
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json app.js logger.js ./
RUN mkdir -p /app/data && chown node:node /app/data
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
    CMD node -e "fetch('http://localhost:3000/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["node", "app.js"]
```

| Line | What it does |
|---|---|
| `FROM node:24-bookworm-slim` | Starts a **fresh** second stage. The compilers from the first stage are not copied, so the image is about 380 MB instead of about 980 MB. |
| `ENV DB_PATH=/app/data/taskflow.db` | Default database location inside the container. Docker Compose mounts `./data` here so the data survives restarts. |
| `COPY --from=deps ... /app/node_modules` | Takes the already compiled dependencies from the first stage. |
| `COPY ... package.json app.js logger.js ./` | Copies only the files the app needs at runtime. |
| `RUN mkdir -p /app/data && chown node:node /app/data` | Creates the data folder and gives it to the `node` user, so the app can write the database. |
| `USER node` | Runs the app as the unprivileged `node` user instead of `root` (security). |
| `HEALTHCHECK ...` | Every 15 seconds Docker calls `/health`. If it fails 3 times in a row, Docker marks the container `unhealthy`. It uses Node's built-in `fetch` because the slim image has no `curl`. |
| `CMD ["node", "app.js"]` | The command that starts the app. |

### `.dockerignore`

Lists files that are **not sent** to Docker when building: `node_modules`, `.git`, database files (`data`, `*.db`), tests, docs and monitoring config. This keeps the build fast and makes sure a local database never ends up inside the image.

### `docker-compose.yml`

Starts the whole system (5 containers) with one command: `docker compose up -d --build`.

```yaml
  taskflow:
    build: .
    container_name: taskflow-app
    ports:
      - "3000:3000"
    environment:
      DB_PATH: /app/data/taskflow.db
    volumes:
      - ./data:/app/data
    restart: unless-stopped
```

| Line | What it does |
|---|---|
| `build: .` | Builds the app image from the `Dockerfile` in this folder. |
| `container_name: taskflow-app` | A fixed name. Alloy uses this name to find the app's logs. |
| `ports: "3000:3000"` | `host:container`. Opens the app at http://localhost:3000. |
| `volumes: ./data:/app/data` | Mounts the local `data` folder into the container, so `taskflow.db` is kept when the container is removed. |
| `restart: unless-stopped` | Restarts the container automatically if it crashes. |

```yaml
  prometheus:
    image: prom/prometheus:v3.17.0
    volumes:
      - ./monitoring/prometheus.yml:/etc/prometheus/prometheus.yml:ro
      - ./monitoring/alert-rules.yml:/etc/prometheus/alert-rules.yml:ro
    depends_on:
      - taskflow
```

| Line | What it does |
|---|---|
| `image: prom/prometheus:v3.17.0` | A **pinned** version instead of `latest`, so a new release cannot silently change the setup. All images are pinned the same way. |
| `./monitoring/prometheus.yml:/etc/prometheus/prometheus.yml:ro` | Puts our config file where Prometheus expects it. `:ro` means read-only inside the container. |
| `depends_on: taskflow` | Starts the app before Prometheus. |

```yaml
  grafana:
    volumes:
      - grafana-data:/var/lib/grafana
      - ./monitoring/grafana/provisioning/datasources:/etc/grafana/provisioning/datasources:ro
      - ./monitoring/grafana/provisioning/dashboards:/etc/grafana/provisioning/dashboards:ro
      - ./monitoring/grafana/dashboards:/etc/grafana/dashboards:ro
```

| Line | What it does |
|---|---|
| `grafana-data:/var/lib/grafana` | A named volume for Grafana's own data (users, settings). |
| `provisioning/datasources` and `provisioning/dashboards` | Grafana reads these folders on startup and adds the data sources and the dashboard automatically. |
| `./monitoring/grafana/dashboards:/etc/grafana/dashboards` | The folder that holds the dashboard JSON file. |

```yaml
  loki:
    image: grafana/loki:3.7.11
    command: -config.file=/etc/loki/loki-config.yml
    volumes:
      - loki-data:/loki

  alloy:
    image: grafana/alloy:v1.22.1
    volumes:
      - ./monitoring/config.alloy:/etc/alloy/config.alloy:ro
      - /var/run/docker.sock:/var/run/docker.sock:ro
```

| Line | What it does |
|---|---|
| `command: -config.file=...` | Tells Loki to use our config file. |
| `loki-data:/loki` | A named volume where Loki stores the logs. |
| `/var/run/docker.sock:/var/run/docker.sock:ro` | Gives Alloy access to the Docker API so it can find the app container and read its logs. |

---

## 2. Deployment (CI/CD): GitHub Actions

### `.github/workflows/ci.yml`

```yaml
on:
  push:
    branches: [main]
  pull_request:
    branches: [main]
  workflow_dispatch:
```

The pipeline runs on every push to `main`, on every pull request to `main`, and manually with **Run workflow** in the Actions tab (`workflow_dispatch`).

The pipeline has **three jobs (stages)**. `needs:` makes each job wait for the previous one, so a failed stage stops the pipeline.

```yaml
jobs:
  build:
    steps:
      - uses: actions/setup-node@v7
        with:
          node-version: 24
          cache: npm
      - run: npm ci
      - run: node --check app.js && node --check logger.js && node --check scripts/generate-traffic.js

  test:
    needs: build
    steps:
      - run: npm ci
      - run: npm test

  package:
    needs: test
    permissions:
      contents: read
      packages: write
```

| Line | What it does |
|---|---|
| `runs-on: ubuntu-latest` (in each job) | Each job runs on a fresh Linux machine provided by GitHub. |
| `actions/setup-node@v7` with `cache: npm` | Installs Node.js 24 and caches downloaded packages between runs. |
| `npm ci` | Clean install of the exact versions in `package-lock.json`. |
| `node --check ...` | **Build stage**: checks that every JavaScript file compiles (no syntax errors). Node.js has no separate compile step, so this is the "build". |
| `needs: build` / `needs: test` | Order: build → test → package. |
| `npm test` | **Test stage**: runs the 36 Jest + Supertest tests. |
| `permissions: packages: write` | Allows the `package` job to push an image to GitHub Container Registry. |

The **package** stage:

```yaml
      - uses: docker/metadata-action@v6
        with:
          images: ghcr.io/${{ github.repository }}
          tags: |
            type=sha,format=short
            type=raw,value=latest,enable={{is_default_branch}}

      - uses: docker/build-push-action@v7
        with:
          load: true
          tags: taskflow:ci
          cache-from: type=gha
          cache-to: type=gha,mode=max
```

| Line | What it does |
|---|---|
| `docker/metadata-action` | Builds the image name `ghcr.io/<owner>/taskflow` and two tags: `sha-<short commit>` and, on `main`, `latest`. |
| `docker/build-push-action` with `load: true` | Builds the Docker image and loads it into the runner's Docker so it can be tested before pushing. |
| `cache-from` / `cache-to: type=gha` | Stores Docker build layers in the GitHub Actions cache, so later builds are faster. |

Then the **smoke test** starts the container and checks that it really works:

```bash
curl -sf http://localhost:3000/health | grep -q '"status":"OK"'
curl -sf http://localhost:3000/metrics | grep -q "taskflow_http_requests_total"
status=$(curl -s -o /dev/null -w "%{http_code}" -X POST ... http://localhost:3000/api/tasks)
test "$status" = "201"
health=$(docker inspect -f '{{.State.Health.Status}}' taskflow-ci)
test "$health" = "healthy"
```

It checks `/health`, `/metrics`, that a task can be created (so the database is writable) and that Docker's `HEALTHCHECK` reports `healthy`. If any check fails, the job fails and the container logs are printed.

```yaml
      - uses: docker/login-action@v4
        if: github.event_name != 'pull_request' && github.ref == 'refs/heads/main'
        with:
          registry: ghcr.io
          username: ${{ github.actor }}
          password: ${{ secrets.GITHUB_TOKEN }}
```

| Line | What it does |
|---|---|
| `if: ... != 'pull_request' && ... == 'refs/heads/main'` | Pushes the image only from the `main` branch, never from pull requests. |
| `password: ${{ secrets.GITHUB_TOKEN }}` | A temporary token that GitHub creates for every run. No password is stored in the repository. |
| Last step: `push: true` | Pushes the tested image to GitHub Container Registry. |

---

## 3. Monitoring: Prometheus + Grafana

### Metrics in `app.js`

```js
client.collectDefaultMetrics({ register });

const httpRequestsTotal = new client.Counter({
    name: "taskflow_http_requests_total",
    labelNames: ["method", "route", "status_code"],
});

const httpRequestDuration = new client.Histogram({
    name: "taskflow_http_request_duration_seconds",
    labelNames: ["method", "route", "status_code"],
});
```

| Line | What it does |
|---|---|
| `collectDefaultMetrics` | Adds standard Node.js metrics: memory, CPU, event loop lag. |
| `Counter` `taskflow_http_requests_total` | A number that only goes up: how many requests arrived, split by method, route and status code. |
| `Histogram` `taskflow_http_request_duration_seconds` | Counts requests in time buckets, so Prometheus can calculate p50 / p95 / p99 response times. |

A middleware runs for every request. When the response is finished, it increases the counter and records the duration:

```js
const route = req.route
    ? `${req.baseUrl || ""}${req.route.path}`
    : "unmatched";
```

It uses the **route pattern** (`/api/tasks/:id`) instead of the real path (`/api/tasks/17`). Otherwise every task id would create a new time series. The `/metrics` endpoint returns everything in Prometheus text format.

### `monitoring/prometheus.yml`

```yaml
global:
  scrape_interval: 5s
  evaluation_interval: 15s

rule_files:
  - /etc/prometheus/alert-rules.yml

scrape_configs:
  - job_name: "taskflow"
    metrics_path: /metrics
    static_configs:
      - targets: ["taskflow:3000"]
```

| Line | What it does |
|---|---|
| `scrape_interval: 5s` | Prometheus reads (scrapes) the metrics every 5 seconds. |
| `evaluation_interval: 15s` | Prometheus checks the alert rules every 15 seconds. |
| `rule_files` | Where the alert rules are. |
| `job_name: "taskflow"` | The name of this target. It becomes the `job="taskflow"` label on every metric. |
| `targets: ["taskflow:3000"]` | `taskflow` is the Compose service name. Containers in the same Compose project find each other by service name. |

### `monitoring/alert-rules.yml`

```yaml
      - alert: TaskFlowDown
        expr: up{job="taskflow"} == 0
        for: 30s
        labels:
          severity: critical

      - alert: TaskFlowHighErrorRate
        expr: |
          sum(rate(taskflow_http_requests_total{status_code=~"5.."}[1m]))
            /
          sum(rate(taskflow_http_requests_total[1m]))
            > 0.05
        for: 1m
```

| Line | What it does |
|---|---|
| `expr: up{job="taskflow"} == 0` | `up` is 1 when Prometheus can scrape the app and 0 when it cannot. |
| `for: 30s` | The condition must stay true for 30 seconds before the alert fires. One failed scrape does not cause an alert. |
| `labels: severity` | Marks how serious the alert is (`critical` or `warning`). |
| `rate(...[1m])` | Requests per second over the last minute. |
| `status_code=~"5.."` | A regex that matches 500-599 server errors. |
| `> 0.05` | Fires when more than 5% of requests are server errors. |

The third rule, `TaskFlowSlowResponses`, uses `histogram_quantile(0.95, ...)` to calculate the p95 response time and fires when it is above 0.5 seconds for 2 minutes.

### Grafana provisioning

`monitoring/grafana/provisioning/datasources/prometheus.yml`:

```yaml
datasources:
  - name: Prometheus
    uid: prometheus
    type: prometheus
    access: proxy
    url: http://prometheus:9090
    isDefault: true
```

| Line | What it does |
|---|---|
| `uid: prometheus` | A fixed id. The dashboard JSON refers to the data source by this id, so it works on any computer. |
| `access: proxy` | The Grafana server sends the queries, not the browser. |
| `url: http://prometheus:9090` | The Compose service name and port of Prometheus. |

`monitoring/grafana/provisioning/dashboards/dashboards.yml`:

```yaml
providers:
  - name: TaskFlow
    folder: TaskFlow
    type: file
    options:
      path: /etc/grafana/dashboards
```

It tells Grafana to load every dashboard JSON file from `/etc/grafana/dashboards` into a folder called **TaskFlow**.

`monitoring/grafana/dashboards/taskflow.json` is the dashboard itself. Its title contains the author's name and student ID. It has 15 panels; each panel stores a query, for example:

```promql
sum by (method, route) (rate(taskflow_http_requests_total[1m]))
histogram_quantile(0.95, sum by (le) (rate(taskflow_http_request_duration_seconds_bucket[5m])))
```

---

## 4. Logging (bonus): Grafana Loki + Grafana Alloy

### `logger.js`

```js
const BASE_FIELDS = {
    service: "taskflow",
    student_id: "20222022401"
};

const entry = {
    time: new Date().toISOString(),
    level,
    ...BASE_FIELDS,
    message,
    ...fields
};

const line = JSON.stringify(entry);

if (level === "error") {
    console.error(line);
} else {
    console.log(line);
}
```

Every log is **one JSON object per line** with `time`, `level`, `service`, `student_id`, `message` and extra fields. JSON makes it easy for Alloy and Loki to read fields such as `level`. Errors go to stderr (`console.error`), everything else to stdout. `LOG_LEVEL` hides less important levels (tests use `silent`).

### `monitoring/config.alloy`

Alloy works like a pipeline: each block passes its output to the next one.

```alloy
discovery.docker "containers" {
  host = "unix:///var/run/docker.sock"
}

discovery.relabel "taskflow" {
  targets = discovery.docker.containers.targets
  rule {
    source_labels = ["__meta_docker_container_name"]
    regex         = "/taskflow-app"
    action        = "keep"
  }
  rule {
    target_label = "service"
    replacement  = "taskflow"
  }
}
```

| Block | What it does |
|---|---|
| `discovery.docker` | Asks Docker (through the socket) for the list of running containers. |
| `discovery.relabel` with `action = "keep"` | Keeps only the container named `taskflow-app`. |
| `rule { target_label = "service" ... }` | Adds the label `service="taskflow"`. A `container="taskflow-app"` label is added the same way. |

```alloy
loki.source.docker "taskflow" {
  targets    = discovery.relabel.taskflow.output
  forward_to = [loki.process.taskflow.receiver]
}

loki.process "taskflow" {
  stage.json {
    expressions = { level = "level" }
  }
  stage.labels {
    values = { level = "" }
  }
  forward_to = [loki.write.local.receiver]
}

loki.write "local" {
  endpoint {
    url = "http://loki:3100/loki/api/v1/push"
  }
}
```

| Block | What it does |
|---|---|
| `loki.source.docker` | Reads the logs of the selected container. |
| `stage.json` | Parses each log line as JSON and takes the `level` field. |
| `stage.labels` | Turns `level` into a Loki label, so logs can be filtered with `{level="error"}`. |
| `loki.write` | Sends the logs to Loki's push API. |

### `monitoring/loki-config.yml`

```yaml
auth_enabled: false
server:
  http_listen_port: 3100
common:
  path_prefix: /loki
  storage:
    filesystem:
      chunks_directory: /loki/chunks
  replication_factor: 1
schema_config:
  configs:
    - from: 2024-01-01
      store: tsdb
      object_store: filesystem
      schema: v13
analytics:
  reporting_enabled: false
```

| Line | What it does |
|---|---|
| `auth_enabled: false` | No login, because this is a single-user local setup. |
| `http_listen_port: 3100` | Alloy pushes logs to this port and Grafana reads from it. |
| `storage: filesystem` | Logs are stored on disk (in the `loki-data` volume), not in cloud storage. |
| `replication_factor: 1` | Only one copy, because Loki runs on one machine. |
| `store: tsdb`, `schema: v13` | The index format recommended for Loki 3. |
| `reporting_enabled: false` | Loki does not send usage statistics to Grafana Labs. |

### `monitoring/grafana/provisioning/datasources/loki.yml`

```yaml
datasources:
  - name: Loki
    uid: loki
    type: loki
    url: http://loki:3100
```

Adds Loki to Grafana automatically, the same way as the Prometheus data source. The dashboard's log panels use LogQL queries such as:

```logql
{service="taskflow", level=~"$level"} |~ "(?i)$search"
sum by (level) (count_over_time({service="taskflow", level=~"$level"} [1m]))
```

`$level` and `$search` come from the **"Log seviyesi"** (log level) selector and the **"Ara"** (search) box at the top of the dashboard.
