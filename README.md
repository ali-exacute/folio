# Folio

A quiet, clipboard-first AI workspace for your own API keys and endpoints. Static files only, no backend, no accounts, no telemetry. Built to be usable from GitHub Pages even when the browser only lets you paste text and images.

![Folio chat workspace in the light theme](docs/screenshots/chat-light.png)

## What it does

- **Bring your own endpoint.** OpenAI-compatible Chat Completions, Anthropic Messages, and Google Gemini are supported. Presets cover OpenAI, DeepSeek, OpenRouter, Groq, Anthropic, Gemini, Mistral, xAI, Together, Ollama, LM Studio, Azure-style gateways, and a custom URL.
- **Clipboard is the first-class input.** Paste text into the composer, paste an image, paste a text file, or open the attachment sheet and paste there. Mixed clipboard contents never swallow the text. A file picker, drag and drop, downloads, and popups are optional, never required.
- **A conversation is a tree.** Regenerate a reply, edit a user message as a new branch, walk sibling versions, fork the active path into a new thread, and compare two or three models side by side. Every reply is kept as a branch until you choose what stays active.
- **Context you can inspect.** Per-thread instructions, reusable pasted references, a token-budget estimate, per-model context/output limits, optional prices, actual provider usage, and a redacted preview of the next request.
- **Workspaces and folders.** Keep related threads in local workspaces with their own instructions, default model, default skills, and folders. Workspaces stay in this browser.
- **Skills from GitHub.** Read Agent Skills from your repository, create and edit `SKILL.md` files from Settings → Skills with a fine-grained token, and activate them from the composer slash menu. Skills are instructions only; Folio does not execute their scripts.
- **Useful reuse.** Saved prompts with double-brace variables and a slash menu, search across messages and branches, pin and archive, copy a transcript as Markdown, and clipboard-first workspace backups. New threads get a title from the selected model at Low effort after the first reply; rename it any time.
- **Built to survive.** Threads, message nodes, references, prompts, workspaces, folders, connections, and attachments live in IndexedDB. A reload in the middle of a stream keeps the partial reply as an interrupted branch. If saving becomes unavailable, a persistent banner says so instead of pretending the data is safe.
- **A deliberate interface.** A cool-paper editorial workbench with a dark counterpart, local Newsreader/Manrope/JetBrains Mono fonts, keyboard shortcuts, a command palette, focus-trapped dialogs, reduced-motion support, and mobile drawers.

## Use it on GitHub Pages

The repository root contains the existing reference apps, so the Pages workflow builds only the new `folio/` folder.

1. Push this repository to GitHub on the `main` branch.
2. Open **Settings → Pages** and set **Build and deployment → Source** to **GitHub Actions**.
3. Run the **Deploy Folio to GitHub Pages** workflow, or push a change under `folio/`. The included workflow is `.github/workflows/folio-pages.yml`.
4. Open the published `https://<user>.github.io/<repo>/` URL.

The app uses relative asset paths, so it works at a user-site root or a project subpath. There is no build secret. The build output is `folio/dist/`.

The Pages workflow runs the checks before deploying: type-checking, unit tests, Playwright browser tests, and the production build under a repository subpath. A separate **Check Folio** workflow runs the same checks for pushes and pull requests.

## Connect a model

1. Press **Add a connection**.
2. Choose a preset or leave **Custom endpoint**.
3. Paste the API URL and key. The URL can be a host, an API root, or a full chat endpoint. Never put a key in the URL.
4. Press **Test connection** to call the model list. Saving also loads models and opens the picker. If an endpoint hides `/models`, type a model ID in the picker.
5. Pick a model. Use the inspector's **Generation** tab to set context window, max output, vision/reasoning flags, and optional prices.

For reasoning-capable models, Folio reads the endpoint's model metadata and shows an **Effort** selector (Low, Medium, High) in the composer. New threads default to High, and you can change it before the first message. Reasoning streams in a separate live panel while the model thinks, then folds into a collapsed **Reasoning** disclosure when the answer starts. If an older saved profile is missing capability metadata, Folio refreshes it on the next send.

Keys stay in the browser tab by default (`sessionStorage`), so a reload keeps them. **Remember this key on this device** moves them to IndexedDB for persistence. A key is bound to its connection's endpoint: changing protocol, base URL, or auth clears the old key and custom headers. Keys are never put in URLs, request previews, or backups unless you explicitly include them.

