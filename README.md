# Folio

A quiet, clipboard-first AI workspace for your own API keys and endpoints. Static files only, no backend, no accounts, no telemetry. Built to be usable from GitHub Pages even when the browser only lets you paste text and images.

![Folio chat workspace in the light theme](docs/screenshots/chat-light.png)

## What it does

- **Bring your own endpoint.** OpenAI-compatible Chat Completions, Anthropic Messages, and Google Gemini are supported. Presets cover OpenAI, DeepSeek, OpenRouter, Groq, Anthropic, Gemini, Mistral, xAI, Together, Ollama, LM Studio, Azure-style gateways, and a custom URL.
- **Clipboard is the first-class input.** Paste text into the composer, paste an image, paste a text file, or open the attachment sheet and paste there. Mixed clipboard contents never swallow the text. A file picker, drag and drop, downloads, and popups are optional, never required.
- **A conversation is a tree.** Regenerate a reply, edit a user message as a new branch, walk sibling versions, fork the active path into a new thread, and compare two or three models side by side. Every reply is kept as a branch until you choose what stays active.
- **Context you can inspect.** Project and per-thread instructions compose in order, followed by active skills, then enabled project and thread references. A token-budget estimate, per-model context/output limits, optional prices, actual provider usage, and a redacted preview of the next request keep it legible.
- **Model-chosen web search, no setup.** Web is on by default and gives the model a `search_web` tool backed by [Mwmbl](https://mwmbl.org), a free community search index. The model decides whether a question needs a search, writes its own focused queries, and can search more than once per reply (bounded to four search rounds and six queries). Up to five excerpts per query return as untrusted evidence, and the reply shows its sources. Turn Web off to remove the tool and block all Mwmbl requests. If Mwmbl is unavailable or results do not fit the context, the reply still completes and says it was not grounded. Search uses excerpts, not full-page browsing.
- **Projects and folders.** Projects are the top level. Each has its own instructions, reusable sources, default model, default skills, accent colour, and folders. The built-in **General** project always exists and can’t be deleted. A compact project switcher in the sidebar shows only the current project’s folders and threads; folder headers can start a thread inside that folder. Deleting another project moves its threads to General and removes its folders and sources, never its chats.
- **Temporary chats.** Start a memory-only chat that never enters IndexedDB, backups, search, or project lists. Folio warns before you leave one, and a reload discards it.
- **Skills from GitHub.** Read Agent Skills from your repository, create and edit `SKILL.md` files from Settings → Skills with a fine-grained token, and activate them from the composer slash menu. Skills are instructions only; Folio does not execute their scripts.
- **Artifacts.** Turn a completed code block into an HTML, SVG, Markdown, or code artifact. Every edit and restore adds an immutable numbered version, and a model revision can be accepted as a new version. HTML and SVG previews are sanitized with DOMPurify and rendered in a sandboxed `blob:` iframe under a restrictive CSP.
- **Share read-only links.** Pack the active branch, optional reasoning, and optional latest artifacts into a `#/s/` URL using fflate deflate and base64url. Links are capped at 24,000 characters, never uploaded, open read-only, and add the shared conversation to local storage only when you choose **Save a copy**.
- **Useful reuse.** Saved prompts with double-brace variables and a slash menu, search across messages and branches, pin and archive, copy a transcript as Markdown, and clipboard-first workspace backups including projects and artifact versions. New threads get a title from the selected model at Low effort after the first reply; rename it any time.
- **Built to survive.** Threads, message nodes, references, prompts, folders, projects, artifacts and their versions, connections, and attachments live in IndexedDB. A reload in the middle of a stream keeps the partial reply as an interrupted branch. If saving becomes unavailable, a persistent banner says so instead of pretending the data is safe.
- **Installable offline PWA.** A web manifest, locally generated icons, and a build-generated service worker precache the app shell. A waiting update asks before reloading. Offline covers the shell and local data, not model, Mwmbl, or GitHub requests.
- **A deliberate interface.** A Luminous Glass workbench with translucent surfaces, a dark counterpart, system UI and monospace type stacks (no font files or remote assets), keyboard shortcuts, a command palette, focus-trapped dialogs, reduced-motion and reduced-transparency support, and mobile drawers.

## Use it on GitHub Pages

The repository root is the Folio app, so the workflows build and test it directly.

1. Push this repository to GitHub on the `main` branch.
2. Open **Settings → Pages** and set **Build and deployment → Source** to **GitHub Actions**.
3. Run the **Deploy Folio to GitHub Pages** workflow, or push to `main`. The included workflow is `.github/workflows/folio-pages.yml`.
4. Open the published `https://<user>.github.io/<repo>/` URL.

The app uses relative asset paths, so it works at a user-site root or a project subpath. There is no build secret. The build output is `dist/`. The build also copies the web manifest and locally generated icons and emits `dist/sw.js`, a precache service worker keyed to the build's contents; there is no extra workflow step.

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

The app calls GitHub's Contents API directly: no clone, no backend, and no download step. Saving commits `SKILL.md` to GitHub; deleting commits its removal. Activate a skill from the `/` menu or the inspector. Project defaults are inherited by their threads. If an active skill cannot be loaded, sending is blocked rather than silently dropping it. Scripts, `references/`, and `assets/` are not run or expanded by Folio.

This repository also ships three chat skills under [`skills/`](skills/): `web-research`, `code-review`, and the Apache-2.0 `frontend-design` skill from `anthropics/skills`. The vendored skill keeps its upstream license beside its `SKILL.md`; its pinned source and revision are recorded in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md). It is vendored rather than added as a git submodule because Folio’s Contents API loader does not traverse submodules.

