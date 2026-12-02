#!/usr/bin/env node
/**
 * Fetches and stages self-contained static sidecar binaries (`ffmpeg`, `ffprobe`, `llama-server`)
 * into `src-tauri/sidecars/` so the packaged DMG / MSI / AppImage has zero host prerequisites.
 *
 * Usage:
 *   node scripts/fetch-sidecars.mjs [--target <rust-triple>] [--skip-llama] [--force] [--dry-run]
 */

import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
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
const LLAMA_TAG = 'b12909';
const LLAMA_BASE = `https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA_TAG}`;

const TARGET_SPECS = {
  'aarch64-apple-darwin': {
    ext: '',
    ffmpegKey: 'darwin-arm64',
    llamaArchive: `llama-${LLAMA_TAG}-bin-macos-arm64.tar.gz`,
    llamaIsZip: false,
  },
  'x86_64-apple-darwin': {
    ext: '',
    ffmpegKey: 'darwin-x64',
    llamaArchive: `llama-${LLAMA_TAG}-bin-macos-x64.tar.gz`,
    llamaIsZip: false,
  },
  'x86_64-pc-windows-msvc': {
    ext: '.exe',
    ffmpegKey: 'win32-x64',
    llamaArchive: `llama-${LLAMA_TAG}-bin-win-vulkan-x64.zip`,
    llamaIsZip: true,
  },
  'x86_64-unknown-linux-gnu': {
    ext: '',
    ffmpegKey: 'linux-x64',
    llamaArchive: `llama-${LLAMA_TAG}-bin-ubuntu-x64.tar.gz`,
    llamaIsZip: false,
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
  let skipLlama = false;
  let force = false;
  let dryRun = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--target' && argv[i + 1]) target = argv[++i];
    else if (arg === '--skip-llama') skipLlama = true;
    else if (arg === '--force') force = true;
    else if (arg === '--dry-run' || arg === '-n') dryRun = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return { target, skipLlama, force, dryRun };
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

function collectFilesRecursive(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) collectFilesRecursive(full, out);
    else out.push(full);
  }
  return out;
}

function isLlamaRuntimeFile(filename, ext) {
  const lower = filename.toLowerCase();
  if (lower === `llama-server${ext}`) return true;
  if (lower.endsWith('.dylib') || lower.endsWith('.metal') || lower.endsWith('.metallib')) return true;
  if (lower.endsWith('.dll')) return true;
  if (lower.includes('.so')) return true;
  return false;
}

async function stageLlamaServer(spec, { force, dryRun }) {
  const llamaDir = join(SIDECARS_DIR, 'llama');
  const serverBin = join(llamaDir, `llama-server${spec.ext}`);
  if (!force && existsSync(serverBin) && statSync(serverBin).size > 100_000) {
    console.log(`  [skip] llama-server already staged at ${serverBin}`);
    return;
  }

  const url = `${LLAMA_BASE}/${spec.llamaArchive}`;
  console.log(`  [fetch] llama-server <- ${url}`);
  if (dryRun) return;

  const tmpDir = join(SIDECARS_DIR, '.tmp-llama');
  rmSync(tmpDir, { recursive: true, force: true });
  mkdirSync(tmpDir, { recursive: true });
  mkdirSync(llamaDir, { recursive: true });

  const archivePath = join(tmpDir, spec.llamaArchive);
  writeFileSync(archivePath, await downloadBuffer(url));

  const unpackDir = join(tmpDir, 'unpack');
  mkdirSync(unpackDir, { recursive: true });
  const tarArgs = spec.llamaIsZip ? ['-xf', archivePath, '-C', unpackDir] : ['-xzf', archivePath, '-C', unpackDir];
  execFileSync('tar', tarArgs, { stdio: 'inherit' });

  const files = collectFilesRecursive(unpackDir);
  let copied = 0;
  for (const file of files) {
    const base = file.split(/[\\/]/).pop() ?? '';
    if (!isLlamaRuntimeFile(base, spec.ext)) continue;
    const dest = join(llamaDir, base);
    copyFileSync(file, dest);
    if (process.platform !== 'win32') {
      chmodSync(dest, 0o755);
    }
    copied += 1;
  }

  rmSync(tmpDir, { recursive: true, force: true });
  if (!existsSync(serverBin)) {
    throw new Error(`Archive ${spec.llamaArchive} did not contain llama-server${spec.ext}`);
  }
  console.log(`  [ok]   llama-server + ${copied - 1} runtime libs staged in ${llamaDir}`);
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

  if (!opts.skipLlama) {
    await stageLlamaServer(spec, opts);
  }

  console.log('Sidecar staging complete.');
}

main().catch((err) => {
  console.error(`fetch-sidecars failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
