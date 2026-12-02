#!/usr/bin/env node
/**
 * Fetches and stages self-contained static sidecar binaries (`ffmpeg`, `ffprobe`)
 * into `src-tauri/sidecars/` so the packaged DMG / MSI / AppImage has zero host prerequisites.
 *
 * Usage:
 *   node scripts/fetch-sidecars.mjs [--target <rust-triple>] [--force] [--dry-run]
 */

import {
  chmodSync,
  existsSync,
  mkdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SIDECARS_DIR = resolve(ROOT_DIR, 'src-tauri/sidecars');

const FFMPEG_TAG = 'b6.1.1';
const FFMPEG_BASE = `https://github.com/eugeneware/ffmpeg-static/releases/download/${FFMPEG_TAG}`;

const TARGET_SPECS = {
  'aarch64-apple-darwin': {
    ext: '',
    ffmpegKey: 'darwin-arm64',
  },
  'x86_64-apple-darwin': {
    ext: '',
    ffmpegKey: 'darwin-x64',
  },
  'x86_64-pc-windows-msvc': {
    ext: '.exe',
    ffmpegKey: 'win32-x64',
  },
  'x86_64-unknown-linux-gnu': {
    ext: '',
    ffmpegKey: 'linux-x64',
  },
};

function detectHostTarget() {
  if (process.platform === 'darwin') {
    return process.arch === 'arm64' ? 'aarch64-apple-darwin' : 'x86_64-apple-darwin';
  }
  if (process.platform === 'win32') return 'x86_64-pc-windows-msvc';
  return 'x86_64-unknown-linux-gnu';
}

function parseArgs(argv) {
  let target = detectHostTarget();
  let force = false;
  let dryRun = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--target' && argv[i + 1]) target = argv[++i];
    else if (arg === '--force') force = true;
    else if (arg === '--dry-run' || arg === '-n') dryRun = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return { target, force, dryRun };
}

async function downloadBuffer(url) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} downloading ${url}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

async function stageGzippedBinary(name, url, destPath, { force, dryRun }) {
  if (!force && existsSync(destPath) && statSync(destPath).size > 100_000) {
    console.log(`  [skip] ${name} already staged at ${destPath}`);
    return;
  }
  console.log(`  [fetch] ${name} <- ${url}`);
  if (dryRun) return;

  const gz = await downloadBuffer(url);
  const raw = gunzipSync(gz);
  writeFileSync(destPath, raw);
  if (process.platform !== 'win32') {
    chmodSync(destPath, 0o755);
  }
  console.log(`  [ok]   ${name} (${(raw.byteLength / (1024 * 1024)).toFixed(1)} MB)`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const spec = TARGET_SPECS[opts.target];
  if (!spec) {
    throw new Error(
      `Unsupported target "${opts.target}". Supported: ${Object.keys(TARGET_SPECS).join(', ')}`,
    );
  }

  console.log(`Staging standalone sidecars for ${opts.target}...`);
  mkdirSync(SIDECARS_DIR, { recursive: true });
  // Remove any legacy llama-server sidecars if present from earlier builds
  rmSync(join(SIDECARS_DIR, 'llama'), { recursive: true, force: true });

  await stageGzippedBinary(
    'ffmpeg',
    `${FFMPEG_BASE}/ffmpeg-${spec.ffmpegKey}.gz`,
    join(SIDECARS_DIR, `ffmpeg${spec.ext}`),
    opts,
  );
  await stageGzippedBinary(
    'ffprobe',
    `${FFMPEG_BASE}/ffprobe-${spec.ffmpegKey}.gz`,
    join(SIDECARS_DIR, `ffprobe${spec.ext}`),
    opts,
  );

  console.log('Sidecar staging complete.');
}

main().catch((err) => {
  console.error(`fetch-sidecars failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