## Projects and temporary chats

Projects are the main organizing level. The sidebar switches between projects and shows only the selected project’s folders and threads. Folders live inside projects; a folder can be renamed, deleted, or given its own threads, and deleting it leaves its threads in the project. The default **General** project is created automatically and cannot be deleted.

Each project has instructions, reusable sources, a default model for new threads, default skills, and an optional accent colour. Sources are pasted text references that can be toggled or edited from the project home; a completed reply inside a project can also be saved as a project source. Deleting a non-default project moves its threads to General and removes its folders and sources.

Context is composed in a fixed order for the request, the inspector preview, and the token estimate: project instructions, thread instructions, active skills, then enabled project sources, then enabled thread sources. Duplicate references are dropped. A project's default model applies when you start a thread there; thread instructions come last and can override the project's instructions.

Temporary chats start from **New thread options → New temporary chat** or the command palette. They live only in memory: the thread, its messages, references, attachments, and any artifacts created there are not written to IndexedDB, backups, search, or project lists. Folio confirms before you switch away from one, and a reload discards it. Temporary chats cannot be forked.

## Artifacts and share links

Use **Open as artifact** on any completed assistant code block. HTML, SVG, Markdown, and code artifacts open in a side panel with preview and source views, an editable title, copy, and download. Editing the source or restoring an older version saves a new immutable version; the history records Created, Edited, Restored, and Model revision. **Ask model to revise** puts the current version and your instruction in the composer, and accepting the reply saves it as a new version. Deleting an artifact deletes its versions, and deleting a thread removes its artifacts. Artifacts and all versions are included in backups; artifacts created in temporary chats stay in memory.

HTML and SVG previews are static. DOMPurify plus a scrub pass removes scripts, forms, links, frames, event handlers, and remote URLs while keeping inline CSS and `data:` images. The preview document is written to a `blob:` URL and loaded in an iframe with `sandbox=""` and its own CSP (`default-src 'none'`, `script-src 'none'`, `img-src data:`, `style-src 'unsafe-inline'`). Markdown and code previews use the normal renderer. Nothing in a preview can run scripts, submit forms, navigate, or fetch remote assets.

**Share** in a thread's menu builds a read-only snapshot from a chosen starting message to the end of the active branch. Reasoning is excluded by default; artifacts are off by default and include only each artifact's latest version. Attachments are never included (a note marks where they were omitted); keys, headers, connection details, instructions, and references are excluded too. The payload is versioned, validated with Zod, deflated with fflate, and encoded as base64url after `#/s/`. The full link must stay at or under 24,000 characters; the dialog refuses to copy an over-limit link. Decoding also caps compressed and decompressed bytes (18,000 and 1,000,000), rejects invalid or tampered data, and shows an error without importing anything. Opening a share link is read-only and does not import its conversation or artifacts; **Save a copy** is the explicit action that creates a local thread, with any shared artifacts. There is no upload endpoint.

## Install as an app and work offline

Folio ships a web manifest (`public/manifest.webmanifest`) and local icons, so a supported browser can install it as a standalone app. **Settings → About → Install app** uses the browser's install prompt when one is offered; otherwise it shows the browser-menu and iOS **Add to Home Screen** instructions. Icons are generated by `scripts/generate-icons.mjs` and committed; the manifest uses 192 and 512 px icons, with a 180 px Apple touch icon.