### CORS is the one real hosting constraint

GitHub Pages serves files; it cannot proxy API calls. The browser calls the endpoint directly. That endpoint, or a gateway in front of it, must allow the page's origin and the auth headers it sends (`Authorization`, `x-api-key`, `x-goog-api-key`, etc.). A failed fetch shows a message explaining this. Some local servers need an explicit CORS origin (for example, Ollama's `OLLAMA_ORIGINS`). There is no bundled proxy and no server-side secret.

## Skills on GitHub

Skills are Agent Skills-compatible folders under `skills/<name>/SKILL.md` in your repository (the branch and folder are configurable). Open **Settings → Skills**, enter the repository, and optionally add a fine-grained GitHub token. For writing, the token needs **Contents: Read and write** and **Metadata: Read** access to that one repository. Public skills can be read without a token. The Pages workflow bakes the repository name into the build, so hosted Folio already knows where to look.

The app calls GitHub's Contents API directly: no clone, no backend, and no download step. Saving commits `SKILL.md` to GitHub; deleting commits its removal. Activate a skill from the `/` menu or the inspector. Workspace defaults are inherited by their threads. If an active skill cannot be loaded, sending is blocked rather than silently dropping it. Scripts, `references/`, and `assets/` are not run or expanded by Folio.

## Horizon and other locked-down browsers

The interface is built around what still works when file pickers, downloads, popups, and external assets do not:

- Paste into the message box with Ctrl/Cmd+V or the browser's paste command. A pasted image is decoded, validated, resized, and attached. Plain text uses the browser's native paste, including undo and line breaks.
- When the clipboard contains both text and an image, the text stays in the message and a non-blocking offer lets you attach the image.
- The paperclip opens a paste-first **Add an attachment** sheet. Browsing files is a secondary button there. Plain text pasted into that sheet becomes a text attachment.
- Backup export copies JSON to the clipboard. Import accepts pasted JSON. If clipboard writes are blocked, a dialog opens with the text preselected so Ctrl/Cmd+C can finish the job.
- Markdown links open in a new tab when the browser allows it. There are no QR codes, install prompts, or popup-only flows.

No browser test can reproduce Horizon's clipboard bridge exactly. The repository includes a manual checklist in [Manual Horizon pass](#manual-horizon-pass).

## Privacy and data

- Runtime network traffic goes only to the API origins you configure and, when Skills are configured, GitHub's API. There are no analytics, trackers, remote fonts, CDNs, or favicon fetches.
- A strict Content-Security-Policy is injected into production builds. Scripts are self-hosted; there is no inline script in production. Model output is rendered as Markdown with raw HTML disabled, links are scheme-checked, and KaTeX trust is off.
- Threads, nodes, references, prompts, workspaces, folders, connections, model profiles, and attachments are stored in the browser's IndexedDB. Only non-secret appearance and repository preferences are mirrored to localStorage for pre-paint theme selection.
- A static site cannot protect a key from someone with access to the browser or from an XSS bug in a dependency. Use a scoped key, keep the app on a dedicated origin/custom domain when that matters, and do not use shared machines for persistent keys.
- GitHub Pages sites under the same `<user>.github.io` origin share browser storage. This app namespaces its database, but it cannot isolate it from another project on that origin.
- **Erase everything** stops active requests, clears IndexedDB, clears session secrets, and resets the workspace. **Import backup** replaces the workspace after confirmation. Backups include text attachments and workspaces/folders; keys, custom auth headers, sensitive query values, images, and the GitHub token are excluded unless you tick the secret/image boxes. The GitHub token is never included in a backup.

## Run locally

Requires Node 24, which is pinned in `.nvmrc` and used by CI. The dependency tree also supports Node 22.12+ or 26+.

```powershell
cd folio
npm install
npm run dev
```

Open the URL printed by Vite, usually `http://127.0.0.1:4173/`.

```powershell
npm run check      # type-check, unit tests, production build
npm run test       # Vitest only
npm run test:e2e   # Playwright against the bundled mock provider
npm run test:subpath # build and smoke-test under /folio/ with the strict CSP
npm run build      # static production output in dist/
```

The Playwright config starts the local mock provider and the Vite dev server automatically. On Windows it uses an installed Edge if present. On Linux or macOS, install Chromium once before running browser tests:

```powershell
npx playwright install chromium   # add --with-deps on Linux
```

Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to another Chromium binary if needed. On CI it uses Playwright Chromium.

