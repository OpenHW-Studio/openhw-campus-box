# OpenHW Campus Box — Step-by-Step Instructions

This guide walks teachers, lab coordinators, and school IT staff through setting up **OpenHW Campus Box** on a local classroom network, onboarding students, syncing grades back to OpenHW Cloud, and building standalone `.exe` releases.

---

## Step 1: Hardware & Prerequisites

### Recommended Hardware
- **Small Classroom (15–25 students):** Raspberry Pi 5 (8 GB RAM) with an NVMe/USB SSD (avoid microSD cards for heavy Arduino/ESP32/Pico compiles).
- **Full Lab (30–60 students):** x86_64 Mini-PC (Intel N100 or Core i3+, 8–16 GB RAM, 128 GB+ SSD).
- **Windows Teacher Laptop:** Windows 10/11 (64-bit) with 8+ GB RAM.

### Software Prerequisites
- **Node.js 18+** (Node 20 LTS recommended).
- **Docker Engine + Docker Compose v2** *(recommended for Option A & full multi-container stack)*, or **Native Node Mode** *(automatic fallback when Docker is unavailable)*.
- **Git** *(only needed if `openhw-studio-backend` is not already present next to `openhw-campus-box`)*.

### Linking `openhw-studio-backend`
`openhw-campus-box` is a standalone repository that builds and runs `openhw-studio-backend` without duplicating its code:
1. By default, place `openhw-campus-box/` as a sibling folder next to `openhw-studio-backend/`, `openhw-unified-gateway/`, and `OpenHW-studio-frontend/`:
   ```text
   simulator/
   ├── openhw-campus-box/
   ├── openhw-studio-backend/
   ├── openhw-unified-gateway/
   └── OpenHW-studio-frontend/
   ```
2. Override paths in `.env` if your layout differs:
   - `CAMPUS_WORKSPACE_ROOT=..`
   - `BACKEND_REPO_DIR=../openhw-studio-backend`
   - `BACKEND_GIT_URL=https://github.com/OpenHW-Studio/openhw-studio-backend.git`
   - `GATEWAY_REPO_DIR=../openhw-unified-gateway`
   - `CAMPUS_FRONTEND_DIST=../OpenHW-studio-frontend/dist`
3. If `BACKEND_REPO_DIR` is missing when running `install-campus.sh` or `install-campus.ps1`, the installer automatically clones `BACKEND_GIT_URL`.

---

## Step 2: Server Setup & Installation

### Option A — Docker Compose (1-Command Lab Server)
1. Open a terminal in `openhw-campus-box/`:
   ```bash
   cd openhw-campus-box
   ```
2. Run the setup wizard to generate `.env` and `projector-join.html`:
   ```bash
   node setup-wizard.mjs
   ```
3. Start all services (`mongodb`, `backend`, `compiler-worker`, `openhw-gw`, `caddy`):
   ```bash
   docker compose up -d
   ```
4. If the host OS does not already run `avahi-daemon`, enable the mDNS container:
   ```bash
   docker compose --profile mdns up -d
   ```

### Option B — Guided Installer (`install-campus.sh` / `install-campus.ps1` / `.exe`)
- **Ubuntu / Debian / Raspberry Pi OS / macOS:**
  ```bash
  cd openhw-campus-box
  ./install-campus.sh
  ```
  On Linux, the script offers to install `avahi-daemon` (for `openhw.local`) and `systemd/openhw-campus.service` so the server auto-starts on boot.
- **Windows PowerShell:**
  ```powershell
  cd openhw-campus-box
  .\install-campus.ps1
  ```
