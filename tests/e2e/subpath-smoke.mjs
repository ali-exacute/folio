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
  await page.route('https://api.mwmbl.org/search**', (route) => route.fulfill({
    status: 200,
    headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
    body: JSON.stringify([{ url: 'https://example.org/web-note', title: [{ value: 'Example web note' }], extract: [{ value: 'Mwmbl excerpt supports this reply.' }], source: 'mwmbl' }]),
  }));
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
  await page.getByRole('dialog', { name: 'Choose a model' }).waitFor({ state: 'detached', timeout: 10000 });
  await page.locator('.project-home').getByRole('button', { name: 'New thread', exact: true }).click();
  const area = page.locator('textarea[aria-label="Message"]');
  await area.fill('Subpath production hello');
  await area.press('Enter');
  await page.getByText('END_OF_MOCK', { exact: false }).waitFor({ timeout: 20000 });
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  const strictCsp = Boolean(csp && csp.includes("script-src 'self';") && !csp.includes("script-src 'self' 'unsafe-inline'")
    && csp.includes('frame-src blob:') && csp.includes("worker-src 'self'"));
  const manifestCheck = await page.evaluate(async () => {
    const manifest = await (await fetch('./manifest.webmanifest')).json();
    const iconsOk = [];
    for (const icon of manifest.icons || []) iconsOk.push((await fetch('./' + icon.src)).ok);
    return { manifestOk: manifest.start_url === './' && manifest.scope === './' && (manifest.icons || []).length >= 2 && iconsOk.every(Boolean) };
  });
  const manifestOk = manifestCheck.manifestOk;
  const swReady = await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return false;
    const registration = await navigator.serviceWorker.ready;
    return Boolean(registration.active);
  });
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 15000 });
  await page.context().setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('textarea[aria-label="Message"]').waitFor({ timeout: 15000 });
  await page.locator('.message-user .user-text').filter({ hasText: 'Subpath production hello' }).waitFor({ timeout: 15000 });
  const offlineArea = page.locator('textarea[aria-label="Message"]');
  await offlineArea.fill('offline send should fail clearly');
  await offlineArea.press('Enter');
  await page.locator('.error-box').waitFor({ timeout: 15000 });
  const offlineError = await page.locator('.error-box').innerText();
  await page.context().setOffline(false);
  const onlineArea = page.locator('textarea[aria-label="Message"]');
  const replyCount = await page.locator('.message-assistant .markdown').count();
  await onlineArea.fill('Subpath online after offline');
  await onlineArea.press('Enter');
  await page.waitForFunction((count) => {
    const replies = document.querySelectorAll('.message-assistant .markdown');
    return replies.length > count && (replies[replies.length - 1].textContent || '').includes('END_OF_MOCK');
  }, replyCount, { timeout: 20000 });
  const requests = await (await fetch('http://127.0.0.1:4188/__requests')).json();
  const providerReached = requests.some((item) => JSON.stringify(item.body).includes('Subpath online after offline'));
  console.log('path:', await page.evaluate(() => location.pathname));
  console.log('strict script CSP:', strictCsp);
  console.log('manifest and icons:', manifestOk);
  console.log('service worker ready:', swReady);
  console.log('offline error clear:', /fetch|network|offline/i.test(offlineError));
  console.log('provider reached after offline:', providerReached);
  console.log('wrong asset paths:', JSON.stringify(wrongOrigin));
  console.log('console errors:', JSON.stringify(errors));
  const unexpectedErrors = errors.filter((error) => !/ERR_INTERNET_DISCONNECTED/.test(error));
  if (!strictCsp || !manifestOk || !swReady || !providerReached || !/fetch|network|offline/i.test(offlineError) || wrongOrigin.length || unexpectedErrors.length) throw new Error('Subpath smoke test failed.');
} finally {
  if (browser) await browser.close().catch(() => {});
  if (mock) mock.kill();
  await new Promise((resolve) => staticServer.close(resolve));
}
