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
