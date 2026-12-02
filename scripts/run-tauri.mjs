#!/usr/bin/env node
/**
 * Cross-platform launcher for `tauri` CLI that ensures `~/.cargo/bin` is on PATH
 * on macOS, Windows, and Linux without relying on POSIX shell syntax.
 */
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { delimiter, resolve } from 'node:path';

const cargoBin = resolve(homedir(), '.cargo', 'bin');
const currentPath = process.env.PATH ?? '';
const env = {
  ...process.env,
  PATH: currentPath.includes(cargoBin) ? currentPath : `${cargoBin}${delimiter}${currentPath}`,
};

// Tauri's macOS bundler checks `std::env::var(...).is_ok()`, so empty-string secrets from CI
// (e.g. `APPLE_CERTIFICATE=""`) would otherwise trigger `security import` / notarization failures.
for (const key of [
  'APPLE_CERTIFICATE',
  'APPLE_CERTIFICATE_PASSWORD',
  'APPLE_ID',
  'APPLE_PASSWORD',
  'APPLE_TEAM_ID',
  'APPLE_API_ISSUER',
  'APPLE_API_KEY',
  'APPLE_API_KEY_PATH',
]) {
  if (typeof env[key] === 'string' && env[key].trim() === '') {
    delete env[key];
  }
}

const tauriBin = resolve(
  process.cwd(),
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'tauri.cmd' : 'tauri',
);

const res = spawnSync(tauriBin, process.argv.slice(2), {
  stdio: 'inherit',
  env,
  shell: process.platform === 'win32',
});

process.exit(res.status ?? 1);
