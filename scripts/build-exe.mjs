#!/usr/bin/env node
/**
 * Build standalone Node.js Single Executable Application (SEA) binaries
 * for OpenHW Campus Box (Windows .exe and Linux/macOS binaries).
 *
 * Requires `esbuild` and `postject` when running without --dry-run.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

export function parseBuildArgs(argv = []) {
  const args = {
    target: process.platform === 'win32' ? 'win-x64' : `${process.platform}-${process.arch}`,
    outDir: path.join(ROOT_DIR, 'dist'),
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const next = () => argv[++i] ?? '';
    if (flag === '--target') args.target = next();
    else if (flag === '--out-dir') args.outDir = path.resolve(next());
    else if (flag === '--dry-run') args.dryRun = true;
  }
  return args;
}

export function buildSeaConfig({ bundlePath, blobPath }) {
  return {
    main: bundlePath,
    output: blobPath,
    disableExperimentalSEAWarning: true,
    useSnapshot: false,
    useCodeCache: false,
  };
}

export function buildExecutable(options = {}) {
  const {
    target = 'win-x64',
    outDir = path.join(ROOT_DIR, 'dist'),
    dryRun = false,
  } = options;

  const isWin = target.startsWith('win');
  const binName = isWin ? 'openhw-campus-cli.exe' : `openhw-campus-cli-${target}`;
  const bundlePath = path.join(outDir, 'openhw-campus-cli.cjs');
  const blobPath = path.join(outDir, 'sea-prep.blob');
  const seaConfigPath = path.join(outDir, 'sea-config.json');
  const outBinPath = path.join(outDir, binName);
  const seaConfig = buildSeaConfig({ bundlePath, blobPath });

  if (dryRun) {
    return {
      dryRun: true,
      target,
      bundlePath,
      blobPath,
      seaConfigPath,
      outBinPath,
      seaConfig,
    };
  }

  fs.mkdirSync(outDir, { recursive: true });
  const npxBin = process.platform === 'win32' ? 'npx.cmd' : 'npx';

  execFileSync(
    npxBin,
    [
      'esbuild',
      path.join(ROOT_DIR, 'scripts', 'cli-entry.mjs'),
      '--bundle',
      '--platform=node',
      '--target=node20',
      '--format=cjs',
      `--outfile=${bundlePath}`,
    ],
    { stdio: 'inherit', cwd: ROOT_DIR, shell: process.platform === 'win32' }
  );

  fs.writeFileSync(seaConfigPath, JSON.stringify(seaConfig, null, 2) + '\n', 'utf8');
  execFileSync(process.execPath, ['--experimental-sea-config', seaConfigPath], {
    stdio: 'inherit',
    cwd: ROOT_DIR,
  });

  fs.copyFileSync(process.execPath, outBinPath);
  if (!isWin) {
    fs.chmodSync(outBinPath, 0o755);
  }

  const postjectArgs = [
    'postject',
    outBinPath,
    'NODE_SEA_BLOB',
    blobPath,
    '--sentinel-fuse',
    'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
  ];
  if (process.platform === 'darwin') {
    postjectArgs.push('--macho-segment-name', 'NODE_SEA');
  }

  execFileSync(npxBin, postjectArgs, { stdio: 'inherit', cwd: ROOT_DIR, shell: process.platform === 'win32' });

  return {
    dryRun: false,
    target,
    bundlePath,
    blobPath,
    seaConfigPath,
    outBinPath,
    seaConfig,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const opts = parseBuildArgs(process.argv.slice(2));
  const result = buildExecutable(opts);
  console.log(JSON.stringify(result, null, 2));
}
