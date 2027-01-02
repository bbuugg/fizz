<p align="center">
  <img src="resources/app-icon.png" width="84" height="84" alt="Fizz logo" />
</p>

<h1 align="center">Fizz</h1>

<p align="center">
  <a href="README.md">English</a> ·
  <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <a href="https://github.com/bbuugg/fizz/stargazers">
    <img src="https://img.shields.io/github/stars/bbuugg/fizz?style=flat&logo=github" alt="GitHub stars" />
  </a>
  <a href="https://github.com/bbuugg/fizz/releases">
    <img src="https://img.shields.io/github/v/release/bbuugg/fizz?style=flat&logo=github" alt="GitHub release" />
  </a>
</p>

<p align="center">An agent runtime with a workspace attached. Self-hosted, one process, every screen.</p>

Fizz runs a coding agent on a machine you own and streams every step to a browser, a desktop app, or a phone. The agent gets file tools and `run_command` scoped to a real workspace — file tree, editor, Git, terminal — rather than a chat box that occasionally emits code.

The built-in agent runs in the server process on the official **Pi Coding Agent SDK**; external ACP agents such as Claude Code and Codex are supported as optional peers.

<p align="center">
  <img src="screenshots/setting.png" alt="Settings · Plugins" />
</p>

<p align="center">
  <img src="screenshots/desktop.png" alt="Desktop" />
</p>

## Features