### What the tests cover

- **Unit:** SSE chunk boundaries and multiline events, URL normalization and auth headers, OpenAI/Anthropic/Gemini request shapes, gateway capability discovery, reasoning-effort defaults, token estimates, conversation-tree operations, clipboard classification, image signature sniffing, prompt variables, model-key identity, generated-title normalization, skill frontmatter validation, UTF-8 base64, and GitHub commit conflict handling.
- **Browser (Playwright):** first-run connection, model discovery and manual IDs, gateway reasoning metadata, live thinking, themed effort menu, saved-profile capability refresh, generated titles and manual rename, skill authoring/activation and workspace default skills, workspace instructions/default model and folders, streaming Markdown, code, tables, persistence, command palette and theme toggle, mixed/image/text-file paste, provider payload inspection, stop and retry, regenerate and branch switching, edit as a sibling, references, prompt variables, compare mode, clipboard backup/erase/import round trip, blocked clipboard fallback, large-paste references, failed-send draft retention, fork attachment retention, erase-during-stream recovery, endpoint key clearing, Anthropic and Gemini streaming, mobile drawers and overflow, and axe accessibility smoke checks in light and dark themes.

## Manual Horizon pass

Run these in the real Horizon session, because the local browser cannot reproduce its clipboard bridge or iframe policy:

1. Open the GitHub Pages URL. Confirm fonts and layout load with no external font/CDN requests.
2. Paste a URL and key into the connection dialog. Confirm the key field is masked. Test the connection.
3. Copy a Snipping Tool screenshot and paste it into the composer. Confirm a thumbnail appears, send it, and confirm the provider sees the image.
4. Copy text plus an image from Word/Excel/a web page and paste. Confirm the text remains in the message and an attachment offer appears. Attach the image if wanted.
5. Paste a long document. Choose **Keep as reference**; confirm it appears in the inspector and is included on the next request.
6. Try saving a backup with Ctrl+C, then import it into a clean tab. If clipboard writes are denied, confirm the selectable-text dialog appears.
7. Confirm file browsing/downloads can be ignored for all essential flows.
8. Send a prompt, reload while it streams, and confirm the partial branch is visible and can be retried.
9. Open the sidebar and inspector on a narrow window, close them, and confirm no horizontal scrolling.

## Project shape

```text
folio/
  src/
    components/           modal, Markdown, attachment view, toasts
    features/
      connections/        connection editor and model picker
      chat/               sidebar, top bar, messages, composer, compare
      inspector/          context budget, references, generation, activity
      prompts/            prompt library
      settings/           settings sections
      backup/             clipboard backup, import, erase
      palette/            command palette
      shortcuts/          shortcut sheet
      compare/            compare-model picker
    lib/
      providers/          three protocol adapters, URL/auth rules, SSE, transport
      storage/            Dexie schema, secrets, backups, attachment cache
      chat/               tree helpers, request preparation, runtime, export
      clipboard/          paste classification
      images/             decode, validate, resize, encode
      ui/                 copy fallback
    store/                Zustand state and persistence actions
    styles/               design tokens and layout
  tests/unit/             Vitest
  tests/e2e/              Playwright, mock provider, subpath smoke
  public/                 theme boot script, favicon, .nojekyll
```

The root `.github/workflows/` files are the only required additions outside this folder. The two older apps remain untouched as reference material.

## Non-goals and honest limits

No backend, proxy, accounts, cloud sync, or server-held secrets. No tool/function calling, MCP, web search, code execution, artifact previews, OCR, PDF parsing, vector search, or general automatic summarization. Skills are instructions only; their scripts are not executed. Context is never silently trimmed: when a known context window would be exceeded, sending is blocked and the inspector shows the breakdown. Model capabilities and prices come from the endpoint when available and are otherwise user-editable; Folio does not fetch a price list. Titles use one extra Low-effort call to the selected model after the first reply, falling back to the first user line; rename any time.

Some providers do not support browser CORS at all. That is a hosting/provider limitation, not something a static page can fix. If the host strips image bytes from the clipboard, the app explains the limitation but cannot bypass it.

## Screenshots

| | |
| --- | --- |
| ![Welcome](docs/screenshots/welcome.png) | ![Model picker](docs/screenshots/models.png) |
| ![Dark theme](docs/screenshots/chat-dark.png) | ![Mobile](docs/screenshots/mobile.png) |