The production build writes `dist/sw.js` from the current build output and a content-derived cache version. It precaches the app shell, serves same-origin static assets cache-first, and serves navigations network-first with a cached fallback. The worker registers only in production builds, and browsers only allow it over HTTPS or localhost. When a new worker is installed and waiting, Folio shows a notice; **Reload to update** is the only action that activates it and reloads. Old shell caches are removed on activation.

Offline coverage is the app shell and data already stored in this browser: local threads, projects, artifacts, and a cached share link can still open. Model requests, GitHub skill calls, and the update check still need the network; API responses are never cached and there is no offline send queue or background sync. A first visit or a browser without service-worker support has no offline shell; private windows and storage eviction may discard it. The worker only handles same-origin GETs, and install prompts and storage eviction are browser-controlled.

## Horizon and other locked-down browsers

The interface is built around what still works when file pickers, downloads, popups, and external assets do not:

- Paste into the message box with Ctrl/Cmd+V or the browser's paste command. A pasted image is decoded, validated, resized, and attached. Plain text uses the browser's native paste, including undo and line breaks.
- When the clipboard contains both text and an image, the text stays in the message and a non-blocking offer lets you attach the image.
- The paperclip opens a paste-first **Add an attachment** sheet. Browsing files is a secondary button there. Plain text pasted into that sheet becomes a text attachment.
- Backup export copies JSON to the clipboard. Import accepts pasted JSON. If clipboard writes are blocked, a dialog opens with the text preselected so Ctrl/Cmd+C can finish the job.
- Artifact HTML and SVG previews use sandboxed `blob:` iframes with no script permission. If the browser blocks blob frames, use Source view, copy, and download; the preview is optional.
- Share links are built and decoded locally, and copying one uses the same selectable-text fallback. Opening a link does not import it until **Save a copy**.
- Install and offline behavior depend on service-worker and install-prompt support. Without them, Folio still works online; there is no install gate.
- Markdown links open in a new tab when the browser allows it. There are no QR codes, popup-only flows, or automatic install prompts; installation is offered from Settings when the browser supports it.

No browser test can reproduce Horizon's clipboard bridge exactly. The repository includes a manual checklist in [Manual Horizon pass](#manual-horizon-pass).

## Privacy and data

- Runtime network traffic goes to the API origins you configure, Mwmbl when Web is on, GitHub's API when Skills are configured, and the same-origin static files that load the app shell. The service worker caches only same-origin app-shell GETs. There are no analytics, trackers, remote fonts, CDNs, or favicon fetches.
- When Web is on, the model may call its `search_web` tool; each query it writes is sent to Mwmbl. Queries can include text from the conversation, and the model can make several focused searches for one reply. Mwmbl sees those queries and the browser’s network metadata; Folio stores no search key or server-side history. Retrieved excerpts are then sent to the model you selected. The assistant branch keeps a local copy of the queries and sources for display and backups. Turn Web off before sending anything you do not want sent to Mwmbl.
- A strict Content-Security-Policy is injected into production builds: `script-src 'self'`, `style-src 'self' 'unsafe-inline'`, `img-src 'self' data: blob:`, `connect-src http: https: ws: wss:`, and `frame-src blob:` so only sandboxed artifact previews can use a frame. Scripts are self-hosted and there is no inline script in production. Artifact HTML/SVG is sanitized with bundled DOMPurify and a scrub pass, then loaded in a `sandbox=""` iframe from a `blob:` URL with its own `default-src 'none'` CSP (`script-src 'none'`, `img-src data:`, `style-src 'unsafe-inline'`); scripts, forms, links, frames, and remote assets cannot run. Model output is rendered as Markdown with raw HTML disabled, links are scheme-checked, and KaTeX trust is off.
- Threads, nodes, references, prompts, folders, projects, artifacts and their versions, connections, model profiles, and attachments are stored in the browser's IndexedDB. Temporary chats are memory-only and never written there. Only non-secret appearance and repository preferences are mirrored to localStorage for pre-paint theme selection. The PWA's Cache Storage holds app-shell files, not chats, keys, or API responses.
- **Share** links encode the selected snapshot in the URL fragment (`#/s/…`), which browsers do not send in HTTP requests; nothing is uploaded. The snapshot includes selected message text, model ids, the title, and optionally reasoning and latest artifact content. Keys, auth headers, connection details, instructions, references, and attachments are excluded. The payload is compressed and encoded, not encrypted, and anyone with the link can read it; there is no expiry or revocation.
- A static site cannot protect a key from someone with access to the browser or from an XSS bug in a dependency. Use a scoped key, keep the app on a dedicated origin/custom domain when that matters, and do not use shared machines for persistent keys.
- GitHub Pages sites under the same `<user>.github.io` origin share browser storage. This app namespaces its database, but it cannot isolate it from another project on that origin.
- **Erase everything** stops active requests, clears IndexedDB, clears session secrets, and resets the workspace. **Import backup** replaces the workspace after confirmation. Backups include text attachments, projects/folders, and artifacts with all versions; temporary chats are excluded. Keys, custom auth headers, sensitive query values, images, and the GitHub token are excluded unless you tick the secret/image boxes. The GitHub token is never included in a backup. Older v1 backups still import; legacy workspace settings are moved into projects and missing projects become General.

