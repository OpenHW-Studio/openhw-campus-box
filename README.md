# OpenHW Campus Box

Self-contained standalone school LAN distribution for **OpenHW Studio**. Runs a local backend, compiler worker (with shared `ccache` + toolchains), unified LAN gateway (`openhw-gw`), MongoDB, and Caddy LAN HTTPS reverse proxy (`https://openhw.local`) while keeping student/teacher authentication anchored in OpenHW Cloud.

For a complete step-by-step walkthrough (hardware, setup, student onboarding, Cloud sync, `.exe` builds, and troubleshooting), see **[INSTRUCTIONS.md](./INSTRUCTIONS.md)**.

---

## Linking to `openhw-studio-backend`

`openhw-campus-box` is a standalone repository that links to `openhw-studio-backend` without duplicating backend source code:
- **Local sibling workspace (default):** place `openhw-studio-backend/`, `openhw-unified-gateway/`, and `OpenHW-studio-frontend/` alongside `openhw-campus-box/` (controlled by `CAMPUS_WORKSPACE_ROOT=..`, `BACKEND_REPO_DIR=../openhw-studio-backend`, `GATEWAY_REPO_DIR=../openhw-unified-gateway`, `CAMPUS_FRONTEND_DIST=../OpenHW-studio-frontend/dist`).
- **Auto-clone fallback:** if `BACKEND_REPO_DIR` does not exist when running `install-campus.sh` or `install-campus.ps1`, the installer clones `BACKEND_GIT_URL` automatically.

---

## Option A — Docker Compose Bundle (1-Command Lab Server)

Best for Linux lab servers, mini-PCs, and IT-managed machines with Docker Engine + Docker Compose v2.

```bash
cd openhw-campus-box

# 1. Generate .env + projector-join.html + QR code (or copy .env.example to .env)
node setup-wizard.mjs

# 2. Start the full stack (MongoDB, Backend, Compiler Worker, Gateway, Caddy)
docker compose up -d

# 3. Optional: if the host does not run avahi-daemon, start the mDNS container
docker compose --profile mdns up -d
```

Verify health:

```bash
curl -k https://openhw.local/api/health
# or: curl http://localhost:5000/api/health
```

### Services & Ports

| Service | Port | Purpose |
| --- | --- | --- |
| `caddy` | `80`, `443` | LAN HTTPS (`openhw.local`, `tls internal`), serves frontend `dist/`, proxies `/api/*`, `/auth/*`, `/gw/*` |
| `backend` | `5000` | Express API + offline Cloud JWT verification (`CAMPUS_MODE=true`) |
| `compiler-worker` | `5001` | `arduino-cli` + Pico SDK + shared `campus_ccache_data` & `campus_toolchain_data` volumes |
| `openhw-gw` | `5030` | Unified LAN gateway for virtual networking |
| `mongodb` | `127.0.0.1:27017` | Loopback-only MongoDB |
| `avahi` *(profile `mdns`)* | host UDP `5353` | Advertises `openhw.local` on the classroom LAN |

---

## Option B — One-Click / Guided Installer (Teachers & Non-Technical IT)

### Ubuntu / Debian / Raspberry Pi OS / macOS

```bash
cd openhw-campus-box
./install-campus.sh
```

What it does:
1. Checks Node.js 18+ and Docker Compose (falls back to native Node mode if Docker is not installed).
2. Ensures `openhw-studio-backend` is present at `BACKEND_REPO_DIR` (or clones `BACKEND_GIT_URL`).
3. On Linux, optionally installs `avahi-daemon` and `/etc/avahi/services/openhw.service` for `openhw.local`.
4. Runs `setup-wizard.mjs` to auto-detect your LAN IP, prompt for a pairing code / Cloud public key (or Offline Demo Mode), write `.env` safely (`0600` + backup), print a terminal QR code, and generate `projector-join.html`.
5. Optionally installs `systemd/openhw-campus.service` so the Campus Box auto-starts on boot.

### Windows (PowerShell or `.exe` Installer)

