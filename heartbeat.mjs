#!/usr/bin/env node
/**
 * OpenHW Campus Box — Auto-Heartbeat utility.
 *
 * Detects the machine's primary LAN IP, builds `lanServerUrl`, and POSTs
 * `{ lanServerUrl, campusBoxId, campusJoinCode }` to `${CLOUD_URL}/api/campus/heartbeat`.
 * Safe by default (`--dry-run` unless `--apply` is passed) and non-fatal when offline.
 */
import { pathToFileURL } from 'node:url';
import { pickPrimaryLanIp } from './setup-wizard.mjs';

const DEFAULT_TIMEOUT_MS = 5000;
const DEFAULT_INTERVAL_MS = 5 * 60 * 1000;

export function parseHeartbeatArgs(argv = []) {
  const args = {
    cloudUrl: (process.env.CAMPUS_CLOUD_URL || 'https://openhw-studio.fossee.in').replace(/\/+$/, ''),
    token: process.env.CAMPUS_SYNC_TOKEN || '',
    campusBoxId: process.env.CAMPUS_SERVER_ID || 'school-lan-1',
    campusJoinCode: process.env.CAMPUS_JOIN_CODE || '',
    lanIp: process.env.CAMPUS_LAN_IP || '',
    tlsMode: (process.env.CAMPUS_TLS_MODE || 'internal').toLowerCase(),
    domain: process.env.CAMPUS_DOMAIN || '',
    port: Number(process.env.CAMPUS_BACKEND_PORT) || 5000,
    dryRun: true,
    once: true,
    intervalMs: DEFAULT_INTERVAL_MS,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const next = () => argv[++i] ?? '';
    switch (flag) {
      case '--cloud-url': args.cloudUrl = next().replace(/\/+$/, ''); break;
      case '--token': args.token = next(); break;
      case '--box-id':
      case '--server-id': args.campusBoxId = next(); break;
      case '--join-code': args.campusJoinCode = next(); break;
      case '--lan-ip': args.lanIp = next(); break;
      case '--tls-mode': args.tlsMode = next().toLowerCase(); break;
      case '--domain': args.domain = next(); break;
      case '--port': args.port = Number(next()) || 5000; break;
      case '--apply': args.dryRun = false; break;
      case '--dry-run': args.dryRun = true; break;
      case '--once': args.once = true; break;
      case '--interval': {
        const sec = Number(next());
        if (Number.isFinite(sec) && sec > 0) {
          args.intervalMs = Math.floor(sec * 1000);
          args.once = false;
        }
        break;
      }
      default: break;
    }
  }
  return args;
}

export function buildLanServerUrl({
  lanIp,
  port = 5000,
  tlsMode = 'internal',
  domain = '',
} = {}) {
  if (tlsMode === 'dns01' && domain) {
    return `https://${String(domain).trim()}`;
  }
  const ip = String(lanIp || pickPrimaryLanIp()).trim();
  if (tlsMode === 'http') {
    return port === 80 ? `http://${ip}` : `http://${ip}:${port}`;
  }
  return `http://${ip}:${port}`;
}

export async function sendHeartbeat(options = {}) {
  const {
    cloudUrl = 'https://openhw-studio.fossee.in',
    token = '',
    campusBoxId = 'school-lan-1',
    campusJoinCode = '',
    lanIp = '',
    tlsMode = 'internal',
    domain = '',
    port = 5000,
    dryRun = true,
    fetchImpl = globalThis.fetch,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  } = options;

  const resolvedIp = lanIp || pickPrimaryLanIp();
  const lanServerUrl = buildLanServerUrl({ lanIp: resolvedIp, port, tlsMode, domain });
  const payload = {
    lanServerUrl,
    campusBoxId,
    campusJoinCode: campusJoinCode || undefined,
  };

  if (dryRun) {
    return { ok: true, dryRun: true, offline: false, payload };
  }

  if (typeof fetchImpl !== 'function') {
    return { ok: false, dryRun: false, offline: true, error: 'fetch unavailable', payload };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = {
      'Content-Type': 'application/json',
      'X-Campus-Server-Id': campusBoxId,
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const res = await fetchImpl(`${cloudUrl.replace(/\/+$/, '')}/api/campus/heartbeat`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!res.ok) {
      return {
        ok: false,
        dryRun: false,
        offline: false,
        status: res.status,
        error: `HTTP ${res.status}`,
        payload,
      };
    }

    return { ok: true, dryRun: false, offline: false, status: res.status, payload };
  } catch (err) {
    // Non-fatal when offline: campus box continues serving LAN students.
    return { ok: false, dryRun: false, offline: true, error: err.message, payload };
  } finally {
    clearTimeout(timer);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const opts = parseHeartbeatArgs(process.argv.slice(2));
  const runOnce = async () => {
    const res = await sendHeartbeat(opts);
    console.log(JSON.stringify(res));
  };
  runOnce().then(() => {
    if (!opts.once) {
      setInterval(() => {
        runOnce().catch(() => {});
      }, opts.intervalMs);
    }
  });
}