## Run locally

Requires Node 24, which is pinned in `.nvmrc` and used by CI. The dependency tree also supports Node 22.12+ or 26+.

```powershell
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

- **Unit:** SSE chunk boundaries and multiline events, URL normalization and auth headers, OpenAI/Anthropic/Gemini request shapes and native tool-call round trips, gateway capability discovery, reasoning-effort defaults, token estimates, conversation-tree operations, clipboard classification, image signature sniffing, prompt variables, model-key identity, generated-title normalization, skill frontmatter validation, UTF-8 base64, GitHub commit conflict handling, project/thread instruction order and reference dedupe, project/folder migration and the default project, backup v1 compatibility and v2 project/artifact normalization, share-codec round trips with tampered, truncated, oversized, and decompression-bomb rejection, static artifact sanitization and preview CSP, and immutable artifact version save/restore/delete actions.
- **Browser (Playwright):** first-run connection, model discovery and manual IDs, gateway reasoning metadata, live thinking, themed effort menu, saved-profile capability refresh, generated titles and manual rename, skill authoring/activation and project default skills, project switcher, project instructions/default model and nested folders, streaming Markdown, code, tables, persistence, command palette and theme toggle, mixed/image/text-file paste, provider payload inspection, stop and retry, regenerate and branch switching, edit as a sibling, references, prompt variables, compare mode, model-chosen web search (search when useful, skip when not, multiple providers, source display, off switch, failed-search fallback and cancellation), clipboard backup/erase/import round trip, blocked clipboard fallback, large-paste references, failed-send draft retention, fork attachment retention, erase-during-stream recovery, endpoint key clearing, Anthropic and Gemini streaming, mobile drawers and overflow, axe accessibility smoke checks in light and dark themes, projects (instruction/source layering, default model, delete keeps threads), temporary chats (memory-only, excluded from search, gone after reload), artifacts (sandboxed preview, immutable version save/restore, cascade delete), and share links (fresh-browser read-only view, malformed/oversized rejection, save only on request).
- **Production smoke:** `npm run test:subpath` builds, serves the app under `/folio/` with the strict production CSP, and verifies relative asset paths.

## Manual Horizon pass

Run these in the real Horizon session, because the local browser cannot reproduce its clipboard bridge or iframe policy:

1. Open the GitHub Pages URL. Confirm the Luminous Glass layout uses system fonts and loads with no external font/CDN requests.
2. Paste a URL and key into the connection dialog. Confirm the key field is masked. Test the connection.
3. Copy a Snipping Tool screenshot and paste it into the composer. Confirm a thumbnail appears, send it, and confirm the provider sees the image.
4. Copy text plus an image from Word/Excel/a web page and paste. Confirm the text remains in the message and an attachment offer appears. Attach the image if wanted.
5. Paste a long document. Choose **Keep as reference**; confirm it appears in the inspector and is included on the next request.
6. Try saving a backup with Ctrl+C, then import it into a clean tab. If clipboard writes are denied, confirm the selectable-text dialog appears.
7. Confirm file browsing/downloads can be ignored for all essential flows.
8. Send a prompt, reload while it streams, and confirm the partial branch is visible and can be retried.
9. Open the sidebar and inspector on a narrow window, close them, and confirm no horizontal scrolling.
10. Create a project with instructions, a source, a default model, and a folder. Start a thread inside that folder, send a prompt, and confirm the project context reaches the provider. Delete the project and confirm the thread moves to General.
11. Start a temporary chat from **New thread options**, send a message, confirm it is absent from search, reload, and confirm it is gone.
12. Ask for an HTML code block, then choose **Open as artifact** on the completed reply. Confirm inline CSS and `data:` images render while scripts, forms, links, and remote assets do not run or load. Edit the source, save version 2, restore version 1, and confirm version 3. If blob iframes are blocked, confirm Source, copy, and download still work.
13. Share a thread, open the link in a fresh window, and confirm it is read-only with no local thread until **Save a copy**. Confirm a malformed or over-24,000-character link shows an error, and that blocked clipboard writes show the selectable-text fallback.
14. If the browser supports installation and service workers, install Folio, reload offline, and confirm the shell and stored local data open while model sends still require the network. When a new build is deployed, confirm the update notice waits for **Reload to update**.
15. With network access, ask a question that needs current information with **Web** on and confirm the model calls `search_web`, Mwmbl sources appear, and a source link opens. Ask a plain question and confirm no Mwmbl request is made. Turn Web off and confirm the reply still works without searching. If the host blocks Mwmbl, confirm the reply says web search was unavailable instead of failing.

## Project shape

```text
src/
  components/           modal, Markdown, attachment view, toasts, PWA notice
  features/
    connections/        connection editor and model picker
    chat/               sidebar, top bar, messages, composer, compare
    inspector/          context budget, references, generation, activity
    projects/           project home, instructions, sources, threads
    artifacts/          static HTML/SVG sanitizer, preview, version history
    share/              deflate/base64url codec, share dialog, read-only view
    prompts/            prompt library
    settings/           settings sections and install card
    backup/             clipboard backup, import, erase
    palette/            command palette
    shortcuts/          shortcut sheet
    compare/            compare-model picker
  lib/
    providers/          three protocol adapters, URL/auth rules, SSE, transport
    storage/            Dexie schema, secrets, backups, attachment cache
    chat/               tree helpers, request preparation, runtime, export
    projects/           default project and legacy workspace migration
    websearch/          keyless Mwmbl search client
    clipboard/          paste classification
    images/             decode, validate, resize, encode
    ui/                 copy fallback
    pwa.ts              install prompt, service-worker registration, update state
  store/                Zustand state and persistence actions
  styles/               Luminous Glass tokens and layout
