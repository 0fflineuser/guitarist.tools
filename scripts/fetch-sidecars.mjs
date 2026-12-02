#!/usr/bin/env node
/**
 * Fetches and stages self-contained static sidecar binaries (`ffmpeg`, `ffprobe`)
 * into `src-tauri/sidecars/` so the packaged DMG / MSI / AppImage has zero host prerequisites.
 *
 * Inspects staged executable binary headers (Mach-O ARM64 / x86_64, PE x64, ELF x64) so
 * switching `--target` on local cross-builds never reuses a wrong-architecture binary.
 *
 * Usage:
 *   node scripts/fetch-sidecars.mjs [--target <rust-triple>] [--force] [--dry-run]
 */

import {
  chmodSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readSync,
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
    expectedKind: 'macho-arm64',
  },
  'x86_64-apple-darwin': {
    ext: '',
    ffmpegKey: 'darwin-x64',
    expectedKind: 'macho-x86_64',
  },
  'x86_64-pc-windows-msvc': {
    ext: '.exe',
    ffmpegKey: 'win32-x64',
    expectedKind: 'pe-x86_64',
  },
  'x86_64-unknown-linux-gnu': {
    ext: '',
    ffmpegKey: 'linux-x64',
    expectedKind: 'elf-x86_64',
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

/** Identifies a staged binary's format & CPU architecture from its magic header bytes. */
function detectBinaryKind(filePath) {
  if (!existsSync(filePath) || statSync(filePath).size < 64) return null;
  const buf = Buffer.alloc(64);
  const fd = openSync(filePath, 'r');
  try {
    readSync(fd, buf, 0, 64, 0);
  } finally {
    closeSync(fd);
  }

  // Mach-O 64-bit little-endian (0xfeedfacf -> cf fa ed fe)
  if (buf[0] === 0xcf && buf[1] === 0xfa && buf[2] === 0xed && buf[3] === 0xfe) {
    const cpuType = buf.readUInt32LE(4);
    if (cpuType === 0x0100000c) return 'macho-arm64';
    if (cpuType === 0x01000007) return 'macho-x86_64';
    return 'macho-other';
  }
  // Mach-O universal fat binary (0xcafebabe)
  if (buf[0] === 0xca && buf[1] === 0xfe && buf[2] === 0xba && buf[3] === 0xbe) {
    return 'macho-universal';
  }
  // ELF 64-bit (0x7f 'E' 'L' 'F')
  if (buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) {
    const eMachine = buf.readUInt16LE(18);
    if (eMachine === 62) return 'elf-x86_64';
    if (eMachine === 183) return 'elf-arm64';
    return 'elf-other';
  }
  // Windows PE ('M' 'Z')
  if (buf[0] === 0x4d && buf[1] === 0x5a) {
    return 'pe-x86_64';
  }
  return 'unknown';
}

async function downloadBuffer(url) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} downloading ${url}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

async function stageGzippedBinary(name, url, destPath, expectedKind, { force, dryRun }) {
  const actualKind = detectBinaryKind(destPath);
  const matchesTarget = actualKind === expectedKind || (expectedKind.startsWith('macho-') && actualKind === 'macho-universal');
  if (!force && matchesTarget && statSync(destPath).size > 100_000) {
    console.log(`  [skip] ${name} (${actualKind}) already staged at ${destPath}`);
    return;
  }
  if (actualKind && !matchesTarget) {
    console.log(`  [replace] ${name} had ${actualKind}, need ${expectedKind}`);
  }
  console.log(`  [fetch] ${name} <- ${url}`);
  if (dryRun) return;

  const gz = await downloadBuffer(url);
  const raw = gunzipSync(gz);
  writeFileSync(destPath, raw);
  if (process.platform !== 'win32') {
    chmodSync(destPath, 0o755);
  }
  const verifiedKind = detectBinaryKind(destPath);
  if (verifiedKind !== expectedKind && !(expectedKind.startsWith('macho-') && verifiedKind === 'macho-universal')) {
    rmSync(destPath, { force: true });
    throw new Error(`Downloaded ${name} architecture mismatch: expected ${expectedKind}, got ${verifiedKind}`);
  }
  console.log(`  [ok]   ${name} (${verifiedKind}, ${(raw.byteLength / (1024 * 1024)).toFixed(1)} MB)`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const spec = TARGET_SPECS[opts.target];
  if (!spec) {
    throw new Error(
      `Unsupported target "${opts.target}". Supported: ${Object.keys(TARGET_SPECS).join(', ')}`,
    );
  }

  console.log(`Staging standalone sidecars for ${opts.target} (${spec.expectedKind})...`);
  mkdirSync(SIDECARS_DIR, { recursive: true });
  rmSync(join(SIDECARS_DIR, 'llama'), { recursive: true, force: true });

  // Clean mismatched extension binaries (e.g. stale `.exe` when staging macOS/Linux or vice versa)
  const staleExt = spec.ext === '.exe' ? '' : '.exe';
  if (!opts.dryRun) {
    rmSync(join(SIDECARS_DIR, `ffmpeg${staleExt}`), { force: true });
    rmSync(join(SIDECARS_DIR, `ffprobe${staleExt}`), { force: true });
  }

  await stageGzippedBinary(
    'ffmpeg',
    `${FFMPEG_BASE}/ffmpeg-${spec.ffmpegKey}.gz`,
    join(SIDECARS_DIR, `ffmpeg${spec.ext}`),
    spec.expectedKind,
    opts,
  );
  await stageGzippedBinary(
    'ffprobe',
    `${FFMPEG_BASE}/ffprobe-${spec.ffmpegKey}.gz`,
    join(SIDECARS_DIR, `ffprobe${spec.ext}`),
    spec.expectedKind,
    opts,
  );

  console.log('Sidecar staging complete.');
}

main().catch((err) => {
  console.error(`fetch-sidecars failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