- **Windows `.exe` Installer (live [`v1.0.1` release](https://github.com/OpenHW-Studio/openhw-campus-box/releases/tag/v1.0.1)):**
  1. Download [`openhw-campus-box-setup.exe`](https://github.com/OpenHW-Studio/openhw-campus-box/releases/download/v1.0.1/openhw-campus-box-setup.exe) from GitHub Releases and run it.
  2. Follow the wizard; at the final step, check **Run OpenHW Campus Box Guided Setup** to launch `install-campus.ps1`.
  3. Alternatively, extract [`openhw-campus-box-win-x64.zip`](https://github.com/OpenHW-Studio/openhw-campus-box/releases/download/v1.0.1/openhw-campus-box-win-x64.zip) and run `openhw-campus-cli.exe wizard` (standalone binaries [`openhw-campus-cli.exe`](https://github.com/OpenHW-Studio/openhw-campus-box/releases/download/v1.0.1/openhw-campus-cli.exe) and [`openhw-campus-cli-linux-x64`](https://github.com/OpenHW-Studio/openhw-campus-box/releases/download/v1.0.1/openhw-campus-cli-linux-x64) are also attached to `v1.0.1`).

---

## Step 3: Running `setup-wizard.mjs`

Run `node setup-wizard.mjs` (interactive) or pass flags for automation:

```bash
node setup-wizard.mjs --non-interactive --demo --yes --lan-ip 192.168.1.50
```

What the wizard configures:
1. **LAN IP Detection:** Automatically scans network interfaces and prefers private RFC1918 IPv4 addresses (`192.168.x.x`, `10.x.x.x`, `172.16-31.x.x`) while ignoring loopback and Docker bridge interfaces (`docker0`, `br-*`, `veth*`).
2. **Pairing / Auth Mode:**
   - **Hybrid Cloud-Auth:** Enter your classroom **Pairing Code** and **Cloud Public Key** (PEM) or **JWKS URL** (`CAMPUS_JWKS_URL`).
   - **Offline Demo Mode (`--demo`):** Press Enter at the prompt to generate a local Ed25519 keypair and set `CAMPUS_DEMO_MODE=true` for immediate offline testing.
3. **Safe `.env` Generation:** Generates a random `SESSION_SECRET`, escapes multiline PEM keys (`\n`), backs up any existing `.env` to `.env.bak.<timestamp>`, and sets `0600` file permissions.
4. **mDNS, TLS Modes (`CAMPUS_TLS_MODE`), & Ports:**
   - `http`: Plain HTTP LAN mode (zero cert warnings on Chromebooks/Android/iPads).
   - `internal` *(default)*: Local HTTPS (`https://openhw.local`) + exposes `/campus-root.crt` ("Download School Certificate (`root.crt`)") in `projector-join.html`.
   - `dns01`: Real Let's Encrypt wildcard/domain TLS (`CAMPUS_DOMAIN=<school-id>.campus.openhw.in`) for zero-warning HTTPS on private LAN IPs.
   - `CAMPUS_JOIN_CODE`: 6-digit school join code auto-generated in `.env` and shown on `projector-join.html`.
   - Ports: `80`/`443` (Caddy), `5000` (Backend), `5001` (Compiler Worker), `5030` (Gateway).

---

## Step 4: Student & Child Onboarding

1. Open **`projector-join.html`** (generated by `setup-wizard.mjs`) on the classroom projector or teacher screen.
2. Students connect their laptops/tablets to the **classroom Wi-Fi**, then either:
   - **Scan the QR code** on `projector-join.html`, or
   - Enter the **6-Digit School Join Code** (`CAMPUS_JOIN_CODE`) in the OpenHW Studio Campus connection dialog, or
   - Open **`https://openhw.local`**, or
   - Open the direct LAN IP join URL **`http://<LAN_IP>:5000?campus=http://<LAN_IP>:5000`**.
   - If using `CAMPUS_TLS_MODE=internal`, students/IT can click **Download School Certificate (`root.crt`)** on `projector-join.html` (served at `/campus-root.crt`) for one-time trust.
3. **Automatic Server Selection & Fallback:**
   - When a student opens `?campus=<url>`, the frontend saves the URL in `localStorage` under `openhw_campus_server_url`.
   - At school, the browser probes `<campus_url>/api/health` (1500 ms timeout) and routes API/compile traffic to the local Campus Box.
   - At home (off the school LAN), the 1500 ms probe times out and the frontend automatically falls back to **OpenHW Cloud**.
4. **Offline Recovery Screen:**
   - If the Campus Box goes offline mid-class, students see the **School Server Offline** screen (`campus-offline.html` / `CampusOfflineBanner`) with three one-click choices: **Retry School Server**, **Connect to OpenHW Cloud**, or **Work Offline (Simulator Only)**.

---

## Step 5: Auto-Heartbeat & Syncing Grades Back to Cloud

### Auto-Heartbeat (`heartbeat.mjs`)
Keep OpenHW Cloud updated with your Campus Box's current LAN IP and 6-digit join code:
```bash
# Dry-run preview (default)
node heartbeat.mjs --dry-run

# Send one heartbeat or run on a 5-minute interval (non-fatal when offline)
node heartbeat.mjs --apply --once
node heartbeat.mjs --apply --interval 300
```

### Batch Grade/Submission Sync (`sync-to-cloud.mjs`)

When internet connectivity is available, push locally cached grades and submissions to OpenHW Cloud:

1. **Dry-Run Preview (safe default — makes zero network writes):**
   ```bash
   node sync-to-cloud.mjs --input ./data/campus-sync-queue.json
   ```
   Prints `{ dryRun: true, total, skipped, pendingCount, batchCount, syncedCount: 0 }`.
2. **Live Sync (`--apply`):**
   ```bash
   node sync-to-cloud.mjs \
     --input ./data/campus-sync-queue.json \
     --cloud-url https://openhw-studio.fossee.in \
     --token "$CAMPUS_SYNC_TOKEN" \
     --batch-size 25 \
     --apply
   ```
3. **Idempotency:** Successfully uploaded record IDs are saved atomically to `campus-sync-state.json`, so re-running `sync-to-cloud.mjs` skips already-synced records.

---

## Step 6: Building & Releasing `.exe` Installers

### Local Build (`scripts/build-exe.mjs`)
- **Dry-run check (works on Linux/macOS/Windows without extra tools):**
  ```bash
  node scripts/build-exe.mjs --target win-x64 --dry-run
  ```
- **Full Node 20 SEA binary build (requires `esbuild` and `postject`):**
  ```bash
  npm install --no-save esbuild postject
  node scripts/build-exe.mjs --target win-x64
  ```
  Outputs `dist/openhw-campus-cli.exe` (or `dist/openhw-campus-cli-linux-x64` on Linux).

### Automated GitHub Actions Release (`.github/workflows/release-exe.yml`)
- Latest published release: [`v1.0.1`](https://github.com/OpenHW-Studio/openhw-campus-box/releases/tag/v1.0.1) (`openhw-campus-box-setup.exe`, `openhw-campus-box-win-x64.zip`, `openhw-campus-cli.exe`, `openhw-campus-cli-linux-x64`).
- Push a version tag (`git tag v1.0.2 && git push origin v1.0.2`) or trigger **Actions → Release OpenHW Campus Box (.exe & binaries) → Run workflow**.
- The workflow runs `npm test`, builds `openhw-campus-cli.exe`, `openhw-campus-box-win-x64.zip`, `openhw-campus-box-setup.exe` (Inno Setup), and `openhw-campus-cli-linux-x64`, and attaches them to the GitHub Release.
- Optional Windows Authenticode signing runs automatically if `WIN_CERT_PFX` (base64 PFX) and `WIN_CERT_PASSWORD` repository secrets are configured.

---

## Step 7: Troubleshooting

- **`openhw.local` does not resolve on student devices:**
  - Many school Wi-Fi access points enable **AP/client isolation** or block multicast UDP port `5353`. Have students use the direct LAN IP join URL from `projector-join.html`, or add a local DNS `A` record on the school router pointing `openhw.local` to `<LAN_IP>`.
- **Browser shows a self-signed certificate warning on `https://openhw.local`:**
  - Caddy uses `tls internal` for `.local` domains. Either accept the local certificate once in the browser, distribute Caddy's root CA from the `campus_caddy_data` volume via MDM/GPO, or use the plain HTTP fallback (`http://<LAN_IP>`).
- **Port `80` or `443` already in use:**
  - Set `CAMPUS_HTTP_PORT=8080` and `CAMPUS_HTTPS_PORT=8443` in `.env` and run `docker compose up -d`.
- **Service health checks:**
  ```bash
  docker compose ps
  curl http://localhost:5000/api/health
  curl http://localhost:5001/api/health
  docker compose logs -f backend compiler-worker caddy
  ```