scripts/                local PWA icon generator
skills/                 project chat skills and third-party notices
tests/unit/             Vitest
tests/e2e/              Playwright, mock provider, subpath smoke
public/                 theme boot script, favicon, manifest, icons, .nojekyll
```

The production build writes `dist/sw.js` from the current output; it is generated, not checked in. The `.github/workflows/` files hold the CI and Pages workflows.

## Non-goals and honest limits

No backend, proxy, accounts, cloud sync, server-held secrets, or upload service. Share links are self-contained snapshots in the URL fragment, not hosted pages: there is no upload fallback, expiry, revocation, or access control, and anyone with the link can read it. No arbitrary tool/function calling, MCP, autonomous browsing, full-page extraction, code execution, OCR, PDF parsing, vector search, or general automatic summarization. The only model-chosen tool is a bounded `search_web` call to Mwmbl (four search rounds, six queries, five excerpts per query); it cannot visit pages. If an endpoint rejects tools, Folio retries that reply without the tool and marks the model as Tools = No. Share links omit source panels. Artifacts are not an app runtime: HTML/SVG previews are static, sanitized, script-free documents in a sandboxed iframe; forms, navigation, and remote assets are blocked, and other artifact kinds use the normal Markdown/code renderer. Temporary chats avoid local persistence, not network traffic: messages sent from them still go to your model endpoint and, while Web is on, model-generated search queries may go to Mwmbl; they cannot be forked or recovered after a reload. Skills are instructions only; their scripts are not executed. The offline PWA caches the app shell only: model requests, Mwmbl, GitHub calls, updates, and anything not already in local storage need the network, and there is no background sync or offline send queue. Install and service-worker behavior depends on the browser and HTTPS. Context is never silently trimmed: when a known context window would be exceeded, sending is blocked and the inspector shows the breakdown. Web results that do not fit are omitted with a visible status. Model capabilities and prices come from the endpoint when available and are otherwise user-editable; Folio does not fetch a price list. Titles use one extra Low-effort call to the selected model after the first reply, falling back to the first user line; rename any time.

Some providers do not support browser CORS at all. That is a hosting/provider limitation, not something a static page can fix. If the host strips image bytes from the clipboard, the app explains the limitation but cannot bypass it.

## Screenshots

| | |
| --- | --- |
| ![Welcome](docs/screenshots/welcome.png) | ![Model picker](docs/screenshots/models.png) |
| ![Dark theme](docs/screenshots/chat-dark.png) | ![Mobile](docs/screenshots/mobile.png) |
| ![Project home](docs/screenshots/project-home.png) | ![Artifact panel](docs/screenshots/artifact.png) |
| ![Share dialog](docs/screenshots/share.png) | |
