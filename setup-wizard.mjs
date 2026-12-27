#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { generateQrMatrix, renderQrSvg, renderQrTerminal } from './qr.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const VIRTUAL_IFACE_RE = /^(lo|docker\d*|br-[a-z0-9]+|veth[a-z0-9]+|virbr\d*|vboxnet\d*|vmnet\d*|tun\d*|tap\d*|tailscale\d*|wg\d*)$/i;
export const VALID_TLS_MODES = new Set(['http', 'internal', 'dns01']);

export function generateJoinCode() {
  return String(crypto.randomInt(100000, 1000000));
}

export function normalizeTlsMode(mode) {
  const clean = String(mode || 'internal').trim().toLowerCase();
  return VALID_TLS_MODES.has(clean) ? clean : 'internal';
}

export function isPrivateIpv4(ip) {
  if (typeof ip !== 'string') return false;
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

/**
 * Return sorted candidate LAN IPv4 entries `{ iface, address, private, virtual }`.
 */
export function detectLanIps(interfaces = os.networkInterfaces()) {
  const candidates = [];
  for (const [iface, addrs] of Object.entries(interfaces || {})) {
    if (!Array.isArray(addrs)) continue;
    for (const info of addrs) {
      const family = typeof info.family === 'string' ? info.family : (info.family === 4 ? 'IPv4' : 'IPv6');
      if (family !== 'IPv4' || info.internal || !info.address) continue;
      if (info.address.startsWith('169.254.')) continue; // link-local
      candidates.push({
        iface,
        address: info.address,
        private: isPrivateIpv4(info.address),
        virtual: VIRTUAL_IFACE_RE.test(iface),
      });
    }
  }

  candidates.sort((a, b) => {
    if (a.virtual !== b.virtual) return a.virtual ? 1 : -1;
    if (a.private !== b.private) return a.private ? -1 : 1;
    return a.iface.localeCompare(b.iface);
  });

  return candidates;
}

/**
 * Pick the best LAN IPv4 address, falling back to 127.0.0.1 if none found.
 */
export function pickPrimaryLanIp(interfaces = os.networkInterfaces()) {
  const list = detectLanIps(interfaces);
  return list[0]?.address || '127.0.0.1';
}

export function generateSessionSecret(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

export function generateDemoKeyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return { publicKey, privateKey };
}

export function escapeEnvMultiline(value) {
  return String(value ?? '')
    .trim()
    .replace(/\r\n/g, '\n')
    .replace(/\n/g, '\\n');
}

export function formatEnvLine(key, value) {
  const str = String(value ?? '');
  if (str === '') return `${key}=`;
  if (/[\s#"']/.test(str) || str.includes('\\n')) {
    const escaped = str.replace(/"/g, '\\"');
    return `${key}="${escaped}"`;
  }
  return `${key}=${str}`;
}

export function formatJoinUrls({
  lanIp,
  backendPort = 5000,
  hostname = 'openhw.local',
  tlsMode = 'internal',
  domain = '',
  frontendUrl = '',
} = {}) {
  const cleanIp = String(lanIp || '127.0.0.1').trim();
  const cleanHost = String(hostname || 'openhw.local').trim();
  const mode = normalizeTlsMode(tlsMode);
  const backendOrigin = `http://${cleanIp}:${backendPort}`;
  const mdnsOrigin = mode === 'dns01' && domain
    ? `https://${String(domain).trim()}`
    : (mode === 'http' ? `http://${cleanHost}` : `https://${cleanHost}`);
  const baseApp = frontendUrl ? String(frontendUrl).replace(/\/+$/, '') : backendOrigin;
  const studentJoinUrl = `${baseApp}?campus=${encodeURIComponent(backendOrigin)}`;
  const mdnsJoinUrl = `${mdnsOrigin}?campus=${encodeURIComponent(mdnsOrigin)}`;
  return {
    backendOrigin,
    mdnsOrigin,
    studentJoinUrl,
    mdnsJoinUrl,
    tlsMode: mode,
  };
}

/**
 * Generate Caddyfile contents for the chosen CAMPUS_TLS_MODE (http | internal | dns01).
 */
export function buildCaddyfile({
  tlsMode = 'internal',
  hostname = 'openhw.local',
  domain = 'school-1.campus.openhw.in',
} = {}) {
  const mode = normalizeTlsMode(tlsMode);
  const proxyHandlers = `
\thandle /api/* {
\t\treverse_proxy backend:5000
\t}

\thandle /auth/* {
\t\treverse_proxy backend:5000
\t}

\thandle /socket.io/* {
\t\treverse_proxy backend:5000
\t}

\thandle_path /gw/* {
\t\treverse_proxy openhw-gw:5030
\t}

\thandle {
\t\troot * /srv/frontend
\t\ttry_files {path} /index.html
\t\tfile_server
\t}`;

  const certHandler = `
\thandle /campus-root.crt {
\t\theader Content-Disposition "attachment; filename=\\"openhw-campus-root.crt\\""
\t\theader Content-Type "application/x-x509-ca-cert"
\t\troot * /data/caddy/pki/authorities/local
\t\trewrite * /root.crt
\t\tfile_server
\t}`;

  if (mode === 'http') {
    return `# OpenHW Campus Box — Plain HTTP LAN Mode (zero cert warnings)
:80 {
\tencode zstd gzip
${proxyHandlers}
}
`;
  }

  if (mode === 'dns01') {
    const cleanDomain = String(domain || 'school-1.campus.openhw.in').trim();
    return `# OpenHW Campus Box — Let's Encrypt DNS-01 Mode (zero-warning TLS on LAN)
# Replace <dns-provider> (e.g. cloudflare, route53) in a custom Caddy build and set CAMPUS_DNS_API_TOKEN.
${cleanDomain} {
\tencode zstd gzip
\ttls {
\t\tdns cloudflare {env.CAMPUS_DNS_API_TOKEN}
\t}
${proxyHandlers}
}

:80 {
\tencode zstd gzip
${proxyHandlers}
}
`;
  }

  const cleanHost = String(hostname || 'openhw.local').trim();
  return `# OpenHW Campus Box — Internal LAN HTTPS + Cert Download (/campus-root.crt)
${cleanHost}, openhw-campus.local {
\ttls internal
\tencode zstd gzip
${certHandler}
${proxyHandlers}
}

:80 {
\tencode zstd gzip
${certHandler}
${proxyHandlers}
}
`;
}

/**
 * Build the complete .env file content for Campus Box.
 */
export function buildCampusEnv({
  lanIp = '127.0.0.1',
  hostname = 'openhw.local',
  serverId = 'school-lan-1',
  joinCode = generateJoinCode(),
  tlsMode = 'internal',
  domain = '',
  pairingCode = '',
  publicKey = '',
  jwksUrl = '',
  cloudUrl = 'https://openhw-studio.fossee.in',
  demoMode = false,
  sessionSecret = generateSessionSecret(),
  backendPort = 5000,
  gatewayPort = 5030,
  frontendDist = '../OpenHW-studio-frontend/dist',
} = {}) {
  const normalizedTls = normalizeTlsMode(tlsMode);
  let effectivePublicKey = publicKey ? escapeEnvMultiline(publicKey) : '';
  let effectiveJwksUrl = jwksUrl ? String(jwksUrl).trim() : '';

  if (demoMode && !effectivePublicKey && !effectiveJwksUrl) {
    const demoPair = generateDemoKeyPair();
    effectivePublicKey = escapeEnvMultiline(demoPair.publicKey);
  }

  const primaryFrontend = normalizedTls === 'dns01' && domain
    ? `https://${String(domain).trim()}`
    : (normalizedTls === 'http' ? `http://${hostname}` : `https://${hostname}`);

  const allowedOrigins = [
    `https://${hostname}`,
    `http://${hostname}`,
    'https://openhw-campus.local',
    domain ? `https://${String(domain).trim()}` : '',
    `http://${lanIp}`,
    `http://${lanIp}:${backendPort}`,
    cloudUrl,
    'http://localhost:5173',
  ]
    .filter(Boolean)
    .join(',');

  const lines = [
    '# Generated by OpenHW Campus Box setup-wizard.mjs',
    `# Created: ${new Date().toISOString()}`,
    '',
    formatEnvLine('CAMPUS_MODE', 'true'),
    formatEnvLine('CAMPUS_DEMO_MODE', demoMode ? 'true' : 'false'),
    formatEnvLine('CAMPUS_SERVER_ID', serverId),
    formatEnvLine('CAMPUS_JOIN_CODE', joinCode),
    formatEnvLine('CAMPUS_HOSTNAME', hostname),
    formatEnvLine('CAMPUS_LAN_IP', lanIp),
    formatEnvLine('CAMPUS_TLS_MODE', normalizedTls),
    formatEnvLine('CAMPUS_DOMAIN', domain),
    formatEnvLine('CAMPUS_PAIRING_CODE', pairingCode),
    '',
    formatEnvLine('CAMPUS_CLOUD_PUBLIC_KEY', effectivePublicKey),
    formatEnvLine('CAMPUS_JWKS_URL', effectiveJwksUrl),
    formatEnvLine('CAMPUS_JWT_ISSUER', ''),
    formatEnvLine('CAMPUS_JWT_AUDIENCE', ''),
    formatEnvLine('CAMPUS_JWKS_TTL_MS', '21600000'),
    '',
    formatEnvLine('SESSION_SECRET', sessionSecret),
    formatEnvLine('JWT_SECRET', ''),
    '',
    formatEnvLine('CAMPUS_BACKEND_PORT', String(backendPort)),
    formatEnvLine('CAMPUS_GATEWAY_PORT', String(gatewayPort)),
    formatEnvLine('CAMPUS_HTTP_PORT', '80'),
    formatEnvLine('CAMPUS_HTTPS_PORT', '443'),
    formatEnvLine('CAMPUS_FRONTEND_DIST', frontendDist),
    formatEnvLine('FRONTEND_URL', primaryFrontend),
    formatEnvLine('ALLOWED_ORIGINS', allowedOrigins),
    '',
    formatEnvLine('CCACHE_MAXSIZE', '2G'),
    formatEnvLine('COMPILE_JOBS', '2'),
    '',
    formatEnvLine('CAMPUS_CLOUD_URL', cloudUrl),
    formatEnvLine('CAMPUS_SYNC_TOKEN', ''),
    '',
  ];

  return lines.join('\n');
}

/**
 * Safely write .env with 0o600 permissions and optional timestamped backup.
 */
export function writeEnvFileSafe(envPath, content, { force = false, backup = true } = {}) {
  const resolved = path.resolve(envPath);
  const exists = fs.existsSync(resolved);
  let backupPath = null;

  if (exists && !force) {
    throw new Error(`Refusing to overwrite existing ${resolved} without force=true`);
  }

  if (exists && backup) {
    backupPath = `${resolved}.bak.${Date.now()}`;
    fs.copyFileSync(resolved, backupPath);
  }

  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, content, { encoding: 'utf8', mode: 0o600 });
  try {
    fs.chmodSync(resolved, 0o600);
  } catch {
    // Windows / non-POSIX filesystems ignore chmod
  }

  return { path: resolved, backupPath };
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Generate a self-contained HTML projector card for classroom display.
 */
export function buildProjectorHtml({
  studentJoinUrl,
  mdnsJoinUrl,
  backendOrigin,
  mdnsOrigin,
  serverId = 'school-lan-1',
  joinCode = '000000',
  tlsMode = 'internal',
  demoMode = false,
  qrSvg,
}) {
  const svg = qrSvg || renderQrSvg(generateQrMatrix(studentJoinUrl), { moduleSize: 7 });
  const badge = demoMode ? 'OFFLINE DEMO MODE' : 'HYBRID CLOUD-AUTH LAN';
  const mode = normalizeTlsMode(tlsMode);
  const certSection = mode === 'internal'
    ? `<div class="url-box">
        <div class="url-label">School HTTPS Certificate (One-Time Trust)</div>
        <div class="url-val"><a href="${escapeHtml(mdnsOrigin)}/campus-root.crt" style="color:var(--accent)">Download School Certificate (root.crt)</a></div>
        <div style="font-size:12px;color:var(--muted);margin-top:4px;">Or use plain HTTP: <code>${escapeHtml(backendOrigin)}</code></div>
      </div>`
    : (mode === 'http'
      ? `<div class="url-box"><div class="url-label">Transport Mode</div><div class="url-val" style="font-size:15px;">Plain HTTP LAN Mode (zero certificate warnings)</div></div>`
      : `<div class="url-box"><div class="url-label">Transport Mode</div><div class="url-val" style="font-size:15px;">Verified HTTPS (Let's Encrypt DNS-01)</div></div>`);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>OpenHW Campus Box — Classroom Join Card</title>
  <style>
    :root {
      --bg: #0b1220;
      --card: #111a2e;
      --text: #f8fafc;
      --muted: #94a3b8;
      --accent: #38bdf8;
      --border: #1e293b;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      background: radial-gradient(circle at top, #172554, var(--bg) 60%);
      color: var(--text);
      font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      padding: 24px;
    }
    .card {
      max-width: 820px;
      width: 100%;
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 20px;
      padding: 36px;
      display: grid;
      grid-template-columns: 1fr auto;
      gap: 32px;
      align-items: center;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
    }
    .badge {
      display: inline-block;
      padding: 6px 12px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.06em;
      background: rgba(56, 189, 248, 0.15);
      color: var(--accent);
      margin-bottom: 14px;
    }
    h1 {
      margin: 0 0 10px;
      font-size: 32px;
      line-height: 1.15;
    }
    p {
      margin: 0 0 18px;
      color: var(--muted);
      font-size: 16px;
      line-height: 1.5;
    }
    .url-box {
      background: #0f172a;
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 14px 16px;
      margin-bottom: 12px;
    }
    .url-label {
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: var(--muted);
      margin-bottom: 4px;
    }
    .url-val {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 18px;
      color: var(--accent);
      word-break: break-all;
    }
    .qr-wrap {
      background: #ffffff;
      padding: 16px;
      border-radius: 16px;
      text-align: center;
    }
    .qr-caption {
      color: #0f172a;
      font-size: 12px;
      font-weight: 600;
      margin-top: 8px;
    }
    @media (max-width: 720px) {
      .card { grid-template-columns: 1fr; text-align: center; }
      .qr-wrap { justify-self: center; }
    }
  </style>
</head>
<body>
  <main class="card">
    <section>
      <span class="badge">${escapeHtml(badge)} · ${escapeHtml(serverId)}</span>
      <h1>Join OpenHW Studio</h1>
      <p>Connect to the classroom Wi-Fi, then scan the QR code, enter the 6-digit School Code, or open an address below.</p>
      <div class="url-box">
        <div class="url-label">6-Digit School Join Code</div>
        <div class="url-val" style="font-size:28px;font-weight:800;letter-spacing:0.18em;">${escapeHtml(joinCode)}</div>
      </div>
      <div class="url-box">
        <div class="url-label">Recommended (mDNS / LAN)</div>
        <div class="url-val">${escapeHtml(mdnsOrigin)}</div>
      </div>
      <div class="url-box">
        <div class="url-label">Direct LAN IP Join URL</div>
        <div class="url-val">${escapeHtml(studentJoinUrl)}</div>
      </div>
      ${certSection}
      <p style="font-size:13px; margin-bottom:0;">mDNS Link: <code>${escapeHtml(mdnsJoinUrl)}</code></p>
    </section>
    <aside class="qr-wrap">
      ${svg}
      <div class="qr-caption">Scan to open on LAN</div>
    </aside>
  </main>
</body>
</html>
`;
}

export function parseWizardArgs(argv = []) {
  const args = {
    nonInteractive: false,
    demo: false,
    yes: false,
    lanIp: '',
    hostname: 'openhw.local',
    serverId: 'school-lan-1',
    joinCode: '',
    tlsMode: 'internal',
    domain: '',
    pairingCode: '',
    publicKey: '',
    jwksUrl: '',
    cloudUrl: 'https://openhw-studio.fossee.in',
    envOut: path.join(__dirname, '.env'),
    htmlOut: path.join(__dirname, 'projector-join.html'),
    caddyOut: '',
    backendPort: 5000,
    gatewayPort: 5030,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const next = () => argv[++i] ?? '';
    switch (flag) {
      case '--non-interactive': args.nonInteractive = true; break;
      case '--demo': args.demo = true; break;
      case '--yes':
      case '-y':
      case '--force': args.yes = true; break;
      case '--lan-ip': args.lanIp = next(); break;
      case '--hostname': args.hostname = next(); break;
      case '--server-id': args.serverId = next(); break;
      case '--join-code': args.joinCode = next(); break;
      case '--tls-mode': args.tlsMode = normalizeTlsMode(next()); break;
      case '--domain': args.domain = next(); break;
      case '--pairing-code': args.pairingCode = next(); break;
      case '--public-key': args.publicKey = next(); break;
      case '--jwks-url': args.jwksUrl = next(); break;
      case '--cloud-url': args.cloudUrl = next(); break;
      case '--env-out': args.envOut = next(); break;
      case '--html-out': args.htmlOut = next(); break;
      case '--caddy-out': args.caddyOut = next(); break;
      case '--backend-port': args.backendPort = Number(next()) || 5000; break;
      case '--gateway-port': args.gatewayPort = Number(next()) || 5030; break;
      default: break;
    }
  }
  return args;
}

export async function runWizard(argv = process.argv.slice(2)) {
  const opts = parseWizardArgs(argv);
  const detectedIp = pickPrimaryLanIp();

  if (!opts.nonInteractive) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    try {
      console.log('\n=== OpenHW Campus Box Setup Wizard ===\n');
      const ipAnswer = await rl.question(`LAN IP address [${opts.lanIp || detectedIp}]: `);
      opts.lanIp = ipAnswer.trim() || opts.lanIp || detectedIp;

      const idAnswer = await rl.question(`Campus Server ID [${opts.serverId}]: `);
      opts.serverId = idAnswer.trim() || opts.serverId;

      const hostAnswer = await rl.question(`mDNS Hostname [${opts.hostname}]: `);
      opts.hostname = hostAnswer.trim() || opts.hostname;

      const modeAnswer = await rl.question(
        'Enter Pairing Code, Cloud Public Key / JWKS URL, or press Enter for Offline Demo Mode: '
      );
      const trimmed = modeAnswer.trim();
      if (!trimmed) {
        opts.demo = true;
      } else if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
        opts.jwksUrl = trimmed;
      } else if (trimmed.includes('BEGIN PUBLIC KEY') || trimmed.startsWith('{')) {
        opts.publicKey = trimmed;
      } else {
        opts.pairingCode = trimmed;
        const keyAnswer = await rl.question(
          'Paste Cloud Public Key PEM (or JWKS URL, or Enter for demo keypair): '
        );
        const keyTrimmed = keyAnswer.trim();
        if (!keyTrimmed) opts.demo = true;
        else if (keyTrimmed.startsWith('http')) opts.jwksUrl = keyTrimmed;
        else opts.publicKey = keyTrimmed;
      }

      if (fs.existsSync(opts.envOut) && !opts.yes) {
        const ow = await rl.question(`${opts.envOut} already exists. Overwrite (backup will be saved)? [y/N]: `);
        opts.yes = /^y(es)?$/i.test(ow.trim());
        if (!opts.yes) {
          console.log('Aborted without modifying .env.');
          return null;
        }
      } else {
        opts.yes = true;
      }
    } finally {
      rl.close();
    }
  } else {
    opts.lanIp = opts.lanIp || detectedIp;
    if (!opts.publicKey && !opts.jwksUrl) {
      opts.demo = true;
    }
  }

  const joinCode = opts.joinCode || generateJoinCode();
  const tlsMode = normalizeTlsMode(opts.tlsMode);

  const envContent = buildCampusEnv({
    lanIp: opts.lanIp,
    hostname: opts.hostname,
    serverId: opts.serverId,
    joinCode,
    tlsMode,
    domain: opts.domain,
    pairingCode: opts.pairingCode,
    publicKey: opts.publicKey,
    jwksUrl: opts.jwksUrl,
    cloudUrl: opts.cloudUrl,
    demoMode: opts.demo,
    backendPort: opts.backendPort,
    gatewayPort: opts.gatewayPort,
  });

  const writeRes = writeEnvFileSafe(opts.envOut, envContent, { force: opts.yes, backup: true });
  const urls = formatJoinUrls({
    lanIp: opts.lanIp,
    backendPort: opts.backendPort,
    hostname: opts.hostname,
    tlsMode,
    domain: opts.domain,
  });

  if (opts.caddyOut) {
    const caddyContent = buildCaddyfile({
      tlsMode,
      hostname: opts.hostname,
      domain: opts.domain,
    });
    fs.mkdirSync(path.dirname(path.resolve(opts.caddyOut)), { recursive: true });
    fs.writeFileSync(opts.caddyOut, caddyContent, 'utf8');
  }

  const qrMatrix = generateQrMatrix(urls.studentJoinUrl);
  const qrTerminal = renderQrTerminal(qrMatrix);
  const qrSvg = renderQrSvg(qrMatrix, { moduleSize: 7 });

  const html = buildProjectorHtml({
    ...urls,
    serverId: opts.serverId,
    joinCode,
    tlsMode,
    demoMode: opts.demo,
    qrSvg,
  });
  fs.mkdirSync(path.dirname(path.resolve(opts.htmlOut)), { recursive: true });
  fs.writeFileSync(opts.htmlOut, html, 'utf8');

  console.log(`\nWrote ${writeRes.path}${writeRes.backupPath ? ` (backup: ${writeRes.backupPath})` : ''}`);
  console.log(`Wrote projector card: ${path.resolve(opts.htmlOut)}`);
  console.log(`6-Digit School Join Code: ${joinCode}`);
  console.log('\nStudent Join URLs:');
  console.log(`  mDNS (${tlsMode}) : ${urls.mdnsOrigin}`);
  console.log(`  Direct LAN        : ${urls.studentJoinUrl}`);
  console.log('\nScan QR to join over Wi-Fi:\n');
  console.log(qrTerminal);
  console.log('');

  return {
    envPath: writeRes.path,
    htmlPath: path.resolve(opts.htmlOut),
    joinCode,
    tlsMode,
    urls,
    demo: opts.demo,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runWizard().catch((err) => {
    console.error(`[setup-wizard] ${err.message}`);
    process.exit(1);
  });
}
