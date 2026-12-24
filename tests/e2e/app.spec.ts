import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const MOCK = 'http://127.0.0.1:4188';

function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push('pageerror: ' + error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push('console: ' + message.text()); });
  return errors;
}

async function fillConnection(page: Page, options: { preset?: string; name: string; url: string; key?: string; test?: boolean }) {
  const dialog = page.getByRole('dialog');
  await dialog.waitFor();
  if (options.preset) {
    await dialog.locator('label.field').filter({ hasText: 'Preset' }).locator('select').selectOption(options.preset);
  }
  await dialog.locator('label.field').filter({ hasText: 'Connection name' }).locator('input').fill(options.name);
  await dialog.locator('label.field').filter({ hasText: 'API URL' }).locator('input').fill(options.url);
  if (options.key !== undefined) {
    await dialog.locator('label.field').filter({ hasText: 'API key' }).locator('input').fill(options.key);
  }
  if (options.test) {
    await dialog.getByRole('button', { name: 'Test connection' }).click();
    await expect(dialog.locator('.test-result')).toBeVisible();
    await expect(dialog.locator('.test-result')).toContainText('Connected');
  }
  await dialog.getByRole('button', { name: /Save connection|Save changes/ }).click();
}

async function pickModel(page: Page, model: string) {
  const dialog = page.getByRole('dialog', { name: 'Choose a model' });
  await dialog.waitFor({ timeout: 15000 });
  await page.locator('.model-row').filter({ hasText: model }).first().click();
  await dialog.waitFor({ state: 'detached', timeout: 10000 });
  const back = page.getByRole('button', { name: 'Back to workspace' });
  if (await back.count()) await back.click();
  const composer = page.locator('textarea[aria-label="Message"]');
  if (!(await composer.isVisible().catch(() => false))) {
    const newThread = page.locator('.project-home').getByRole('button', { name: 'New thread' }).first();
    if (await newThread.isVisible().catch(() => false)) await newThread.click();
  }
  await composer.waitFor();
}

async function setupMock(page: Page, options: { test?: boolean; model?: string } = {}) {
  await page.goto('/');
  await page.locator('.onboarding .btn-primary').click();
  await fillConnection(page, { name: 'Mock workspace', url: MOCK + '/v1', key: 'test-key', test: options.test });
  await pickModel(page, options.model || 'mock-reasoner');
}

async function sendAndWait(page: Page, text: string, expected: number) {
  const area = page.locator('textarea[aria-label="Message"]');
  await area.fill(text);
  await area.press('Enter');
  await expect(page.locator('.message-assistant .markdown')).toHaveCount(expected, { timeout: 20000 });
  await expect(page.locator('.message-assistant .markdown').last()).toContainText('END_OF_MOCK', { timeout: 20000 });
  await expect(page.locator('.stop-btn')).toHaveCount(0, { timeout: 10000 });
}

async function waitIdle(page: Page) {
  await expect(page.locator('.stop-btn')).toHaveCount(0, { timeout: 20000 });
  await expect(page.locator('.message-assistant .markdown.is-streaming')).toHaveCount(0, { timeout: 20000 });
}

async function storedThreadTitles(page: Page): Promise<string[]> {
  return await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('folio-db');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise<string[]>((resolve, reject) => {
        const request = db.transaction('threads', 'readonly').objectStore('threads').getAll();
        request.onsuccess = () => resolve(request.result.map((thread: { title: string }) => thread.title));
        request.onerror = () => reject(request.error);
      });
    } finally {
      db.close();
    }
  });
}

async function openSettings(page: Page) {
  await page.getByRole('button', { name: 'Open settings' }).click();
  await page.locator('.settings-view').waitFor();
}

async function goSettings(page: Page, label: string) {
  await page.locator('.settings-nav-item').filter({ hasText: label }).click();
}

async function dispatchPaste(page: Page, kind: 'mixed' | 'image' | 'text-file') {
  await page.locator('textarea[aria-label="Message"]').focus();
  return await page.evaluate(async ({ kind }) => {
    const dt = new DataTransfer();
    if (kind === 'text-file') {
      const file = new File(['# Notes\nThe launch is on Tuesday.'], 'notes.md', { type: 'text/markdown' });
      dt.items.add(file);
    } else {
      const canvas = document.createElement('canvas');
      canvas.width = 64; canvas.height = 64;
      const ctx = canvas.getContext('2d');
      if (ctx) { ctx.fillStyle = '#c94a2e'; ctx.fillRect(0, 0, 64, 64); }
      const blob = await new Promise<Blob>((resolve) => canvas.toBlob((value) => resolve(value as Blob), 'image/png'));
      const file = new File([blob], 'pasted.png', { type: 'image/png' });
      if (kind === 'mixed') dt.setData('text/plain', 'Image note');
      dt.items.add(file);
    }
    const area = document.querySelector('textarea[aria-label="Message"]') as HTMLTextAreaElement;
    const event = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
    area.dispatchEvent(event);
    return { prevented: event.defaultPrevented };
  }, { kind });
}

function isTitleRequest(item: { body: any }): boolean {
  const body = item.body || {};
  const openai = Array.isArray(body.messages) && body.messages[0]?.role === 'system' && String(body.messages[0].content || '').startsWith('Folio thread title generator.');
  const anthropic = typeof body.system === 'string' && body.system.startsWith('Folio thread title generator.');
  const gemini = Array.isArray(body.systemInstruction?.parts) && String(body.systemInstruction.parts[0]?.text || '').startsWith('Folio thread title generator.');
  return Boolean(openai || anthropic || gemini);
}

async function allRequests(request: import('@playwright/test').APIRequestContext) {
  const response = await request.get(MOCK + '/__requests');
  return await response.json() as Array<{ url: string; body: any }>;
}

async function requests(request: import('@playwright/test').APIRequestContext) {
  return (await allRequests(request)).filter((item) => !isTitleRequest(item));
}

interface GitHubCall { method: string; path: string; body: any }
interface GitHubTestState { files: Map<string, string>; calls: GitHubCall[]; nextSha: number }

