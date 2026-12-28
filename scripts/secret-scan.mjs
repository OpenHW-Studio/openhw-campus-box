#!/usr/bin/env node
/**
 * Lightweight secret scanner for openhw-campus-box.
 * Checks tracked files (via `git ls-files`) for forbidden env/key files and
 * common credential patterns. Exits non-zero if any finding is detected.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const SELF_PATH = 'scripts/secret-scan.mjs';

const FORBIDDEN_FILE_RULES = [
  {
    name: 'env-file',
    test: (rel) => {
      const base = path.posix.basename(rel);
      if (base === '.env.example' || base === '.env.sample' || base === '.env.template') {
        return false;
      }
      return base === '.env' || base.startsWith('.env.');
    },
  },
  {
    name: 'private-key-file',
    test: (rel) => {
      const base = path.posix.basename(rel).toLowerCase();
      return (
        base.endsWith('.pem') ||
        base.endsWith('.key') ||
        base.endsWith('.pfx') ||
        base.endsWith('.p12') ||
        base === 'id_rsa' ||
        base === 'id_ed25519' ||
        base === 'id_ecdsa'
      );
    },
  },
];

const CONTENT_RULES = [
  {
    name: 'private-key-block',
    regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/,
  },
  {
    name: 'aws-access-key',
    regex: /\bAKIA[0-9A-Z]{16}\b/,
  },
  {
    name: 'github-token',
    regex: /\b(?:gh[pousr]_[A-Za-z0-9_]{36,}|github_pat_[A-Za-z0-9_]{22,})\b/,
  },
  {
    name: 'slack-token',
    regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  },
  {
    name: 'google-api-key',
    regex: /\bAIza[0-9A-Za-z_-]{35}\b/,
  },
  {
    name: 'api-sk-token',
    regex: /\bsk-[A-Za-z0-9]{20,}\b/,
  },
  {
    name: 'hardcoded-env-secret',
    regex: /^\s*(?:SESSION_SECRET|CAMPUS_SYNC_TOKEN|WIN_CERT_PASSWORD)\s*=\s*(?!["']?(?:\$\{|\$[A-Z_]|<|replace|change|example|your[_-]|demo|""|''|$))["']?([^\s"'#]{12,})/i,
  },
];

function listFiles(rootDir) {
  try {
    const out = execFileSync('git', ['ls-files', '-z'], {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return out
      .split('\0')
      .filter(Boolean)
      .map((f) => f.replaceAll('\\', '/'));
  } catch {
    const files = [];
    const walk = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === '.git' || entry.name === 'node_modules') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else files.push(path.relative(rootDir, full).replaceAll('\\', '/'));
      }
    };
    walk(rootDir);
    return files;
  }
}

function redact(value) {
  if (value.length <= 8) return '***';
  return `${value.slice(0, 4)}...${value.slice(-2)}`;
}

const rootDir = process.cwd();
const files = listFiles(rootDir);
const findings = [];
let scanned = 0;

for (const rel of files) {
  if (rel === SELF_PATH) continue;

  for (const rule of FORBIDDEN_FILE_RULES) {
    if (rule.test(rel)) {
      findings.push({ file: rel, line: 0, rule: rule.name, detail: 'forbidden committed file' });
    }
  }

  const abs = path.join(rootDir, rel);
  if (!existsSync(abs)) continue;
  const st = statSync(abs);
  if (!st.isFile() || st.size > 2 * 1024 * 1024) continue;

  const buf = readFileSync(abs);
  if (buf.includes(0)) continue; // skip binary files

  scanned += 1;
  const lines = buf.toString('utf8').split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    for (const rule of CONTENT_RULES) {
      const m = rule.regex.exec(line);
      if (m) {
        findings.push({
          file: rel,
          line: i + 1,
          rule: rule.name,
          detail: redact(m[1] ?? m[0]),
        });
      }
    }
  }
}

if (findings.length > 0) {
  console.error(`secret-scan: FAILED (${findings.length} finding(s) across ${scanned} file(s))`);
  for (const f of findings) {
    const loc = f.line > 0 ? `${f.file}:${f.line}` : f.file;
    console.error(`  [${f.rule}] ${loc} (${f.detail})`);
  }
  process.exit(1);
}

console.log(`secret-scan: OK (${scanned} file(s) scanned, 0 findings)`);