- **PowerShell:**
  ```powershell
  cd openhw-campus-box
  .\install-campus.ps1
  ```
  Non-interactive / demo example:
  ```powershell
  .\install-campus.ps1 -NonInteractive -Demo -LanIp 192.168.1.50
  ```
- **Windows `.exe` Installer (`v1.0.1`):** Download from the [v1.0.1 GitHub Release](https://github.com/OpenHW-Studio/openhw-campus-box/releases/tag/v1.0.1):
  - [`openhw-campus-box-setup.exe`](https://github.com/OpenHW-Studio/openhw-campus-box/releases/download/v1.0.1/openhw-campus-box-setup.exe) (Inno Setup installer)
  - [`openhw-campus-box-win-x64.zip`](https://github.com/OpenHW-Studio/openhw-campus-box/releases/download/v1.0.1/openhw-campus-box-win-x64.zip) (portable bundle with `openhw-campus-cli.exe`)
  - [`openhw-campus-cli.exe`](https://github.com/OpenHW-Studio/openhw-campus-box/releases/download/v1.0.1/openhw-campus-cli.exe) (standalone Windows CLI)
  - [`openhw-campus-cli-linux-x64`](https://github.com/OpenHW-Studio/openhw-campus-box/releases/download/v1.0.1/openhw-campus-cli-linux-x64) (standalone Linux x64 CLI)

---

## Building `.exe` & Binary Releases

- **Locally (Node 20 SEA):**
  ```bash
  npm run build:exe -- --dry-run          # preview bundle & SEA config
  node scripts/build-exe.mjs --target win-x64   # requires esbuild + postject
  ```
- **GitHub Actions (`.github/workflows/release-exe.yml`):**
  - Triggers on `v*` tags or `workflow_dispatch`.
  - Runs `npm test` + `bash -n install-campus.sh`, builds `openhw-campus-cli.exe`, `openhw-campus-box-win-x64.zip`, `openhw-campus-box-setup.exe` (Inno Setup), and `openhw-campus-cli-linux-x64`, and publishes them to GitHub Releases.

---

## Hardware Requirements

| Tier | Recommended Hardware | Concurrent Students | Notes |
| --- | --- | --- | --- |
| **Compact / Pi** | Raspberry Pi 5 (8 GB RAM) + NVMe/SSD | 15–25 | Use `COMPILE_JOBS=2`; avoid SD cards for heavy compile workloads |
| **Standard Lab** | x86_64 Mini-PC (Intel N100 / i3, 8–16 GB RAM, 128 GB+ SSD) | 30–60 | Fast `ccache` warmups and smooth multi-board compiles |

---

## Syncing & Auto-Heartbeat (`heartbeat.mjs` & `sync-to-cloud.mjs`)

- **Auto-Heartbeat (`heartbeat.mjs`, dry-run safe by default):**
  ```bash
  node heartbeat.mjs --dry-run
  node heartbeat.mjs --apply --once
  # Or run via Docker Compose profile: docker compose --profile heartbeat up -d
  ```
  Reports `{ lanServerUrl, campusBoxId, campusJoinCode }` to `${CAMPUS_CLOUD_URL}/api/campus/heartbeat` (non-fatal when offline).

- **Batch Grade/Submission Sync (`sync-to-cloud.mjs`, dry-run safe by default):**

`sync-to-cloud.mjs` is **dry-run safe by default**:

```bash
# Preview pending records and batch count (no network writes)
node sync-to-cloud.mjs --input ./data/campus-sync-queue.json

# Actually push batches to OpenHW Cloud
node sync-to-cloud.mjs --input ./data/campus-sync-queue.json \
  --cloud-url https://openhw-studio.fossee.in \
  --token "$CAMPUS_SYNC_TOKEN" \
  --apply
```

Successfully synced record IDs are persisted atomically in `campus-sync-state.json` so re-runs are idempotent.

---

## Testing & Security Checks

```bash
npm test
npm run scan:secrets
```