function githubCors(): Record<string, string> {
  return { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, PUT, DELETE, OPTIONS', 'access-control-expose-headers': '*' };
}

async function mockGitHub(page: Page, state: GitHubTestState) {
  const respond = async (route: import('@playwright/test').Route, status: number, payload: unknown) => {
    await route.fulfill({ status, headers: { ...githubCors(), 'content-type': 'application/json' }, body: JSON.stringify(payload) });
  };
  await page.route('https://api.github.com/**', async (route) => {
    const request = route.request();
    const method = request.method();
    if (method === 'OPTIONS') { await route.fulfill({ status: 204, headers: githubCors() }); return; }
    const path = decodeURIComponent(new URL(request.url()).pathname);
    const body = method === 'GET' ? undefined : request.postDataJSON();
    state.calls.push({ method, path, body });
    if (method === 'GET' && path === '/repos/owner/repo') {
      await respond(route, 200, { full_name: 'owner/repo', default_branch: 'main', permissions: { push: true } });
      return;
    }
    if (method === 'GET' && path === '/repos/owner/repo/contents/skills') {
      const dirs = Array.from(state.files.keys()).map((file) => {
        const parts = file.split('/');
        const dir = parts.slice(0, 2).join('/');
        return { name: parts[1], path: dir, sha: 'dir-sha', type: 'dir', html_url: 'https://github.com/owner/repo/tree/main/' + dir };
      });
      await respond(route, 200, dirs);
      return;
    }
    const prefix = '/repos/owner/repo/contents/';
    if (path.startsWith(prefix)) {
      const filePath = path.slice(prefix.length);
      if (method === 'GET') {
        const text = state.files.get(filePath);
        if (text === undefined) { await respond(route, 404, { message: 'Not Found' }); return; }
        await respond(route, 200, {
          name: 'SKILL.md', path: filePath, sha: 'sha-' + filePath, type: 'file', size: Buffer.byteLength(text), encoding: 'base64',
          html_url: 'https://github.com/owner/repo/blob/main/' + filePath, content: Buffer.from(text, 'utf8').toString('base64'),
        });
        return;
      }
      if (method === 'PUT') {
        state.files.set(filePath, Buffer.from(body.content, 'base64').toString('utf8'));
        state.nextSha += 1;
        await respond(route, 200, { content: { sha: 'new-sha-' + state.nextSha, html_url: 'https://github.com/owner/repo/blob/main/' + filePath } });
        return;
      }
      if (method === 'DELETE') {
        state.files.delete(filePath);
        await respond(route, 200, { content: null, commit: { sha: 'deleted' } });
        return;
      }
    }
    await respond(route, 404, { message: 'Unhandled ' + method + ' ' + path });
  });
}

async function mockMwmbl(page: Page, options: { queries?: string[]; status?: number; results?: unknown[]; delayMs?: number } = {}) {
  const results = options.results || [{ url: 'https://example.org/web-note', title: [{ value: 'Example web note' }], extract: [{ value: 'Mwmbl excerpt supports this reply.' }], source: 'mwmbl' }];
  await page.route('https://api.mwmbl.org/search**', async (route) => {
    options.queries?.push(new URL(route.request().url()).searchParams.get('s') || '');
    if (options.delayMs) await new Promise((resolve) => setTimeout(resolve, options.delayMs));
    try {
      await route.fulfill({ status: options.status || 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify(options.status ? { detail: 'Search unavailable' } : results) });
    } catch { /* the request may have been cancelled by Stop */ }
  });
}

test.beforeEach(async ({ page, request }) => {
  await request.post(MOCK + '/__reset');
  await mockMwmbl(page);
});

test('first run: connect, stream rich Markdown, persist, and command palette', async ({ page }) => {
  const errors = trackErrors(page);
  const external: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) external.push(request.url());
  });
  await setupMock(page, { test: true });
  await expect(page.locator('.model-trigger-name')).toHaveText('mock-reasoner');
  await sendAndWait(page, 'Hello there. Show me the mock answer.', 1);
  await expect(page.locator('.markdown .code-block')).toBeVisible();
  await expect(page.locator('.markdown table')).toBeVisible();
  await expect(page.locator('.reasoning')).toBeVisible();
  await expect(page.locator('.markdown a[href="https://example.com"]')).toBeVisible();
  await page.reload();
  await expect(page.locator('textarea[aria-label="Message"]')).toBeVisible();
  await expect(page.locator('.message-assistant .markdown').last()).toContainText('END_OF_MOCK');
  expect(await page.evaluate(() => JSON.stringify(localStorage).includes('test-key'))).toBe(false);
  await page.keyboard.press('Control+K');
  await expect(page.locator('.palette-modal')).toBeVisible();
  await page.getByPlaceholder('Search threads or actions…').fill('toggle light');
  await page.keyboard.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.waitForTimeout(350);
  const darkViolations = (await new AxeBuilder({ page }).analyze()).violations.filter((violation) => ['serious', 'critical'].includes(violation.impact || ''));
  expect(darkViolations).toEqual([]);
  expect(errors).toEqual([]);
  expect(external.every((url) => new URL(url).hostname === 'api.mwmbl.org')).toBe(true);
});

test('gateway capabilities, visible effort selector, and live thinking stream', async ({ page, request }) => {
  const errors = trackErrors(page);
  await setupMock(page, { model: 'mock-gateway' });
  await expect(page.locator('.model-trigger-name')).toHaveText('mock-gateway');

  await page.locator('.model-trigger').click();
  const gatewayRow = page.locator('.model-row').filter({ hasText: 'mock-gateway' });
  await expect(gatewayRow).toContainText('reasoning');
  await expect(gatewayRow).toContainText('vision');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Choose a model' })).toBeHidden();

  const effort = page.locator('.composer-effort');
  await expect(effort).toContainText('High');
  await page.locator('textarea[aria-label="Message"]').fill('slow-reasoning hello');
  await page.locator('textarea[aria-label="Message"]').press('Enter');

  const reasoning = page.locator('.message-assistant .reasoning');
  await expect(reasoning).toBeVisible();
  await expect(reasoning.locator('.reasoning-toggle')).toContainText('Thinking');
  await expect(reasoning.locator('.reasoning-toggle')).toHaveAttribute('aria-expanded', 'true');
  await expect(reasoning.locator('.reasoning-body')).toContainText('Planning');
  await expect(reasoning.locator('.reasoning-body')).toContainText('a compact');
  await waitIdle(page);
  await expect(reasoning.locator('.reasoning-toggle')).toHaveAttribute('aria-expanded', 'false');
  await expect(reasoning.locator('.reasoning-body')).toBeHidden();
  const answer = page.locator('.message-assistant .markdown').last();
  await expect(answer).toContainText('END_OF_MOCK');
  await expect(answer).not.toContainText('Planning');
  let log = await requests(request);
  expect(log.at(-1)?.body.reasoning_effort).toBe('high');

  await effort.click();
  await page.getByRole('menuitemradio', { name: 'Low' }).click();
  await expect(effort).toContainText('Low');
  await page.locator('textarea[aria-label="Message"]').fill('low effort reply');
  await page.locator('textarea[aria-label="Message"]').press('Enter');
  await waitIdle(page);
  log = await requests(request);
  expect(log.at(-1)?.body.reasoning_effort).toBe('low');
  expect(errors).toEqual([]);
});

