import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chromium } from '@playwright/test';

const root = process.cwd();
const dist = path.join(root, 'dist');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.json': 'application/json' };
const staticServer = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');
  if (!url.pathname.startsWith('/folio/')) { res.writeHead(404); res.end('not found'); return; }
  let relative = decodeURIComponent(url.pathname.slice('/folio/'.length));
  if (!relative || relative.endsWith('/')) relative += 'index.html';
  const file = path.resolve(dist, relative);
  if (!file.startsWith(dist + path.sep)) { res.writeHead(403); res.end(); return; }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404); res.end('not found'); }
});

let mock;
let browser;
try {
  await new Promise((resolve) => staticServer.listen(4190, '127.0.0.1', resolve));
  mock = spawn(process.execPath, ['tests/e2e/mock-provider.mjs'], { cwd: root, stdio: 'ignore' });
  let mockReady = false;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch('http://127.0.0.1:4188/v1/models');
      if (response.ok) { mockReady = true; break; }
    } catch { /* wait for the child to bind */ }
    await sleep(100);
  }
  if (!mockReady) throw new Error('Mock provider did not become ready.');

  const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || (existsSync(edge) ? edge : undefined);
  browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  const errors = [];
  const wrongOrigin = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.port === '4190' && !url.pathname.startsWith('/folio/')) wrongOrigin.push(request.url());
  });
  await page.goto('http://127.0.0.1:4190/folio/', { waitUntil: 'networkidle' });
  await page.locator('.onboarding .btn-primary').click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('label.field').filter({ hasText: 'Connection name' }).locator('input').fill('Subpath Mock');
  await dialog.locator('label.field').filter({ hasText: 'API URL' }).locator('input').fill('http://127.0.0.1:4188/v1');
  await dialog.locator('label.field').filter({ hasText: 'API key' }).locator('input').fill('test-key');
  await dialog.getByRole('button', { name: 'Save connection' }).click();
  await page.getByRole('dialog', { name: 'Choose a model' }).waitFor({ timeout: 15000 });
  await page.locator('.model-row').filter({ hasText: 'mock-reasoner' }).click();
  const area = page.locator('textarea[aria-label="Message"]');
  await area.fill('Subpath production hello');
  await area.press('Enter');
  await page.getByText('END_OF_MOCK', { exact: false }).waitFor({ timeout: 20000 });
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  const strictCsp = Boolean(csp && csp.includes("script-src 'self';") && !csp.includes("script-src 'self' 'unsafe-inline'"));
  console.log('path:', await page.evaluate(() => location.pathname));
  console.log('strict script CSP:', strictCsp);
  console.log('wrong asset paths:', JSON.stringify(wrongOrigin));
  console.log('console errors:', JSON.stringify(errors));
  if (!strictCsp || wrongOrigin.length || errors.length) throw new Error('Subpath smoke test failed.');
} finally {
  if (browser) await browser.close().catch(() => {});
  if (mock) mock.kill();
  await new Promise((resolve) => staticServer.close(resolve));
}
