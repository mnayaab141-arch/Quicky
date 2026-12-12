import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const services = [
  {
    name: 'backend',
    cwd: resolve(root, 'backend'),
    command: resolve(root, 'backend/node_modules/tsx/dist/cli.mjs'),
    args: ['watch', 'src/server.ts'],
    dependency: resolve(root, 'backend/node_modules/tsx/dist/cli.mjs'),
  },
  {
    name: 'frontend',
    cwd: resolve(root, 'frontend'),
    command: resolve(root, 'frontend/node_modules/vite/bin/vite.js'),
    args: ['--host', '0.0.0.0'],
    dependency: resolve(root, 'frontend/node_modules/vite/bin/vite.js'),
  },
];

const missing = services.filter(({ dependency }) => !existsSync(dependency));
if (missing.length > 0) {
  console.error('Install the project dependencies first:');
  for (const { name } of missing) {
    console.error(`  npm --prefix ${name} ci`);
  }
  process.exit(1);
}

let stopping = false;
const activeChildren = new Map();
const restartTimers = new Map();

function launchService(service, attempt = 0) {
  if (stopping) return;
  const { name, cwd, command, args } = service;
  console.log(attempt === 0 ? `Starting ${name}...` : `Restarting ${name} (attempt ${attempt})...`);

  const startedAt = Date.now();
  const child = spawn(process.execPath, [command, ...args], {
    cwd,
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  activeChildren.set(name, child);

  child.on('error', (error) => {
    console.error(`Could not start ${name}: ${error.message}`);
    scheduleRestart(service, attempt + 1);
  });

  child.on('exit', (code, signal) => {
    activeChildren.delete(name);
    if (stopping) return;
    const ranLongEnough = Date.now() - startedAt > 15_000;
    const nextAttempt = ranLongEnough ? 1 : attempt + 1;
    console.error(
      `${name} stopped${signal ? ` (${signal})` : ` with exit code ${code}`}. Auto-restarting so Quicky stays online...`,
    );
    scheduleRestart(service, nextAttempt);
  });
}

function scheduleRestart(service, nextAttempt) {
  if (stopping) return;
  const existing = restartTimers.get(service.name);
  if (existing) clearTimeout(existing);
  const delayMs = Math.min(10_000, Math.max(1_500, nextAttempt * 2_000));
  const timer = setTimeout(() => {
    restartTimers.delete(service.name);
    launchService(service, nextAttempt);
  }, delayMs);
  restartTimers.set(service.name, timer);
}

for (const service of services) {
  launchService(service, 0);
}

function stopAll() {
  if (stopping) return;
  stopping = true;
  for (const timer of restartTimers.values()) clearTimeout(timer);
  restartTimers.clear();
  for (const child of activeChildren.values()) {
    if (child.exitCode === null && child.signalCode === null) child.kill();
  }
}

process.on('SIGINT', stopAll);
process.on('SIGTERM', stopAll);