- **AI agent**: The built-in agent runs inside the server process on the official Pi Coding Agent SDK, with model switching, tool calls (files, commands, search, browser and more), three permission modes (read-only / confirm / full), context compaction and multi-tab conversations. External ACP agents such as Claude Code and Codex can run alongside it, and capabilities extend through MCP and skills.
- **Workspaces**: Each conversation is bound to a real directory with a file tree, Monaco editor, multi-tab side panels, Markdown / HTML / SVG / PDF / Office previews, a file manager with upload and download, and a full Git panel (status, diff, stage and commit, history, branches, worktrees, submodules and directory mappings). Supports Git worktrees and container-based projects (requires Docker CLI on the host).
- **SSH remote workspaces**: Register a directory on a remote host as a workspace; file reads and writes, command execution, search and Git all run remotely over SSH / SFTP. Includes host list and groups, SFTP file management, SSH terminals and port-forwarding tunnels (`-L` / `-R` / `-D`).
- **Server-side persistent terminals**: Terminals run in a server-side PTY and stay alive after you close the page or disconnect; reconnect to resume. Supports multiple clients sharing a terminal, read-only / takeover control, keepalive quota badge and ending connections, plus command history, prediction and search.
- **Scheduled tasks and scripts**: Cron-triggered tasks that start a conversation with a prompt in the bound workspace, run history and log download, script list management with one-click runs, and long-running background tasks that can be cancelled or detached.
- **Plugin system**: Plugins run in a supervised separate process or in the host process, and can contribute tools, panels, settings and front-end UI. Built-in plugins ship with the installer, plus an online plugin library ([fizz-plugins](https://github.com/fizz-plugins)) and a standalone plugin SDK.
- **Every screen**: Web, Electron desktop and Android share one server. The Android client can either connect to your server or start a bundled local runtime on device. The single server process serves HTTP, SSE, WebSocket, PTY and SSH from the same origin.
- **Security and self-hosting**: Single-user password + JWT login with optional TOTP two-factor auth, slide captcha and per-IP rate limiting; API keys encrypted at rest with AES-256-GCM; a restricted-token write sandbox on Windows; one-command deployment with Docker Compose.

## Get started

### Docker

```bash
cp .env.example .env          # set FIZZ_JWT_SECRET at minimum
docker compose up -d --build
docker compose logs -f
```

Open `http://<host>:7801`. The first password you type becomes your password — only its hash is stored.

<details>
<summary>What the compose file mounts, and one caveat</summary>

- `fizz-data` → `/data`: config, conversations, encrypted API keys, Git identity.
- `fizz-home` → `/home/fizz/.fizz`: user skills. Without this volume, skills added in the UI disappear on restart.
- `${FIZZ_WORKSPACE:-./workspace}` → `/workspace`: the agent's writable directory. Register **`/workspace`**, the container-side path — the file picker browses the server's filesystem.
- `PUID` / `PGID`: set them to the host user's `id -u` / `id -g` so files created in the container belong to you. The workspace directory on the host needs the same owner.
- Container-based projects need `docker run` and are unavailable here: the image has no Docker CLI. Run the server on the host (`npm run server`) to enable them. Everything else works normally.

</details>

### From source

> Windows needs the C++ build toolchain for the native `node-pty` module.

```bash
npm install
npm run build:server
npm run build:web
npm run server       # rebuilds server, starts on 127.0.0.1:7801
```

The server serves the built web app from the same origin, so there is no CORS to configure. For a two-terminal dev loop:

```bash
npm run dev:stack    # build server + web, start the server
npm run dev:web      # Vite on 5173, with /api proxied to 7801
```

### Desktop and phone

```bash
npm run dev:desktop    # Electron + in-process server
npm run pack:desktop   # unpacked directory
npm run dist:desktop   # installer for the current platform
```

```bash
npm run add:android --workspace @fizz/mobile   # once per machine
npm run build:mobile:hosted                    # client for a server you run
npm run android:build                          # signed release APK
```

The hosted APK asks for the server URL on first login; one build can talk to any server. Desktop and web share `~/.fizz-server` (override with `FIZZ_DATA_DIR`, an absolute path with no `~` expansion). `dev:desktop` uses a separate userData directory, so it can run beside an installed build.

<details>
<summary>Android: switchable environments, downloadable runtime and signing</summary>

On first launch, choose an existing server or the local engine. Change this later under **Settings → Runtime environment → Runtime mode**, or switch to local mode from the login screen. Switching restarts the client, not the sign-in: remote identities are stored per normalized server address and reused until the server rejects them; local access is provided by the native runtime bridge. Switching away from local mode stops the engine and its running tasks after cleanup; remote tasks continue on their server. Old single-connection records are not migrated.

The APK contains only the small Android PRoot launcher, its notices and a public verification key — **not Linux, Node or the Fizz engine archives**. Choosing local mode downloads a signed manifest and the matching archives from the same GitHub Release as the APK. It checks the signature, APK version, ABI, launcher hashes, archive sizes and SHA-256 before staging and activating them in app-private storage. Installed compatible versions can start offline. Model/API services still need their own network access.

Building needs Node.js 22, Docker Buildx, a working Docker daemon, the Android SDK and JDK 21; ARM64 cross-builds also need QEMU. Generate a dedicated, persistent RSA signing pair (at least 2048 bits) outside the repository. Configure **both** runtime signing values in GitHub Actions Secrets and the corresponding environment variables for local builds:

- `FIZZ_RUNTIME_SIGNING_PRIVATE_KEY_BASE64`: base64 of the PEM private key, used **only** by `sign-runtime-manifest.mjs`. Never commit it or bundle it in the APK.
- `FIZZ_RUNTIME_SIGNING_PUBLIC_KEY_BASE64`: base64 of the matching X.509 SubjectPublicKeyInfo DER public key. This is included in the APK; missing/mismatched keys fail the build rather than disabling verification.
- `FIZZ_RUNTIME_RELEASE_TAG`: optional exact GitHub tag; defaults to `v<mobile package version>`. CI pins it to the pushed tag. It must match the Release used for the APK and runtime assets.

```bash
npm ci
npm run add:android --workspace @fizz/mobile
npm run build:mobile:runtime -- arm64-v8a  # or x86_64 via FIZZ_ANDROID_ABI
node apps/mobile/scripts/sign-runtime-manifest.mjs arm64-v8a
npm run build:mobile
npm run android:build
```

Publish the three files in `apps/mobile/runtime/release/<abi>/` alongside the APK: `fizz-runtime-<abi>-manifest.json`, `fizz-runtime-<abi>-system.tgz` and `fizz-runtime-<abi>-engine.tgz`. The Android workflow does this for ARM64. For an APK-only rebuild, `npm run build:mobile:runtime -- arm64-v8a --launcher-only` avoids building the large archives; the matching signed runtime must already be available on GitHub. Downloads show progress and logs; switching to remote mode cancels installation, waits for cleanup, and preserves local user data.

No root, Termux or computer is needed on the phone. Release APKs must also use a **fixed APK keystore** (separate from runtime manifest signing) — `android/` is generated by `cap add android` and has no signing config by default. CI reads `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD`; locally export `FIZZ_ANDROID_KEYSTORE` (a path) with the matching password, alias and key password. In-app updates check GitHub Releases quietly; download and install require a tap.

</details>

To prepare a release, run `npm run version:set -- v0.1.3`. This requires a system `tar` with xz support (on Debian, install `tar` and `xz-utils`) and network access to Termux, GitHub source archives and Samba. It does not require a running Docker daemon. Before writing any files it checks:

- **Android launcher**: both ARM64 and x86_64 packages for `proot`, `libtalloc` and `libandroid-shmem`. It verifies SHA-256, package dependencies, archive layout, ELF architecture and dynamic library names, bundled notices and availability of the corresponding upstream sources. A numeric Termux revision such as `-1` is kept in package filenames but omitted from upstream source tags. ABI changes, unsupported dependencies, downgrades or incomplete mirror updates stop the release.
- **npm**: checks lock entries for the native runtime dependencies and reports the Electron / Capacitor versions and available Node requirements. It does not upgrade npm dependencies or GitHub Actions.

Commit `apps/mobile/runtime/prepare-launcher.mjs` changes together with the version files before pushing a tag. The Android build rechecks the selected launcher's hashes and ELF dependencies, compares the build and rootfs Node versions, and loads `node-pty`, `ssh2` and `koffi` in the target Linux image before packaging.

## Scheduled command and script history

Command and script runs on local workspaces save their execution snapshot, status, exit code, stdout and stderr under `<workspace>/.fizz/trigger-runs/<run ID>/{meta.json,output.jsonl}`. This history survives server restarts and deleting the scheduled task. It is not stored in the global data directory. New history directories are Git-ignored; keep existing `.fizz` ignore rules in place and avoid committing logs or credentials.

Open a task's **Run history** to inspect its output, download a JSONL log, or permanently delete an individual finished run using the two-step delete button. **Workspace run history** at the top of Scheduled tasks also shows runs belonging to deleted tasks, including when no tasks remain. **Background tasks** still provides live status and cancellation. Web, desktop and mobile use the same history.

History is not automatically removed. Each run saves at most 10 MiB of log data, including JSONL metadata; saving further output also stops if the bounded disk-write buffer fills. Both cases show an explicit truncation warning. The page previews the latest 400 output chunks; downloading includes all saved chunks and the execution metadata. A restart marks unfinished records as **Service interrupted, outcome unknown** when their history is next read, without retrying commands or guessing an end time. Only runs made after this feature is installed are recorded. If history cannot be created, the command is not started. Monitor workspace disk usage, back up `.fizz/trigger-runs/` if required, and treat all saved output and command arguments as potentially sensitive; URL credential masking is not a general secret filter.

## Plugins

### Built-in plugins

Shipped with the installer; install them from **Settings → Plugins → Install from plugin library → Bundled**.

- **Agent Enhancements** (`agent-enhancements`): Modular agent enhancements — tool intent, time awareness, slash commands, todo list, RTK, progressive MCP loading and context injection.
- **Music Player** (`music-player`): Plays local music from the bottom status bar, with live waveform, audio tags and file details in file preview and the side panel. The playlist stays within the current window.
- **System Monitor** (`system-monitor`): Shows server CPU and memory usage in the left status bar; click for resource trends, disks, network and process management.
- **Video Player** (`video-player`): Plays HLS, HTTP-FLV and browser-supported video, and handles system video file previews without transcoding or external players.

### Plugin library

Install from **Settings → Plugins → Install from plugin library → Online**; repositories live at [github.com/fizz-plugins](https://github.com/fizz-plugins).

- **Context Insights** (`agent-trace`): Aggregates session token usage, cache hits, time breakdown, activity, project distribution and model cost estimates.
- **AI Account Usage** (`ai-usage`): Shows balances, subscription quotas and relay quotas for AI accounts in the status bar. Supports DeepSeek, Moonshot, SiliconFlow, OpenRouter, multiple relays, OpenAI / Anthropic Admin, Claude Code, Codex, GitHub Copilot and Gemini CLI.
- **API Client** (`api-client`): HTTP requests, WebSocket debugging, group management and OpenAPI / cURL import.
- **Aquarium** (`aquarium`): Raise a breathing coral sea — feed fish, collect shells, decorate the tank, and work, focus and rest alongside the AI.
- **Edge TTS** (`edge-tts`): Multilingual speech synthesis via Microsoft Edge online TTS with no API key, common Chinese / English / Japanese voices, and adjustable rate, pitch and volume.
- **FRP Panel** (`frp`): Manage frpc / frps processes and port mappings together or separately; manually download and verify official binaries.
- **GGUF Finder** (`gguf-finder`): Search GGUF quantized models on Hugging Face / HF-Mirror / ModelScope, grouped by quantization width with file sizes and multi-source direct links.
- **Goal** (`goal`): Keep working on a goal in the current conversation via `/goal`, with checkpoints, budgets, pause and resume.
- **Magpie Gateway** (`magpie`): Hosts the magpie gateway process and registers models from `/v1/models` as model providers; checks updates, downloads, verifies SHA-256 and installs the binary for the current platform.
- **Meet** (`meet`): WebRTC mesh peer-to-peer multi-party video meetings: audio/video, screen sharing, P2P text chat and file transfer.
- **Multi-Platform Emulator** (`multi-emulator`): Retro emulators for FC / NES, SFC / SNES, GBA, GB / GBC, MD / Genesis, arcade (FBNeo), DOS (js-dos), Flash (Ruffle) and J2ME, with a server-side ROM library, cross-device loading, keyboard, touch, gamepad and fullscreen; no commercial ROMs bundled.
- **Office Viewer** (`office-viewer`): Offline preview of Word, Excel and PowerPoint (docx / xlsx / pptx) in the file preview area, with no third-party upload or Office install.
- **OSS Upload** (`oss`): Provides the `upload_to_oss` tool to upload workspace files to S3-compatible object storage (OSS / COS / R2 / MinIO) and generate share links.
- **PDF Viewer** (`pdf-viewer`): Preview PDFs in the side panel and file manager preview with PDF.js: single-page or continuous vertical reading, paging, zoom and download.
- **Pomodoro Timer** (`pomodoro-timer`): Focus for 25 minutes and rest for 5 with a tomato companion, long break every four rounds; animations, sounds and standalone timing.
- **Redis Client** (`redis`): Redis connection management and key browsing, with the UI rendered by the plugin's own graphical frontend.
- **Desktop Pet · Xiaomai** (`snow-fox`): A silver-haired fox-eared companion who walks around, chases the cursor and senses AI work state; pat to pet, hold to drag, click the paw print for affinity, hunger and wardrobe. On desktop, an independent pet widget can be enabled in Desktop Widgets.
- **Cloud Speech Recognition** (`speech-cloud`): Unified configuration for Aliyun, Baidu and Tencent Cloud speech recognition, each independently enabled, tested and selectable; supports Aliyun streaming transcription and Baidu / Tencent short-speech recognition.
- **Local Speech Recognition** (`speech-local`): Offline speech recognition using local GGUF and sherpa-onnx models; models download on demand and are not bundled with Fizz.
- **storage-to** (`storage-to`): Upload workspace files to storage.to and get a share link (tool plugin).
- **Todo** (`todo`): Lightweight todo list: in-page management synced in real time with the desktop widget; jot down and check off items.
- **Toolbox** (`toolbox`): 56 local browser tools for dev debugging, text conversion, images, audio/video and everyday calculations, searchable from the command palette.
- **Local Text-to-Speech** (`tts-local`): Offline speech synthesis with local ONNX models (Kokoro / MeloTTS / VITS Chinese); models download on demand and are not bundled with Fizz.
- **WeCom Notify** (`wecom-notify`): Push messages via a WeCom group robot webhook, giving the model a `notify` tool.

## Standalone plugins

After the first npm release, use `npm create @fizz/plugin@latest my-plugin` with Node.js 24. Run `npm install`, `npm run typecheck` and `npm run build` in the new directory. The [plugin SDK](packages/plugin-sdk/README.md) supplies the Vite preset and host types without a Fizz checkout.

## Development

```bash
npm run typecheck           # all packages and apps
npm run check:boundaries    # package boundaries + session scope; must be 0 violations
npx vitest run              # full unit-test suite (no npm script)
npm run build:server
npm run build:web
```

For everyday changes, run the affected test files first, for example
`npx vitest run packages/agent-kit/src/shared/lib/stores/slices/assistant.test.ts`,
or use `npx vitest related packages/agent-kit/src/shared/lib/stores/slices/assistant.ts --run`.
Run the full suite for shared contracts/runtime changes, test-suite cleanups and releases.
Tests should cover behavior and failure paths, not pin source-code spelling, CSS classes or JSX order;
keep targeted structural checks only when they protect a critical integration that cannot be tested behaviorally.
On a memory-constrained machine, add `--maxWorkers=1`.

## FAQ

**Is this a wrapper around Claude Code or Codex?** No. Fizz has its own agent loop, its own tools and its own session store. ACP agents are optional peers you can add when you want them; the built-in agent works on its own with any supported model provider.

**Where do API keys go?** Into the data directory, encrypted with AES-256-GCM by a key from `FIZZ_SECRET_KEY` or `secret.key`. Browser responses carry `hasApiKey` / `envKeys`, never plaintext.

**Who is it for?** One person, or a small team sharing one machine. Auth is single-user with a password, optional TOTP, JWTs, a slide captcha and per-IP rate limiting. There are no accounts or per-user isolation. Put HTTPS in front of it before exposing it.

**How do I enable two-factor authentication?** On a server with login enabled, open **Settings → General → Login security**. In Microsoft Authenticator select **Add account → Other account**, scan the QR code, save the 10 single-use recovery codes offline and confirm the six-digit code. A code works only once, so wait for the next one when signing in again. Changing the authenticator or recovery codes signs remote clients out. Desktop's local workspace stays connected.

If you lose your phone, sign in with the password and a recovery code. Within 10 minutes, use the same session to replace your authenticator in settings. Confirm your password again and verify the new device. Back up the data directory (including `auth-totp.json`) and the encryption key securely. Keep server and phone clocks synchronized.

**Can I connect from my phone?** Yes — the Android client can either point at this server or run the whole backend on the device. There is no iOS build.

## Community

Follow the WeChat account **AI 实习生** for daily AI news and hands-on notes.

<div align="center">
  <img src="screenshots/account.png" alt="WeChat: AI 实习生" width="240" />
</div>

Thanks to [linux.do](https://linux.do).
