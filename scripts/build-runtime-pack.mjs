#!/usr/bin/env node
/**
 * Builds a relocatable, SHA-256-verified Python 3.12 + AI separation/STT runtime pack
 * (`tracks-runtime-<os>-<arch>.tar.gz` + `.sha256`) for distribution via GitHub Releases.
 *
 * Users installing the DMG / Windows installer download this single pre-tested archive
 * on demand instead of running unpinned `pip install` on their machines.
 *
 * Usage:
 *   node scripts/build-runtime-pack.mjs [--out-dir <dir>] [--os <macos|windows|linux>] [--arch <aarch64|x86_64>]
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REQUIREMENTS_FILE = resolve(ROOT_DIR, 'src-tauri/tracks-engine/requirements.txt');
const MANAGED_PYTHON_VERSION = '3.12';

function detectOs() {
  if (process.platform === 'darwin') return 'macos';
  if (process.platform === 'win32') return 'windows';
  return 'linux';
}

function detectArch() {
  if (process.arch === 'arm64') return 'aarch64';
  if (process.arch === 'x64') return 'x86_64';
  return process.arch;
}

function parseArgs(argv) {
  let outDir = resolve(ROOT_DIR, 'dist-runtime');
  let osName = detectOs();
  let arch = detectArch();

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--out-dir' && argv[i + 1]) outDir = resolve(argv[++i]);
    else if (arg === '--os' && argv[i + 1]) osName = argv[++i];
    else if (arg === '--arch' && argv[i + 1]) arch = argv[++i];
    else throw new Error(`Unknown flag: ${arg}`);
  }
  return { outDir, osName, arch };
}

function run(cmd, args, env = {}) {
  console.log(`  $ ${cmd} ${args.join(' ')}`);
  execFileSync(cmd, args, {
    cwd: ROOT_DIR,
    env: { ...process.env, ...env },
    stdio: 'inherit',
  });
}

function sha256File(filePath) {
  const hash = createHash('sha256');
  hash.update(readFileSync(filePath));
  return hash.digest('hex');
}

function main() {
  const { outDir, osName, arch } = parseArgs(process.argv.slice(2));
  const packName = `tracks-runtime-${osName}-${arch}.tar.gz`;
  const stageDir = join(outDir, `stage-${osName}-${arch}`);
  const pyInstallDir = join(stageDir, 'python');
  const venvDir = join(stageDir, 'venv');

  rmSync(stageDir, { recursive: true, force: true });
  mkdirSync(pyInstallDir, { recursive: true });
  mkdirSync(outDir, { recursive: true });

  console.log(`Building standalone runtime pack: ${packName}`);
  const uvEnv = { UV_PYTHON_INSTALL_DIR: pyInstallDir };

  // 1. Provision standalone relocatable Python 3.12 + virtual environment
  run('uv', ['python', 'install', MANAGED_PYTHON_VERSION], uvEnv);
  run(
    'uv',
    ['venv', '--python', MANAGED_PYTHON_VERSION, '--managed-python', '--relocatable', '--copies', venvDir],
    uvEnv,
  );

  const venvPython =
    osName === 'windows' ? join(venvDir, 'Scripts', 'python.exe') : join(venvDir, 'bin', 'python');
  if (!existsSync(venvPython)) {
    throw new Error(`Expected venv Python binary missing at ${venvPython}`);
  }

  // 2. Install full AI separation + beat tracking + Whisper STT stack
  run('uv', ['pip', 'install', '--python', venvPython, '-r', REQUIREMENTS_FILE], uvEnv);

  // 3. Smoke-test every critical dependency inside the staged runtime
  run(venvPython, [
    '-c',
    [
      'import fastapi, uvicorn, multipart, audio_separator, demucs, beat_this, faster_whisper, soundfile, scipy, librosa, onnxruntime',
      'print("Runtime pack smoke test passed!")',
    ].join('; '),
  ]);

  // 4. Write manifest metadata alongside the runtime
  const pkg = JSON.parse(readFileSync(resolve(ROOT_DIR, 'package.json'), 'utf8'));
  writeFileSync(
    join(stageDir, 'runtime-manifest.json'),
    JSON.stringify(
      {
        version: pkg.version,
        os: osName,
        arch,
        python: MANAGED_PYTHON_VERSION,
        builtAt: new Date().toISOString(),
      },
      null,
      2,
    ),
  );

  // Copy requirements snapshot for reproducibility
  cpSync(REQUIREMENTS_FILE, join(stageDir, 'requirements.txt'));

  // 5. Archive + SHA-256 digest
  const archivePath = join(outDir, packName);
  rmSync(archivePath, { force: true });
  run('tar', ['-czf', archivePath, '-C', stageDir, '.']);

  const digest = sha256File(archivePath);
  const shaPath = `${archivePath}.sha256`;
  writeFileSync(shaPath, `${digest}  ${packName}\n`, 'utf8');

  const sizeMb = (statSync(archivePath).size / (1024 * 1024)).toFixed(1);
  console.log(`\nBuilt ${archivePath} (${sizeMb} MB)`);
  console.log(`SHA-256: ${digest}`);
  rmSync(stageDir, { recursive: true, force: true });
}

main();
