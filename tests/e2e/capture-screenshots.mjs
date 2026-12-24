import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const root = process.cwd();
const out = path.join(root, 'docs', 'screenshots');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const base = 'http://127.0.0.1:4174';
const mock = 'http://127.0.0.1:4188';

async function waitFor(url, attempts = 80) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try { const response = await fetch(url); if (response.ok) return; } catch { /* starting */ }
    await sleep(100);
  }
  throw new Error('Timed out waiting for ' + url);
}

async function connect(page) {
  await page.goto(base + '/', { waitUntil: 'networkidle' });
  await page.locator('.onboarding .btn-primary').click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('label.field').filter({ hasText: 'Connection name' }).locator('input').fill('Mock workspace');
  await dialog.locator('label.field').filter({ hasText: 'API URL' }).locator('input').fill(mock + '/v1');
  await dialog.locator('label.field').filter({ hasText: 'API key' }).locator('input').fill('test-key');
  await dialog.getByRole('button', { name: 'Save connection' }).click();
  await page.getByRole('dialog', { name: 'Choose a model' }).waitFor({ timeout: 15000 });
  await page.locator('.model-row').filter({ hasText: 'mock-reasoner' }).first().click();
  await page.locator('.project-home').getByRole('button', { name: 'New thread', exact: true }).click();
  await page.locator('textarea[aria-label="Message"]').waitFor();
  await clearToasts(page);
}

async function clearToasts(page) {
  for (let index = 0; index < 6; index += 1) {
    const close = page.locator('.toast-close').first();
    if (!(await close.count())) break;
    await close.click().catch(() => {});
  }
  await page.waitForTimeout(150);
}

async function send(page, text) {
  const area = page.locator('textarea[aria-label="Message"]');
  await area.fill(text);
  await area.press('Enter');
  await page.getByText('END_OF_MOCK', { exact: false }).last().waitFor({ timeout: 20000 });
  await page.locator('.stop-btn').waitFor({ state: 'detached', timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(350);
  await clearToasts(page);
}

mkdirSync(out, { recursive: true });
let mockProcess;
let previewProcess;
let browser;
try {
  mockProcess = spawn(process.execPath, ['tests/e2e/mock-provider.mjs'], { cwd: root, stdio: 'ignore' });
  previewProcess = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', '4174'], { cwd: root, stdio: 'ignore' });
  await waitFor(mock + '/v1/models');
  await waitFor(base + '/');
  const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || (existsSync(edge) ? edge : undefined);
  browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });

  const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await desktop.newPage();
  await page.goto(base + '/', { waitUntil: 'networkidle' });
  await page.screenshot({ path: path.join(out, 'welcome.png') });
  await connect(page);
  await send(page, 'Hello there. Show me the mock answer.');
  await clearToasts(page);
  await page.evaluate(() => { const scroller = document.querySelector('.chat-scroll'); if (scroller) scroller.scrollTop = 0; });
  await page.screenshot({ path: path.join(out, 'chat-light.png') });
  await page.locator('.model-trigger').click();
  await page.getByRole('dialog', { name: 'Choose a model' }).waitFor();
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(out, 'models.png') });
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+K');
  await page.getByPlaceholder('Search threads or actions…').fill('toggle light');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  await clearToasts(page);
  await page.screenshot({ path: path.join(out, 'chat-dark.png') });

  await page.keyboard.press('Control+K');
  await page.getByPlaceholder('Search threads or actions…').fill('toggle light');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(200);
  await send(page, 'artifact-html please');
  await clearToasts(page);
  await page.locator('.message-assistant .code-artifact').last().click();
  await page.locator('.artifact-panel').waitFor();
  await page.locator('.artifact-panel iframe.artifact-preview-frame').waitFor();
  await page.waitForTimeout(450);
  await clearToasts(page);
  await page.screenshot({ path: path.join(out, 'artifact.png') });
  await page.locator('.artifact-panel').getByRole('button', { name: 'Close artifact' }).click();

  await page.locator('.thread-row.is-active .thread-more').click();
  await page.getByRole('menuitem', { name: 'Share' }).click();
  await page.getByRole('dialog', { name: 'Share a read-only snapshot' }).waitFor();
  await page.getByLabel('Share link').waitFor();
  await page.waitForTimeout(300);
  await clearToasts(page);
  await page.screenshot({ path: path.join(out, 'share.png') });
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'New project' }).click();
  const home = page.locator('.project-home');
  await home.waitFor();
  await home.getByLabel('Project name').fill('Launch brief');
  await home.getByLabel('Project name').blur();
  await home.getByLabel('Project instructions').fill('Keep answers concise. Use British spelling. Cite the supplied brief.');
  await home.getByLabel('Project instructions').blur();
  await home.getByRole('button', { name: 'New folder' }).click();
  await page.getByRole('dialog', { name: 'New folder' }).getByLabel('Folder name').fill('Drafts');
  await page.getByRole('dialog', { name: 'New folder' }).getByRole('button', { name: 'Create folder' }).click();
  await home.getByRole('button', { name: 'Add source' }).click();
  await home.getByLabel('Source title').fill('Product brief');
  await home.getByLabel('Source text').fill('Launch is Tuesday. The primary audience is small design teams. Avoid jargon.');
  await home.locator('.project-source-new').getByRole('button', { name: 'Add source' }).click();
  await page.waitForTimeout(250);
  await clearToasts(page);
  await page.screenshot({ path: path.join(out, 'project-home.png') });
  await desktop.close();

  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const phone = await mobile.newPage();
  await connect(phone);
  await send(phone, 'Mobile hello');
  await phone.evaluate(() => { const scroller = document.querySelector('.chat-scroll'); if (scroller) scroller.scrollTop = 0; });
  await phone.screenshot({ path: path.join(out, 'mobile.png') });
  await mobile.close();
  console.log('Updated screenshots in', out);
} finally {
  if (browser) await browser.close().catch(() => {});
  if (mockProcess) mockProcess.kill();
  if (previewProcess) previewProcess.kill();
}