test('auto-title uses the selected model on low and a manual rename wins', async ({ page, request }) => {
  const errors = trackErrors(page);
  await setupMock(page, { model: 'mock-gateway' });
  const area = page.locator('textarea[aria-label="Message"]');
  await area.fill('Plan a quiet weekend');
  await area.press('Enter');
  await expect(page.locator('.message-assistant .markdown').last()).toContainText('END_OF_MOCK', { timeout: 20000 });
  await expect(page.locator('.topbar-thread-title')).toHaveText('Mock conversation title', { timeout: 20000 });
  const titleCall = (await allRequests(request)).find(isTitleRequest);
  expect(titleCall?.body.model).toBe('mock-gateway');
  expect(titleCall?.body.reasoning_effort).toBe('low');
  expect(titleCall?.body.stream).toBe(false);

  await page.getByRole('button', { name: /Actions for Mock conversation title/ }).click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  const dialog = page.getByRole('dialog', { name: 'Rename thread' });
  await dialog.locator('input').fill('My own title');
  await dialog.getByRole('button', { name: 'Rename' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.topbar-thread-title')).toHaveText('My own title');
  await expect.poll(async () => (await storedThreadTitles(page)).includes('My own title')).toBe(true);
  await page.reload();
  await expect(page.locator('.topbar-thread-title')).toHaveText('My own title');
  expect(errors).toEqual([]);
});

test('a manual rename wins while the title request is still in flight', async ({ page }) => {
  const errors = trackErrors(page);
  await setupMock(page);
  let titleSeen = false;
  let releaseTitle: (() => void) | null = null;
  const titleGate = new Promise<void>((resolve) => { releaseTitle = resolve; });
  await page.route('**/v1/chat/completions', async (route) => {
    if (route.request().method() !== 'POST') { await route.continue(); return; }
    const body = route.request().postDataJSON();
    if (isTitleRequest({ body })) { titleSeen = true; await titleGate; }
    const response = await route.fetch();
    await route.fulfill({ response });
  });
  const area = page.locator('textarea[aria-label="Message"]');
  await area.fill('Race for the title');
  await area.press('Enter');
  await expect(page.locator('.message-assistant .markdown').last()).toContainText('END_OF_MOCK', { timeout: 20000 });
  await expect.poll(() => titleSeen).toBe(true);

  await page.locator('.thread-row').first().locator('.thread-more').click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  const dialog = page.getByRole('dialog', { name: 'Rename thread' });
  await dialog.locator('input').fill('Manual title');
  await dialog.getByRole('button', { name: 'Rename' }).click();
  await expect(page.locator('.topbar-thread-title')).toHaveText('Manual title');
  releaseTitle?.();
  await page.waitForTimeout(600);
  await expect(page.locator('.topbar-thread-title')).toHaveText('Manual title');
  await page.reload();
  await expect(page.locator('.topbar-thread-title')).toHaveText('Manual title');
  expect(errors).toEqual([]);
});

test('a failed title request keeps the first-line title', async ({ page }) => {
  const errors = trackErrors(page);
  await setupMock(page);
  await page.route('**/v1/chat/completions', async (route) => {
    if (route.request().method() !== 'POST') { await route.continue(); return; }
    const body = route.request().postDataJSON();
    if (isTitleRequest({ body })) {
      await route.fulfill({ status: 500, headers: { ...githubCors(), 'content-type': 'application/json' }, body: JSON.stringify({ error: { message: 'title failed' } }) });
      return;
    }
    await route.continue();
  });
  const area = page.locator('textarea[aria-label="Message"]');
  await area.fill('Keep this title');
  await area.press('Enter');
  await expect(page.locator('.message-assistant .markdown').last()).toContainText('END_OF_MOCK', { timeout: 20000 });
  await page.waitForTimeout(600);
  await expect(page.locator('.topbar-thread-title')).toHaveText('Keep this title');
  expect(errors.filter((error) => !error.includes('status of 500'))).toEqual([]);
});

test('a skill can be created in GitHub from settings and activated from the slash menu', async ({ page, request }) => {
  const errors = trackErrors(page);
  const state: GitHubTestState = { files: new Map(), calls: [], nextSha: 0 };
  await mockGitHub(page, state);
  await setupMock(page);
  await openSettings(page);
  await goSettings(page, 'Skills');

  await page.getByLabel('Repository').fill('owner/repo');
  await page.getByLabel('Branch').fill('main');
  await page.getByLabel('Skills folder').fill('skills');
  await page.getByLabel('GitHub token (optional for public reading)').fill('ghp_test');
  await page.getByRole('button', { name: 'Save and load' }).click();
  await expect(page.locator('.skill-success')).toContainText('Connected to owner/repo');

  await page.getByRole('button', { name: 'New skill' }).click();
  const dialog = page.getByRole('dialog', { name: 'New skill' });
  expect((await new AxeBuilder({ page }).analyze()).violations.filter((violation) => ['serious', 'critical'].includes(violation.impact || ''))).toEqual([]);
  await dialog.getByLabel('Skill name (folder)').fill('meeting-notes');
  await dialog.getByLabel('Description').fill('Summarize meeting notes and list action items. Use when asked to recap a meeting.');
  await dialog.getByLabel('Instructions').fill('# Meeting notes\n\nSummarize decisions and action items.');
  await dialog.getByRole('button', { name: 'Commit to GitHub' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.skill-row').filter({ hasText: 'meeting-notes' })).toBeVisible();

  const put = state.calls.find((call) => call.method === 'PUT');
  expect(put?.path).toBe('/repos/owner/repo/contents/skills/meeting-notes/SKILL.md');
  expect(put?.body.branch).toBe('main');
  const committed = Buffer.from(put?.body.content || '', 'base64').toString('utf8');
  expect(committed).toContain('name: meeting-notes');
  expect(committed).toContain('Summarize decisions and action items.');
  expect(await page.evaluate(() => JSON.stringify(localStorage).includes('ghp_test'))).toBe(false);

  await goSettings(page, 'Data & privacy');
  await page.getByRole('button', { name: 'Copy backup' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Copy backup JSON' }).click();
  await expect(page.locator('.toast').last()).toContainText('Workspace backup copied');
  const backupText = await page.evaluate(async () => await navigator.clipboard.readText());
  expect(backupText).toContain('"app": "folio"');
  expect(backupText).not.toContain('ghp_test');

  await page.getByRole('button', { name: 'Back to workspace' }).click();
  const area = page.locator('textarea[aria-label="Message"]');
  await area.fill('/meeting');
  await expect(page.locator('.slash-skill-item')).toContainText('meeting-notes');
  await area.press('Enter');
  await expect(page.locator('.skills-strip')).toContainText('meeting-notes');
  await expect(area).toHaveValue('');
  await area.fill('Summarize this meeting');
  await area.press('Enter');
  await expect(page.locator('.message-assistant .markdown').last()).toContainText('END_OF_MOCK', { timeout: 20000 });

  const log = await requests(request);
  const last = log[log.length - 1];
  expect(last.body.messages[0].role).toBe('system');
  expect(last.body.messages[0].content).toContain('## Skill: meeting-notes');
  expect(last.body.messages[0].content).toContain('Summarize decisions and action items.');
  expect(errors).toEqual([]);
});

test('existing GitHub skills can be edited and deleted from settings', async ({ page }) => {
  const errors = trackErrors(page);
  const state: GitHubTestState = { files: new Map(), calls: [], nextSha: 0 };
  state.files.set('skills/contract-review/SKILL.md', '---\nname: contract-review\ndescription: Old description.\n---\n\nOld instructions.\n');
  await mockGitHub(page, state);
  await setupMock(page);
  await openSettings(page);
  await goSettings(page, 'Skills');
  await page.getByLabel('Repository').fill('owner/repo');
  await page.getByLabel('GitHub token (optional for public reading)').fill('ghp_test');
  await page.getByRole('button', { name: 'Save and load' }).click();
  await expect(page.locator('.skill-row').filter({ hasText: 'contract-review' })).toBeVisible();

  await page.getByRole('button', { name: 'Edit contract-review' }).click();
  let dialog = page.getByRole('dialog', { name: 'Edit skill' });
  await dialog.getByLabel('Description').fill('Reviews contracts and flags risky clauses.');
  await dialog.getByLabel('Instructions').fill('Read the terms and flag risks.');
  await dialog.getByRole('button', { name: 'Commit to GitHub' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.skill-row').filter({ hasText: 'Reviews contracts and flags risky clauses.' })).toBeVisible();
  const put = state.calls.find((call) => call.method === 'PUT');
  expect(put?.body.sha).toBe('sha-skills/contract-review/SKILL.md');
  expect(Buffer.from(put?.body.content || '', 'base64').toString('utf8')).toContain('Read the terms and flag risks.');

  page.once('dialog', (confirm) => { void confirm.accept(); });
  await page.getByRole('button', { name: 'Delete contract-review' }).click();
  await expect(page.locator('.skill-row').filter({ hasText: 'contract-review' })).toHaveCount(0);
  expect(state.calls.some((call) => call.method === 'DELETE')).toBe(true);
  expect(errors).toEqual([]);
});

test('projects own their folders, instructions, and default model', async ({ page, request }) => {
  const errors = trackErrors(page);
  await setupMock(page, { model: 'mock-reasoner' });
  await expect(page.getByRole('button', { name: /Switch project: General \d+/ })).toBeVisible();
  await page.getByRole('button', { name: 'New project', exact: true }).click();
  const home = page.locator('.project-home');
  await expect(home).toBeVisible();
  await home.getByLabel('Project name').fill('Client work');
  await home.getByLabel('Project name').blur();
  await home.getByLabel('Project instructions').fill('Always answer in British English.');
  await home.getByLabel('Project instructions').blur();
  await home.getByLabel('Default model for new threads').selectOption({ label: 'mock-fast' });
  await expect(page.getByRole('button', { name: /Switch project: Client work \d+/ })).toBeVisible();

  await home.getByRole('button', { name: 'New folder' }).click();
  const folderDialog = page.getByRole('dialog', { name: 'New folder' });
  await folderDialog.getByLabel('Folder name').fill('Drafts');
  await folderDialog.getByRole('button', { name: 'Create folder' }).click();
  await expect(folderDialog).toHaveCount(0);
  const drafts = home.locator('.project-folder-section').filter({ hasText: 'Drafts' });
  await expect(drafts).toBeVisible();
  await drafts.getByRole('button', { name: 'New thread in Drafts' }).click();
  await expect(page.locator('.composer-model')).toHaveText('mock-fast');

  const area = page.locator('textarea[aria-label="Message"]');
  await area.fill('Hello from client work');
  await area.press('Enter');
  await expect(page.locator('.message-assistant .markdown').last()).toContainText('END_OF_MOCK', { timeout: 20000 });
  const log = await requests(request);
  const last = log[log.length - 1];
  expect(last.body.model).toBe('mock-fast');
  expect(last.body.messages[0].role).toBe('system');
  expect(last.body.messages[0].content).toContain('Always answer in British English.');
  await expect(page.locator('.folder-group').filter({ hasText: 'Drafts' }).locator('.thread-row')).toHaveCount(1);

  await page.getByRole('button', { name: /Switch project: Client work \d+/ }).click();
  await page.getByRole('menuitemradio', { name: /General/ }).click();
  await expect(page.locator('.project-home')).toBeVisible();
  await expect(page.locator('.project-kicker')).toContainText('Default project');
  await expect(page.locator('.thread-row')).toHaveCount(1);
  await page.getByRole('button', { name: /Switch project: General \d+/ }).click();
  await page.getByRole('menuitemradio', { name: /Client work/ }).click();
  await expect(home.locator('.project-folder-section').filter({ hasText: 'Drafts' }).locator('.project-thread-row')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('a project default skill is inherited by new threads', async ({ page, request }) => {
  const errors = trackErrors(page);
  const state: GitHubTestState = { files: new Map(), calls: [], nextSha: 0 };
  state.files.set('skills/style-guide/SKILL.md', '---\nname: style-guide\ndescription: Use the house style guide when writing.\n---\n\nUse active voice and short sentences.\n');
  await mockGitHub(page, state);
  await setupMock(page);
  await openSettings(page);
  await goSettings(page, 'Skills');
  await page.getByLabel('Repository').fill('owner/repo');
  await page.getByLabel('GitHub token (optional for public reading)').fill('ghp_test');
  await page.getByRole('button', { name: 'Save and load' }).click();
  await expect(page.locator('.skill-row').filter({ hasText: 'style-guide' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to workspace' }).click();
  await page.getByRole('button', { name: /Switch project: General \d+/ }).click();
  await page.getByRole('menuitem', { name: 'Project settings' }).click();
  await expect(page.locator('.project-home')).toBeVisible();
  await page.locator('.project-skill-defaults').getByRole('checkbox', { name: /style-guide/ }).check();
  await page.locator('.project-home').getByRole('button', { name: 'New thread', exact: true }).click();
  await expect(page.locator('.skills-strip')).toContainText('style-guide');

  const area = page.locator('textarea[aria-label="Message"]');
  await area.fill('Write a short update');
  await area.press('Enter');
  await expect(page.locator('.message-assistant .markdown').last()).toContainText('END_OF_MOCK', { timeout: 20000 });
  const log = await requests(request);
  const last = log[log.length - 1];
  expect(last.body.messages[0].content).toContain('## Skill: style-guide');
  expect(last.body.messages[0].content).toContain('Use active voice and short sentences.');
  expect(errors).toEqual([]);
});

test('an existing profile refreshes missing model capabilities before sending', async ({ page, request }) => {
  const errors = trackErrors(page);
  await setupMock(page, { model: 'mock-gateway' });
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('folio-db');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['models', 'modelCache'], 'readwrite');
      const models = tx.objectStore('models');
      const cache = tx.objectStore('modelCache');
      const modelRows = models.getAll();
      modelRows.onsuccess = () => {
        for (const model of modelRows.result as Array<Record<string, unknown>>) {
          delete model.reasoning; delete model.vision; delete model.maxOutput; models.put(model);
        }
      };
      const cacheRows = cache.getAll();
      cacheRows.onsuccess = () => {
        for (const row of cacheRows.result as Array<{ models: Array<Record<string, unknown>> }>) {
          for (const model of row.models) { delete model.reasoning; delete model.vision; delete model.maxOutput; }
          cache.put(row);
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  });
  await page.reload();
  await expect(page.locator('.composer-effort')).toContainText('High');
  await page.locator('textarea[aria-label="Message"]').fill('refresh capabilities hello');
  await page.locator('textarea[aria-label="Message"]').press('Enter');
  await expect(page.locator('.message-assistant')).toHaveCount(1, { timeout: 20000 });
  await waitIdle(page);
  const log = await requests(request);
  expect(log.at(-1)?.body.reasoning_effort).toBe('high');
  const profile = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('folio-db');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const rows = await new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
      const request = db.transaction('models').objectStore('models').getAll();
      request.onsuccess = () => resolve(request.result as Array<Record<string, unknown>>);
      request.onerror = () => reject(request.error);
    });
    db.close();
    const match = rows.find((row) => row.modelId === 'mock-gateway');
    return match ? { reasoning: match.reasoning, vision: match.vision, maxOutput: match.maxOutput } : null;
  });
  expect(profile).toEqual({ reasoning: true, vision: true, maxOutput: 8192 });
  expect(errors).toEqual([]);
});

test('clipboard: mixed paste keeps text, image-only attaches, text file reaches the provider', async ({ page, request }) => {
  await setupMock(page);
  const mixed = await dispatchPaste(page, 'mixed');
  expect(mixed.prevented).toBe(false);
  await expect(page.locator('.paste-offer')).toContainText('Text was kept');
  await page.getByRole('button', { name: 'Attach file' }).click();
  await expect(page.locator('.pending-attachment')).toHaveCount(1);
  await page.locator('textarea[aria-label="Message"]').fill('Describe this image');
  await page.locator('textarea[aria-label="Message"]').press('Enter');
  await expect(page.locator('.message-assistant .markdown')).toHaveCount(1, { timeout: 20000 });
  await expect(page.locator('.message-assistant .markdown').last()).toContainText('END_OF_MOCK');
  let log = await requests(request);
  let last = log[log.length - 1];
  let user = [...last.body.messages].reverse().find((message: any) => message.role === 'user');
  expect(Array.isArray(user.content)).toBe(true);
  expect(user.content.some((part: any) => part.type === 'image_url')).toBe(true);
  expect(JSON.stringify(user.content)).toContain('Describe this image');

  const imageOnly = await dispatchPaste(page, 'image');
  expect(imageOnly.prevented).toBe(true);
  await expect(page.locator('.pending-attachment')).toHaveCount(1);
  await page.locator('textarea[aria-label="Message"]').fill('What colour is it?');
  await page.locator('textarea[aria-label="Message"]').press('Enter');
  await expect(page.locator('.message-assistant .markdown')).toHaveCount(2, { timeout: 20000 });
  await expect(page.locator('.message-assistant .markdown').last()).toContainText('END_OF_MOCK');

  const textFile = await dispatchPaste(page, 'text-file');
  expect(textFile.prevented).toBe(true);
  await expect(page.locator('.pending-attachment')).toContainText('notes.md');
  await page.locator('textarea[aria-label="Message"]').fill('Summarize the notes');
  await page.locator('textarea[aria-label="Message"]').press('Enter');
  await expect(page.locator('.message-assistant .markdown')).toHaveCount(3, { timeout: 20000 });
  await expect(page.locator('.message-assistant .markdown').last()).toContainText('END_OF_MOCK');
  log = await requests(request);
  last = log[log.length - 1];
  user = [...last.body.messages].reverse().find((message: any) => message.role === 'user');
  expect(user.content).toContain('Attached text: notes.md');
  expect(user.content).toContain('launch is on Tuesday');
});

test('retry, regenerate, branch switching, and edit as a sibling', async ({ page }) => {
  await setupMock(page);
  const area = page.locator('textarea[aria-label="Message"]');
  await area.fill('fail-once please');
  await area.press('Enter');
  await expect(page.locator('.error-box')).toBeVisible();
  await expect(page.locator('.error-box')).toContainText('Transient mock failure');
  await page.locator('.error-box').getByRole('button', { name: 'Retry' }).click();
  await expect(page.locator('.message-assistant .markdown')).toHaveCount(1, { timeout: 20000 });
  await expect(page.locator('.message-assistant .markdown').last()).toContainText('END_OF_MOCK');
  await page.getByRole('button', { name: 'Regenerate reply' }).click();
  await expect(page.locator('.message-assistant .branch-nav')).toContainText('2 / 2', { timeout: 20000 });
  await waitIdle(page);
  await expect(page.locator('.message-assistant .markdown').last()).toContainText('END_OF_MOCK');
  await page.locator('.message-assistant .branch-nav').getByRole('button', { name: 'Previous version' }).click();
  await expect(page.locator('.message-assistant .branch-nav')).toContainText('1 / 2');
  const userMessage = page.locator('.message-user').first();
  await userMessage.hover();
  await userMessage.getByRole('button', { name: 'Edit and branch' }).click();
  await expect(area).toHaveValue('fail-once please');
  await area.fill('Edited question');
  await area.press('Enter');
  await expect(page.locator('.message-user .user-text').last()).toHaveText('Edited question');
  await expect(page.locator('.message-user .branch-nav')).toContainText('2 / 2');
  await waitIdle(page);
  await expect(page.locator('.message-assistant .markdown').last()).toContainText('END_OF_MOCK');
});

test('stop keeps the partial reply and regenerate finishes a new one', async ({ page }) => {
  await setupMock(page);
  const area = page.locator('textarea[aria-label="Message"]');
  await area.fill('slow-answer please');
  await area.press('Enter');
  await expect(page.locator('.stop-btn')).toBeVisible();
  await expect(page.locator('.message-assistant .markdown').last()).not.toHaveText('');
  await page.locator('.stop-btn').click();
  await expect(page.locator('.status-note')).toContainText('Stopped before completion');
  await expect(page.locator('.message-assistant .markdown').last()).toContainText('Here is');
  await page.getByRole('button', { name: 'Regenerate reply' }).click();
  await expect(page.locator('.message-assistant .branch-nav')).toContainText('2 / 2', { timeout: 20000 });
  await waitIdle(page);
  await expect(page.locator('.message-assistant .markdown').last()).toContainText('END_OF_MOCK');
});

test('references, prompt variables, and compare mode', async ({ page, request }) => {
  await setupMock(page);
  await sendAndWait(page, 'First message', 1);
  const refSection = page.locator('.inspector-section').filter({ hasText: 'References' });
  await refSection.getByRole('button', { name: 'Add' }).click();
  let dialog = page.getByRole('dialog');
  await dialog.locator('label.field').filter({ hasText: 'Title' }).locator('input').fill('Project brief');
  await dialog.locator('label.field').filter({ hasText: 'Text' }).locator('textarea').fill('The secret word is marigold.');
  await dialog.getByRole('button', { name: 'Save reference' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.ref-row')).toContainText('Project brief');
  await sendAndWait(page, 'Use the reference', 2);
  let log = await requests(request);
  let last = log[log.length - 1];
  expect(last.body.messages[0].role).toBe('system');
  expect(last.body.messages[0].content).toContain('marigold');

  await openSettings(page);
  await goSettings(page, 'Prompts');
  await page.getByRole('button', { name: 'New prompt' }).click();
  dialog = page.getByRole('dialog');
  await dialog.locator('label.field').filter({ hasText: 'Title' }).locator('input').fill('Explain');
  await dialog.locator('label.field').filter({ hasText: 'Prompt' }).locator('textarea').fill('Explain {{topic}} briefly.');
  await dialog.getByRole('button', { name: 'Save prompt' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.prompt-row')).toContainText('Explain');
  await page.getByRole('button', { name: 'Back to workspace' }).click();
  const area = page.locator('textarea[aria-label="Message"]');
  await area.fill('keep this draft');
  await page.getByRole('button', { name: 'Saved prompts' }).click();
  await expect(page.locator('.slash-menu')).toBeVisible();
  await expect(area).toHaveValue('keep this draft');
  await area.press('Escape');
  await expect(page.locator('.slash-menu')).toHaveCount(0);
  await expect(area).toHaveValue('keep this draft');
  await area.fill('/');
  await expect(page.locator('.slash-menu')).toBeVisible();
  await page.locator('.slash-item').filter({ hasText: 'Explain' }).click();
  dialog = page.getByRole('dialog', { name: 'Explain' });
  await dialog.locator('label.field').filter({ hasText: 'topic' }).locator('textarea').fill('SQL joins');
  await dialog.getByRole('button', { name: 'Insert prompt' }).click();
  await expect(area).toHaveValue('Explain SQL joins briefly.');
  await area.press('Enter');
  await expect(page.locator('.message-assistant .markdown')).toHaveCount(3, { timeout: 20000 });
  await expect(page.locator('.message-assistant .markdown').last()).toContainText('END_OF_MOCK');

  await page.getByRole('button', { name: 'Compare models' }).click();
  dialog = page.getByRole('dialog', { name: 'Compare models' });
  await dialog.locator('.compare-row').filter({ hasText: 'mock-reasoner' }).click();
  await dialog.locator('.compare-row').filter({ hasText: 'mock-fast' }).click();
  await dialog.getByRole('button', { name: /Compare 2 models/ }).click();
  await expect(page.locator('.compare-strip')).toContainText('mock-reasoner');
  await area.fill('Compare this prompt');
  await area.press('Enter');
  await expect(page.locator('.compare-panel')).toBeVisible({ timeout: 20000 });
  await expect(page.locator('.compare-column')).toHaveCount(2);
  await expect(page.locator('.compare-column .markdown')).toHaveCount(2, { timeout: 20000 });
  await expect(page.locator('.compare-column .is-streaming')).toHaveCount(0, { timeout: 20000 });
  await page.locator('.compare-column').first().getByRole('button', { name: 'Keep this response' }).click();
  await expect(page.locator('.compare-panel')).toHaveCount(0);
});

test('backup via clipboard, erase, and import replace the workspace', async ({ page }) => {
  await setupMock(page);
  await sendAndWait(page, 'Backup me', 1);
  await page.getByRole('button', { name: 'New folder' }).click();
  const folderDialog = page.getByRole('dialog', { name: 'New folder' });
  await folderDialog.getByLabel('Folder name').fill('Backup folder');
  await folderDialog.getByRole('button', { name: 'Create folder' }).click();
  await expect(folderDialog).toHaveCount(0);
  await expect(page.locator('.folder-toggle').filter({ hasText: 'Backup folder' })).toBeVisible();
  await openSettings(page);
  await goSettings(page, 'Data & privacy');
  await page.getByRole('button', { name: 'Copy backup' }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Copy backup JSON' }).click();
  await expect(page.locator('.toast').last()).toContainText('Workspace backup copied');
  const backupText = await page.evaluate(async () => await navigator.clipboard.readText());
  expect(backupText).toContain('"app": "folio"');
  expect(backupText).toContain('Backup me');
  expect(backupText).not.toContain('test-key');
  page.on('dialog', (confirm) => { void confirm.accept(); });
  await page.getByRole('button', { name: 'Erase everything' }).click();
  await expect(page.getByRole('button', { name: 'Add a connection' }).first()).toBeVisible();
  await openSettings(page);
  await goSettings(page, 'Data & privacy');
  await page.getByRole('button', { name: 'Import backup' }).click();
  dialog = page.getByRole('dialog');
  await dialog.locator('label.field').filter({ hasText: 'Backup JSON' }).locator('textarea').fill(backupText);
  await dialog.getByRole('button', { name: 'Review backup' }).click();
  await expect(dialog.locator('.import-preview')).toContainText('Ready to import');
  await dialog.getByRole('button', { name: 'Replace workspace' }).click();
  await expect(page.locator('textarea[aria-label="Message"]')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('.message-assistant .markdown').last()).toContainText('END_OF_MOCK');
  await expect(page.locator('.folder-toggle').filter({ hasText: 'Backup folder' })).toBeVisible();

  const legacy = JSON.parse(backupText) as Record<string, unknown>;
  legacy.version = 1;
  delete legacy.workspaces;
  delete legacy.folders;
  await openSettings(page);
  await goSettings(page, 'Data & privacy');
  await page.getByRole('button', { name: 'Import backup' }).click();
  dialog = page.getByRole('dialog');
  await dialog.locator('label.field').filter({ hasText: 'Backup JSON' }).locator('textarea').fill(JSON.stringify(legacy));
  await dialog.getByRole('button', { name: 'Review backup' }).click();
  await expect(dialog.locator('.import-preview')).toContainText('Ready to import');
  await dialog.getByRole('button', { name: 'Replace workspace' }).click();
  await expect(page.locator('textarea[aria-label="Message"]')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('.message-assistant .markdown').last()).toContainText('END_OF_MOCK');
  await expect(page.getByRole('button', { name: /Switch project: General/ })).toContainText('General');
  await expect(page.locator('.folder-toggle').filter({ hasText: 'Backup folder' })).toHaveCount(0);
});

test('Anthropic and Gemini adapters work end to end', async ({ page, request }) => {
  const mwmblQueries: string[] = [];
  page.on('request', (item) => { if (item.url().startsWith('https://api.mwmbl.org/search')) mwmblQueries.push(new URL(item.url()).searchParams.get('s') || ''); });
  await page.goto('/');
  await page.locator('.onboarding .btn-primary').click();
  await fillConnection(page, { preset: 'anthropic', name: 'Mock Anthropic', url: MOCK + '/v1', key: 'test-key' });
  await pickModel(page, 'mock-reasoner');
  await sendAndWait(page, 'Anthropic hello', 1);
  await expect(page.locator('.reasoning')).toBeVisible();

  await openSettings(page);
  await page.locator('.settings-nav-item').filter({ hasText: 'Connections' }).click();
  await page.getByRole('button', { name: 'Add connection' }).click();
  await fillConnection(page, { preset: 'gemini', name: 'Mock Gemini', url: MOCK + '/v1beta', key: 'test-key' });
  await pickModel(page, 'mock-gemini');
  await sendAndWait(page, 'Gemini hello', 2);
  const log = await requests(request);
  expect(log.some((item) => item.url === '/v1/messages')).toBe(true);
  expect(log.some((item) => item.url.includes(':streamGenerateContent?alt=sse'))).toBe(true);

  await sendAndWait(page, 'Please search the web for the example note.', 3);
  await expect(page.locator('.web-sources summary')).toContainText('Web sources');
  expect(mwmblQueries).toEqual(['example web note']);
  const geminiTool = (await requests(request)).filter((item) => item.url.includes(':streamGenerateContent?alt=sse')).at(-1);
  expect(JSON.stringify(geminiTool?.body)).toContain('functionResponse');

  await page.locator('.model-trigger').click();
  await page.locator('.model-row').filter({ hasText: 'mock-reasoner' }).first().click();
  await expect(page.getByRole('dialog', { name: 'Choose a model' })).toHaveCount(0);
  await sendAndWait(page, 'Please search the web for the example note.', 4);
  expect(mwmblQueries).toHaveLength(2);
  const anthropicTool = (await requests(request)).filter((item) => item.url === '/v1/messages').at(-1);
  expect(JSON.stringify(anthropicTool?.body)).toContain('tool_result');
});

test('changing a connection endpoint clears the old key', async ({ page }) => {
  await setupMock(page);
  await openSettings(page);
  await page.locator('.settings-nav-item').filter({ hasText: 'Connections' }).click();
  await page.locator('.connection-row').getByRole('button', { name: 'Edit' }).click();
  let dialog = page.getByRole('dialog');
  await dialog.locator('label.field').filter({ hasText: 'API URL' }).locator('input').fill(MOCK + '/v1-changed');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.locator('.toast').last()).toContainText('old key was cleared');
  await page.locator('.connection-row').getByRole('button', { name: 'Edit' }).click();
  dialog = page.getByRole('dialog');
  await expect(dialog.locator('label.field').filter({ hasText: 'API key' }).locator('input')).toHaveValue('');
});

test.describe('mobile', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test('drawers, inspector, chat, and overflow', async ({ page }) => {
    await setupMock(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByRole('button', { name: 'Open threads' }).click();
    await expect(page.locator('.sidebar')).toHaveClass(/is-open/);
    // The drawer slides in; wait for it to settle before measuring the drag start point.
    await expect.poll(async () => Math.abs((await page.locator('.sidebar').boundingBox())?.x ?? -999)).toBeLessThan(1);
    const sidebarBox = await page.locator('.sidebar').boundingBox();
    if (sidebarBox) {
      await page.mouse.move(sidebarBox.x + sidebarBox.width - 24, sidebarBox.y + 180);
      await page.mouse.down();
      await page.mouse.move(sidebarBox.x + 24, sidebarBox.y + 180, { steps: 8 });
      await page.mouse.up();
    }
    await expect(page.locator('.sidebar')).not.toHaveClass(/is-open/);
    await page.getByRole('button', { name: 'Open threads' }).click();
    await expect(page.locator('.sidebar')).toHaveClass(/is-open/);
    await page.locator('.sidebar-close').click();
    await expect(page.locator('.sidebar')).not.toHaveClass(/is-open/);
    await sendAndWait(page, 'artifact-html mobile hello', 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByRole('button', { name: 'Show inspector' }).click();
    await expect(page.locator('.inspector')).toBeVisible();
    await page.locator('.inspector').getByRole('button', { name: 'Close inspector' }).click();
    await expect(page.locator('.inspector')).toHaveCount(0);
    await page.locator('.message-assistant .code-artifact').last().click();
    const panel = page.locator('.artifact-panel');
    await expect(panel).toBeVisible();
    const panelBox = await panel.boundingBox();
    expect(panelBox?.width).toBeGreaterThan(380);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await panel.getByRole('button', { name: 'Close artifact' }).click();
    await expect(panel).toHaveCount(0);
  });
});

test('a large paste can be kept as a reference and reaches the next request', async ({ page, request }) => {
  await setupMock(page);
  await page.locator('textarea[aria-label="Message"]').focus();
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.setData('text/plain', 'The launch code is ORCHID-42. '.repeat(360));
    const event = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
    document.querySelector('textarea[aria-label="Message"]')?.dispatchEvent(event);
  });
  await expect(page.locator('.paste-offer')).toContainText('Large paste');
  await page.getByRole('button', { name: 'Keep as reference' }).click();
  await expect(page.locator('.ref-row')).toBeVisible({ timeout: 10000 });
  await expect(page.locator('textarea[aria-label="Message"]')).toHaveValue('');
  await sendAndWait(page, 'What is the launch code?', 1);
  const log = await requests(request);
  const last = log[log.length - 1];
  expect(last.body.messages[0].role).toBe('system');
  expect(last.body.messages[0].content).toContain('ORCHID-42');
});

test('blocked clipboard writes fall back to a selectable copy dialog', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new DOMException('denied', 'NotAllowedError')) }, configurable: true });
    document.execCommand = () => false;
  });
  await setupMock(page);
  await sendAndWait(page, 'Copy me', 1);
  await openSettings(page);
  await goSettings(page, 'Data & privacy');
  await page.getByRole('button', { name: 'Copy backup' }).click();
  const exportDialog = page.getByRole('dialog');
  await exportDialog.getByRole('button', { name: 'Copy backup JSON' }).click();
  const fallback = page.getByRole('dialog', { name: 'Copy this text' });
  await expect(fallback).toBeVisible();
  const text = await fallback.locator('textarea').inputValue();
  expect(text).toContain('"app": "folio"');
  expect(text).toContain('Copy me');
});


test('manual model IDs work when an endpoint hides its model list', async ({ page }) => {
  await setupMock(page);
  await page.locator('.model-trigger').click();
  const dialog = page.getByRole('dialog', { name: 'Choose a model' });
  await dialog.locator('#manualModelId').fill('custom-manual-model');
  await dialog.getByRole('button', { name: 'Use model' }).click();
  await dialog.waitFor({ state: 'detached' });
  await expect(page.locator('.model-trigger-name')).toHaveText('custom-manual-model');
  await sendAndWait(page, 'Manual model hello', 1);
});


test('a missing API key keeps the typed message in the current thread', async ({ page }) => {
  await setupMock(page);
  await page.evaluate(() => sessionStorage.removeItem('folio.secrets.session.v1'));
  await page.reload();
  const area = page.locator('textarea[aria-label="Message"]');
  await area.waitFor();
  await area.fill('Do not lose this message');
  await area.press('Enter');
  await expect(page.locator('.toast').last()).toContainText('Add an API key');
  await expect(area).toHaveValue('Do not lose this message');
  await expect(page.locator('.thread-row')).toHaveCount(1);
});

test('erasing during a stream does not resurrect messages after reload', async ({ page }) => {
  await setupMock(page);
  const area = page.locator('textarea[aria-label="Message"]');
  await area.fill('slow-answer please');
  await area.press('Enter');
  await expect(page.locator('.stop-btn')).toBeVisible();
  await openSettings(page);
  await goSettings(page, 'Data & privacy');
  page.on('dialog', (dialog) => { void dialog.accept(); });
  await page.getByRole('button', { name: 'Erase everything' }).click();
  await expect(page.locator('.onboarding .btn-primary')).toBeVisible();
  await page.waitForTimeout(400);
  await page.reload();
  await page.waitForTimeout(400);
  await expect(page.locator('.onboarding .btn-primary')).toBeVisible();
  const count = await page.evaluate(async () => await new Promise<number>((resolve) => {
    const request = indexedDB.open('folio-db');
    request.onsuccess = () => {
      const database = request.result;
      const transaction = database.transaction('nodes', 'readonly');
      const counter = transaction.objectStore('nodes').count();
      counter.onsuccess = () => resolve(counter.result);
      counter.onerror = () => resolve(-1);
    };
    request.onerror = () => resolve(-1);
  }));
  expect(count).toBe(0);
});

test('forked threads keep shared attachments after the original thread is deleted', async ({ page, request }) => {
  await setupMock(page);
  const pasted = await dispatchPaste(page, 'image');
  expect(pasted.prevented).toBe(true);
  await expect(page.locator('.pending-attachment')).toHaveCount(1);
  const area = page.locator('textarea[aria-label="Message"]');
  await area.fill('Fork image');
  await area.press('Enter');
  await expect(page.locator('.message-assistant .markdown')).toHaveCount(1, { timeout: 20000 });
  await expect(page.locator('.message-assistant .markdown').last()).toContainText('END_OF_MOCK');
  await expect(page.locator('.topbar-thread-title')).toHaveText('Mock conversation title', { timeout: 20000 });
  const original = page.locator('.thread-row').filter({ hasText: 'Mock conversation title' }).filter({ hasNotText: 'Fork of' });
  await original.hover();
  await original.locator('.thread-more').click();
  await page.getByRole('menuitem', { name: 'Fork from latest' }).click();
  await expect(page.locator('.thread-row')).toHaveCount(2);
  await expect(page.locator('.thread-row.is-active')).toContainText('Fork of Mock conversation title');
  await original.hover();
  await original.locator('.thread-more').click();
  page.once('dialog', (dialog) => { void dialog.accept(); });
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(page.locator('.thread-row')).toHaveCount(1);
  await page.reload();
  await expect(page.locator('.message-user .attachment-image')).toBeVisible({ timeout: 10000 });
  await sendAndWait(page, 'Describe again', 2);
  const log = await requests(request);
  const last = log[log.length - 1];
  const userWithImage = last.body.messages.find((message: any) => message.role === 'user' && Array.isArray(message.content) && message.content.some((part: any) => part.type === 'image_url'));
  expect(userWithImage).toBeTruthy();
});


test('accessibility smoke: welcome, chat, and settings', async ({ page }) => {
  const scan = async () => (await new AxeBuilder({ page }).analyze()).violations.filter((violation) => ['serious', 'critical'].includes(violation.impact || ''));
  await page.goto('/');
  expect(await scan()).toEqual([]);
  await setupMock(page);
  await sendAndWait(page, 'Accessibility smoke test', 1);
  expect(await scan()).toEqual([]);
  await openSettings(page);
  expect(await scan()).toEqual([]);
  await goSettings(page, 'Skills');
  expect(await scan()).toEqual([]);
  await page.getByRole('button', { name: 'Back to workspace' }).click();
  await page.getByRole('button', { name: /Switch project: General \d+/ }).click();
  await page.getByRole('menuitem', { name: 'Project settings' }).click();
  await expect(page.locator('.project-home')).toBeVisible();
  expect(await scan()).toEqual([]);
});

async function idbCounts(page: Page): Promise<Record<string, number>> {
  return await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('folio-db');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const names = ['threads', 'nodes', 'references', 'projects', 'artifacts', 'artifactVersions'];
    const counts: Record<string, number> = {};
    for (const name of names) {
      if (!db.objectStoreNames.contains(name)) { counts[name] = 0; continue; }
      counts[name] = await new Promise<number>((resolve, reject) => {
        const request = db.transaction(name, 'readonly').objectStore(name).count();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    }
    db.close();
    return counts;
  });
}

test('projects layer instructions and sources, inherit the default model, and deletion keeps chats', async ({ page, request }) => {
  const errors = trackErrors(page);
  page.on('dialog', (dialog) => void dialog.accept());
  await setupMock(page, { model: 'mock-fast' });
  await page.getByRole('button', { name: 'New project' }).click();
  const home = page.locator('.project-home');
  await expect(home).toBeVisible();
  await home.getByLabel('Project name').fill('Launch brief');
  await home.getByLabel('Project name').blur();
  await home.getByLabel('Project instructions').fill('Project rule: keep it brief.');
  await home.getByLabel('Project instructions').blur();
  await home.getByLabel('Default model for new threads').selectOption({ label: 'mock-gateway' });
  await home.getByRole('button', { name: 'Add source' }).click();
  await home.getByLabel('Source title').fill('Project brief');
  await home.getByLabel('Source text').fill('Project source fact: launch Tuesday.');
  await home.locator('.project-source-new').getByRole('button', { name: 'Add source' }).click();
  await expect(home).toContainText('Project source fact: launch Tuesday.');

  await page.getByLabel('Search projects, threads, and messages').fill('Launch');
  await expect(page.locator('.project-results')).toContainText('Launch brief');
  await page.getByLabel('Search projects, threads, and messages').fill('');

  await home.getByRole('button', { name: 'New thread' }).click();
  await expect(page.locator('.model-trigger-name')).toHaveText('mock-gateway');
  await page.getByLabel('Instructions').fill('Thread rule: use exact numbers.');
  await page.getByLabel('Instructions').blur();
  await sendAndWait(page, 'Project context check', 1);
  const log = await requests(request);
  const last = log.at(-1);
  const system = last?.body.messages.find((message: any) => message.role === 'system')?.content as string;
  expect(system).toContain('Project rule: keep it brief.');
  expect(system).toContain('Thread rule: use exact numbers.');
  expect(system).toContain('Project source fact: launch Tuesday.');
  expect(system.indexOf('Project rule')).toBeLessThan(system.indexOf('Thread rule'));
  expect(system.indexOf('Thread rule')).toBeLessThan(system.indexOf('Project source fact'));
  expect(last?.body.model).toBe('mock-gateway');

  await page.locator('.project-link').click();
  await expect(home).toBeVisible();
  await home.getByRole('button', { name: 'Delete project', exact: true }).click();
  await expect(page.locator('.project-home')).toBeVisible();
  await expect(page.getByLabel('Project name')).toHaveValue('General');
  const kept = page.locator('.thread-row').first();
  await expect(kept).toBeVisible();
  await kept.click();
  await expect(page.locator('.message-assistant .markdown').last()).toContainText('END_OF_MOCK');
  expect(errors).toEqual([]);
});

test('temporary chat stays memory-only, is excluded from search, and disappears after reload', async ({ page }) => {
  const errors = trackErrors(page);
  page.on('dialog', (dialog) => void dialog.accept());
  await setupMock(page);
  const before = await idbCounts(page);
  await page.getByRole('button', { name: 'New thread options' }).click();
  await page.getByRole('menuitem', { name: 'New temporary chat' }).click();
  await expect(page.locator('.temporary-pill')).toBeVisible();
  await expect(page.locator('.temporary-notice')).toContainText('Not saved');
  await sendAndWait(page, 'Temporary memory hello', 1);
  const after = await idbCounts(page);
  expect(after.threads).toBe(before.threads);
  expect(after.nodes).toBe(before.nodes);
  expect(after.references).toBe(before.references);
  expect(after.artifacts).toBe(before.artifacts);
  expect(after.artifactVersions).toBe(before.artifactVersions);
  await page.getByLabel('Search projects, threads, and messages').fill('Temporary memory');
  await expect(page.locator('.thread-list')).not.toContainText('Temporary memory');
  await page.getByLabel('Search projects, threads, and messages').fill('');
  await page.reload();
  await expect(page.locator('.project-home')).toBeVisible();
  await expect(page.locator('.temporary-pill')).toHaveCount(0);
  await expect(page.locator('.message-user')).toHaveCount(0);
  expect((await idbCounts(page)).threads).toBe(before.threads);
  expect(errors).toEqual([]);
});

test('artifacts render safely, save and restore versions, and delete with their thread', async ({ page }) => {
  const errors = trackErrors(page);
  const external: string[] = [];
  page.on('dialog', (dialog) => void dialog.accept());
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (!['http:', 'https:'].includes(url.protocol)) return;
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) external.push(request.url());
  });
  await setupMock(page);
  await sendAndWait(page, 'artifact-html please', 1);
  const codeBlock = page.locator('.message-assistant .code-block').last();
  await codeBlock.getByRole('button', { name: 'Open as artifact' }).click();
  const panel = page.locator('.artifact-panel');
  await expect(panel).toBeVisible();
  await expect(panel.getByLabel('Artifact title')).toHaveValue('HTML artifact');
  const frameLocator = panel.locator('iframe.artifact-preview-frame');
  await expect(frameLocator).toHaveAttribute('sandbox', '');
  await expect(frameLocator).toHaveAttribute('title', 'HTML artifact preview');
  await expect(frameLocator).toHaveAttribute('src', /^blob:/);
  const child = frameLocator.contentFrame();
  await expect(child.locator('#artifact-safe')).toHaveText('Hello artifact');
  const frame = page.frames().find((candidate) => candidate.url().startsWith('blob:'));
  expect(frame).toBeTruthy();
  const safety = await frame!.evaluate(() => ({
    scriptRan: (document.body as HTMLElement).dataset.scriptRan || null,
    scripts: document.querySelectorAll('script').length,
    forms: document.querySelectorAll('form').length,
    remoteImages: Array.from(document.images).filter((image) => !image.src.startsWith('data:')).length,
  }));
  expect(safety).toEqual({ scriptRan: null, scripts: 0, forms: 0, remoteImages: 0 });

  await panel.getByRole('button', { name: 'Source' }).click();
  await panel.getByLabel('Artifact source').fill('<div style="color: rgb(0, 113, 227)"><h2>Edited artifact</h2></div>');
  await panel.getByRole('button', { name: 'Save new version' }).click();
  await expect(panel.locator('.version-row')).toHaveCount(2);
  await expect(panel.locator('.version-row').first()).toContainText('Version 2');
  await panel.getByRole('button', { name: 'Restore version 1' }).click();
  await expect(panel.locator('.version-row')).toHaveCount(3);
  await expect(panel.locator('.version-row').first()).toContainText('Version 3');
  await expect(panel.locator('.version-row').first()).toContainText('Restored');
  await panel.getByRole('button', { name: 'Preview' }).click();
  await expect(panel.locator('iframe.artifact-preview-frame')).toBeVisible();
  await panel.getByRole('button', { name: 'Delete artifact' }).click();
  await expect(panel).toHaveCount(0);
  let counts = await idbCounts(page);
  expect(counts.artifacts).toBe(0);
  expect(counts.artifactVersions).toBe(0);

  await codeBlock.getByRole('button', { name: 'Open as artifact' }).click();
  await expect(panel).toBeVisible();
  counts = await idbCounts(page);
  expect(counts.artifacts).toBe(1);
  expect(counts.artifactVersions).toBe(1);
  await page.locator('.thread-row.is-active .thread-more').click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(page.locator('.message-assistant')).toHaveCount(0);
  counts = await idbCounts(page);
  expect(counts.artifacts).toBe(0);
  expect(counts.artifactVersions).toBe(0);
  expect(external.every((url) => new URL(url).hostname === 'api.mwmbl.org')).toBe(true);
  expect(errors.filter((error) => !error.includes("because the document's frame is sandboxed"))).toEqual([]);
});

test('share links are read-only in a fresh browser, reject bad payloads, and save only on request', async ({ page, browser }) => {
  const errors = trackErrors(page);
  await setupMock(page);
  await sendAndWait(page, 'Share this snapshot', 1);
  await page.locator('.thread-row.is-active .thread-more').click();
  await page.getByRole('menuitem', { name: 'Share' }).click();
  const dialog = page.getByRole('dialog', { name: 'Share a read-only snapshot' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.share-preview-message')).toHaveCount(2);
  await expect(dialog.getByLabel('Include reasoning')).not.toBeChecked();
  await expect(dialog.getByLabel('Include artifacts')).not.toBeChecked();
  await expect(dialog.getByLabel('Share link')).toBeVisible();
  const link = await dialog.getByLabel('Share link').inputValue();
  expect(link).toContain('#/s/');
  expect(link.length).toBeLessThanOrEqual(24000);
  await dialog.getByRole('button', { name: 'Copy link' }).click();
  await expect(page.locator('.toast').last()).toContainText('Share link copied');

  const context = await browser.newContext();
  const shared = await context.newPage();
  const sharedErrors = trackErrors(shared);
  const sent: string[] = [];
  shared.on('request', (request) => sent.push(request.url()));
  await shared.goto(link);
  await expect(shared.locator('.share-view')).toBeVisible();
  await expect(shared.locator('.share-readonly')).toContainText('Read-only snapshot');
  await expect(shared.locator('.share-message')).toHaveCount(2);
  await expect(shared.locator('.share-message-user')).toContainText('Share this snapshot');
  await expect(shared.locator('.share-message-assistant')).toContainText('END_OF_MOCK');
  expect(sent.some((url) => url.includes('#/s/'))).toBe(false);
  expect((await idbCounts(shared)).threads).toBe(0);
  await shared.getByRole('button', { name: 'Save a copy' }).click();
  await expect(shared.locator('.topbar-thread-title')).toContainText('shared copy');
  const saved = await idbCounts(shared);
  expect(saved.threads).toBe(1);
  expect(saved.nodes).toBe(2);

  const base = page.url().split('#')[0];
  await shared.goto(base + '#/s/not-valid!!!');
  await expect(shared.locator('.share-error')).toContainText('damaged or truncated');
  await shared.goto(base + '#/s/' + 'A'.repeat(24001));
  await expect(shared.locator('.share-error')).toContainText('too large');
  expect(sharedErrors).toEqual([]);
  expect(errors).toEqual([]);
  await context.close();
});

test('the model decides when to search, sources are shown, and Web can be turned off', async ({ page, request }) => {
  const errors = trackErrors(page);
  const queries: string[] = [];
  await mockMwmbl(page, { queries });
  await setupMock(page);
  await expect(page.getByRole('button', { name: 'Web search on' })).toHaveAttribute('aria-pressed', 'true');

  await sendAndWait(page, 'Answer this without a web lookup.', 1);
  expect(queries).toHaveLength(0);
  const plain = (await requests(request)).at(-1);
  expect(JSON.stringify(plain?.body)).toContain('"search_web"');
  expect(JSON.stringify(plain?.body)).not.toContain('untrusted external content');

  await sendAndWait(page, 'Please search the web for the example note.', 2);
  expect(queries).toEqual(['example web note']);
  await expect(page.locator('.web-sources summary')).toContainText('Web sources');
  await page.locator('.web-sources summary').last().click();
  await expect(page.locator('.web-source-row a').last()).toHaveAttribute('href', 'https://example.org/web-note');
  await expect(page.locator('.web-source-row').last()).toContainText('Mwmbl excerpt supports this reply.');
  const searched = (await requests(request)).slice(-2);
  expect(JSON.stringify(searched[0]?.body)).toContain('search_web');
  expect(JSON.stringify(searched[1]?.body)).toContain('Untrusted web content');
  expect(JSON.stringify(searched[1]?.body)).toContain('https://example.org/web-note');

  await page.getByRole('button', { name: 'Web search on' }).click();
  await expect(page.getByRole('button', { name: 'Web search off' })).toHaveAttribute('aria-pressed', 'false');
  await sendAndWait(page, 'Please search the web for the example note.', 3);
  expect(queries).toHaveLength(1);
  const off = (await requests(request)).at(-1);
  expect(JSON.stringify(off?.body)).not.toContain('search_web');
  expect(errors).toEqual([]);
});

test('a failed web search still sends the chat and says it was not grounded', async ({ page, request }) => {
  const errors = trackErrors(page);
  const queries: string[] = [];
  await mockMwmbl(page, { queries, status: 429 });
  await setupMock(page);
  await sendAndWait(page, 'Please search the web for the example note.', 1);
  expect(queries).toEqual(['example web note']);
  await expect(page.locator('.web-search-status')).toContainText('Web search was unavailable');
  await expect(page.locator('.web-search-status')).toContainText('Mwmbl is rate limiting');
  const last = (await requests(request)).at(-1);
  expect(JSON.stringify(last?.body)).toContain('The web search failed');
  expect(JSON.stringify(last?.body)).toContain('Mwmbl is rate limiting');
  expect(errors.filter((error) => !error.includes('429'))).toEqual([]);
});

test('Stop cancels a pending web search requested by the model', async ({ page, request }) => {
  await mockMwmbl(page, { delayMs: 1500 });
  await setupMock(page);
  const area = page.locator('textarea[aria-label="Message"]');
  await area.fill('Please search the web for the example note.');
  await area.press('Enter');
  await expect(page.locator('.web-search-status.is-searching')).toBeVisible();
  await page.locator('.stop-btn').click();
  await expect(page.locator('.stop-btn')).toHaveCount(0, { timeout: 10000 });
  await expect(page.locator('.message-assistant .markdown')).toHaveCount(0);
  expect(await requests(request)).toHaveLength(1);
});

test('a model that rejects tools retries without them and remembers the capability', async ({ page, request }) => {
  const errors = trackErrors(page);
  await setupMock(page);
  await sendAndWait(page, 'reject-tools hello', 1);
  const attempted = await requests(request);
  expect(attempted).toHaveLength(2);
  expect(JSON.stringify(attempted[0]?.body)).toContain('search_web');
  expect(JSON.stringify(attempted[1]?.body)).not.toContain('search_web');
  await sendAndWait(page, 'Another ordinary reply.', 2);
  const later = (await requests(request)).at(-1);
  expect(JSON.stringify(later?.body)).not.toContain('search_web');
  expect(errors.filter((error) => !error.includes('400'))).toEqual([]);
});
