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

<p align="center">
  <img src="screenshots/home.png" width="100%" alt="Fizz — a conversation next to a file tree and a terminal" />
</p>

Fizz runs a coding agent on a machine you own and streams every step to a browser, a desktop app, or a phone. The agent gets file tools and `run_command` scoped to a real workspace — file tree, editor, Git, terminal — rather than a chat box that occasionally emits code.

The built-in agent runs on the official **Pi Coding Agent SDK** (`AgentSession`) in the server process, without a CLI. Main conversations, subagents and the container runtime all share the same Pi executor and use Fizz's configured OpenAI, Anthropic, Google, DeepSeek or OpenAI-compatible endpoints. External ACP agents such as Claude Code and Codex keep their own protocol and sessions. Review any installed Pi extensions before use; the history-format upgrade below requires new conversations.

The official Pi Coding Agent SDK uses the model configured in Fizz, prepares context and schedules tools. Chat and automatic text compaction share the session's `pi-ai` request hooks. Only active tools registered by Fizz can run, through the existing approval and sandbox checks. SDK integration does not grant CLI-only access or change provider authorization.

The default prompt combines Pi's preamble and rules with Fizz workspace and permission instructions. User uploads accept images only; document attachments such as DOCX, Markdown, CSV, JSON and plain text are extracted to text before reaching the model. Fizz manages credentials, tool approvals and session assets; Pi manages native conversation messages, tool results and extension records. The UI timeline is projected from these native records, with Fizz annotations for attachments, approvals and business cards, rather than stored as another model transcript. Native message IDs, thinking signatures and tool-call batches survive reloads; private Pi fields are not returned in browser chat JSON. Continuation reads the native messages directly and never matches signatures by reply text.

At safe step boundaries Pi uses the SDK's usage accounting, token estimates and `shouldCompact` rule. The default reserve is 16,384 tokens and the recent-history target is 20,000; small windows scale these down. Only one scheduler runs, so compaction does not interrupt active tools. Manual and automatic text compaction share Pi's retention budget, cut-point and summary APIs, including previous summaries and split turns. Fizz checks tool pairing, durable anchors and token limits before accepting a result.

**History format change:** new conversations use the versioned `history.json` format alongside Fizz's session metadata and configuration. Old conversation histories are not supported or migrated; create a new conversation. Old files are not automatically deleted. ACP messages remain Fizz-owned domain records. Container hosts and images must both be rebuilt for container protocol v9. See [conversation history storage](docs/conversation-history.md) for the ownership and persistence boundaries.

Install native Pi extensions by putting `.ts`/`.js`/`.mjs`/`.cjs` files or package directories (declaring `pi.extensions` in `package.json`, or an `index.ts`/`.js` entry) in `~/.fizz/pi-extensions/`. All built-in sessions load them; changes take effect on the next request. Hidden entries, `node_modules`, symlinks and paths that escape the directory are rejected, and safe mode skips them. Extensions run in the server process with server permissions, so install only trusted code. Nothing is discovered in `~/.pi`, workspace directories or from HTTP requests. Server code can also pass trusted inline extension factories via `runAgent({ …, piExtensions })` to veto a `tool_call`, sanitize a `tool_result`, or modify native requests via `context` and `before_provider_request`. Retries resume from completed tool results without replaying the original input hook. Context changes do not overwrite history. With Pi input or context hooks enabled, unsupported attachments fail rather than bypassing those hooks. Trusted extensions can store JSON state with `appendEntry` and handle `session_before_compact`, `session_compact` and `session_compact_failed`. Do not store secrets in extension data. Safe mode skips extensions. This interface is not a sandbox and does not support replacing Fizz history with Pi session state or registering extension tools.

While a conversation is idle, use the model picker to switch between the built-in agent and different ACP agents without starting a new conversation. Messages stay in one timeline, with a separate native session for each external agent; returning agents receive only the context they have not seen. Handoffs prefer adapter-provided native history injection and otherwise prepend a size-limited history reference to the next request. The current ACP v1/v2 adapters use text handoff; remote and container workspaces still support only the built-in agent.

## What you get

- **A loop you can follow.** Thinking, tool calls and results arrive as SSE events with a heartbeat; a dropped connection resumes the same turn by `requestId`. Long conversations compact at turn or step boundaries, and a step budget makes the agent land an answer instead of exploring forever.
- **Tools with a boundary.** `read`, `write`, `edit`, `glob`, `grep` and `run_command` resolve paths inside a workspace root. Write tools pass a permission gate; commands can be confined to the workspace by bubblewrap, Seatbelt or a Windows restricted token, with one-shot, reason-bearing escalation when the agent needs out.
- **Permissions that follow you.** `readonly` refuses, `confirm` asks with a card, `full` runs. The mode is read at every tool call, so flipping the pill mid-turn takes effect on the next call. "Always allow" keys on the exact command, not the tool name.
- **Subagents with a job to do.** `explorer` and `reviewer` are read-only delegates with their own model choice and an idle watchdog. They dig through the repo while the main conversation stays clean.
- **A workspace, not an attachment.** Browse and edit files in Monaco, read per-file diffs, stage and commit, switch branches, open worktrees, run a real PTY terminal and preview web apps in a side panel.
- **Projects that boot their own box.** Node, PHP, Go, Vite/React/Tailwind and Next.js images start a private container per project. Preview ports map into the UI; exposing a preview on `*.<domain>` is an explicit switch, never the default.
- **Remote hosts, same workflow.** Attach a directory on an SSH host. Files go over SFTP, commands over a POSIX shell, terminals over an SSH channel, and Git runs remotely. Sessions and approvals stay on your machine. The same panel manages tunnels (`-L`, `-R`, `-D`) and chunked transfers.
- **The rest of the workbench.** HTTP/WebSocket client with cURL and OpenAPI import, saved scripts, cron and one-shot tasks, background jobs with streamed logs, app logs, token usage by day and zip import/export.
- **Extension points at every layer.** Skills drop in as `SKILL.md`. In Settings → Plugins, install from the offline library, a public Git repository (HTTPS, with `plugin.json` at the root), a local folder or a ZIP archive for features such as uploads, notifications, speech, meetings and time awareness. When the bundled library has a newer version, the installed list, plugin details and library show an Update action. Updating preserves settings, secrets, stored data and enabled state; failures or cancellation restore the previous directory. A local folder, ZIP archive or Git package with the same plugin ID and a higher version also shows an Update confirmation and version change directly, without first failing with a directory conflict. Local code changes are overwritten, and equal versions do not trigger an update. Clear data in plugin details lets you select settings, secrets and credentials, or plugin storage independently; it stops that plugin, its tasks, and its connections before cleanup while keeping plugin files and enabled state. Browser storage and external directories managed by the plugin are not cleared. When multiple plugins support a file type, use “Open with…” in the file menu for a one-time choice or to set a default. Settings → Default file openers lists only explicitly configured types and lets you change or clear them. Unconfigured types use plugin priority; disabling or uninstalling a plugin removes its defaults. Time awareness reports step/tool wall-clock durations to the built-in Agent and adds a step-budget reminder only near the limit; disabling it does not remove the hard limit. MCP servers and ACP agents plug in too. Install and enable Agent Enhancements (`agent-enhancements`) to configure tool intent, time awareness, slash commands, Agent todo planning, RTK rewriting, progressive MCP tools and context injection in one place. Its context-injection module loads `AGENTS.md` each turn in local workspaces and subdirectory rules as the model reaches them. These modules replace the seven previous plugins; old configuration is not migrated. Bundled and third-party plugins default to a separate process and may declare `runtime: "host"` to run in the main process.
- **Searchable plugin commands.** Plugins can contribute static command trees or dynamic RPC-backed data through `client.palette`. Root searches include nested plugin tools, hosts, scripts and conversations; entering a module scopes search to its descendants. Back navigation restores the previous search and position. Built-in capabilities use a [shared shell and module registry](docs/command-palette.md); third-party plugins retain the [declarative palette provider API](docs/plugin-palette.md).
- **Three clients, one backend.** Web, Electron desktop (tray, in-process server, LAN remote access) and Capacitor Android (hosted, or with the whole runtime on-device). Clients advertise capability flags; behavior branches on those, never on a platform string.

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

### First turn

1. Add a model under **Settings → AI → Models**: provider, API key, model name. OpenAI-compatible gateways also need a baseURL.
2. Pick a workspace on the new-conversation page — a local directory, a Git import, an SSH host, a worktree or a container project.
3. Ask for something concrete: "what changed in the last commit?" A card appears before anything is written or executed.
4. Work in the side panel while the agent runs: files, diff, terminal. Ask it to review or commit when you're done.
5. Move the permission pill between `readonly`, `confirm` and `full` as trust grows.
6. Put standing rules in `AGENTS.md`, repeatable procedures in `SKILL.md`, and recurring jobs on a schedule.

**Persistent conversation terminals**. Reopen a saved conversation on the same Fizz server to reconnect to its side-panel terminals. Processes keep running across refreshes, closed conversation tabs and network interruptions. A second device joins read-only. Select **Take control** to type. Closing the terminal tab from the controlling device ends the process. Deleting a conversation ends all its terminals. Live conversation terminals are listed under **Conversation terminals** in the **terminals** badge on the global status bar — pick one to jump to that conversation and open its terminal.

**Standalone SSH terminals.** Click a host to start a new connection. Live connections appear under **Host terminals** in the **terminals** badge on the global status bar — open it and pick a session to resume it. The list updates across devices. Reloading restores live connections from that page. Closing a tab detaches it. To disconnect everyone, choose **End connection** on the controlling device. Deleting a host also ends its connections.

**Local terminal profiles** use the same keep-alive path: click a local terminal profile to start a connection; reloading or closing its tab only detaches, and live sessions can be resumed from the host terminals group of the same status-bar badge. Deleting the profile ends all of its connections.

Conversation and standalone SSH terminals share a limit of 20 per server with 2,000 lines of scrollback each. They expire 24 hours after the last client disconnects. Send the first message in a draft before switching devices. Sessions live in server memory and cannot survive a server restart or the loss of the underlying SSH channel.

## Scheduled command and script history

Command and script runs on local workspaces save their execution snapshot, status, exit code, stdout and stderr under `<workspace>/.fizz/trigger-runs/<run ID>/{meta.json,output.jsonl}`. This history survives server restarts and deleting the scheduled task. It is not stored in the global data directory. New history directories are Git-ignored; keep existing `.fizz` ignore rules in place and avoid committing logs or credentials.

Open a task's **Run history** to inspect its output, download a JSONL log, or permanently delete an individual finished run using the two-step delete button. **Workspace run history** at the top of Scheduled tasks also shows runs belonging to deleted tasks, including when no tasks remain. **Background tasks** still provides live status and cancellation. Web, desktop and mobile use the same history.

History is not automatically removed. Each run saves at most 10 MiB of log data, including JSONL metadata; saving further output also stops if the bounded disk-write buffer fills. Both cases show an explicit truncation warning. The page previews the latest 400 output chunks; downloading includes all saved chunks and the execution metadata. A restart marks unfinished records as **Service interrupted, outcome unknown** when their history is next read, without retrying commands or guessing an end time. Only runs made after this feature is installed are recorded. If history cannot be created, the command is not started. Monitor workspace disk usage, back up `.fizz/trigger-runs/` if required, and treat all saved output and command arguments as potentially sensitive; URL credential masking is not a general secret filter.

## Git worktree directory

In **Settings → General → Worktree root directory**, select or enter an absolute server path and save it. Leave it blank to use `<data directory>/worktrees/<source workspace ID>/<identifier>`. Choose a location outside the repository to avoid duplicate test discovery and indexing. Changing this setting leaves existing trees in place. Project settings still list legacy `.worktree/` checkouts.

## SSH workspaces

Register a host in **Hosts**, choose "Connect to remote server…" in the workspace picker, then enter a POSIX absolute path such as `/srv/app`. The server probes it over SFTP and reports the failure in place.

From that point the agent's file tools and `run_command` run on that host, the terminal uses an SSH channel, and Git commands execute remotely. Conversations, approvals and history still live on your machine.

> Remote workspaces don't support worktrees, ACP agents, skills/plugins, `AGENTS.md` injection, browser tools or background commands yet. Global MCP and subagents still work. The first connection to any unknown host — from a terminal, SFTP, tunnel, Git, remote workspace or monitoring — pauses for a host-key confirmation dialog. Trust can be session-only or permanent. A changed key is rejected, and concurrent connections presenting different keys for the same address cannot share an approval. Unattended jobs with no UI connected time out and fail closed; trust such a host first through an interactive connection.

Changing a host's connection parameters closes its connections, terminals and tunnels, including those of hosts that transitively use it as a jump host. The next use reconnects with the new parameters; renaming or regrouping does not disconnect sessions. Remote workspace file operations check resolved paths: the workspace root may itself be a symlink, and links within the workspace are allowed, but following links outside it is rejected. An external symlink itself can still be deleted or renamed. SFTP path checks are not an OS-level sandbox against a malicious remote process concurrently replacing symlinks.

## Screenshots

**Files** — edit in Monaco; images, SVG, media, Markdown and HTML get previews.

![File panel](screenshots/desktop_filepanel.png)

**Source control** — branch, diff, stage, commit and push from the browser.

![Source control](screenshots/desktop_gitpanel.png)

**Settings** — models, agents, MCP, skills, plugins, runtimes, usage.

**Settings → MCP → Conversation history** replaces the history plugin. Built-in agents and containers keep the previous setting and can use `read_handoff_history` to recover original messages and tool output, including results from the current turn. Its `action` parameter accepts `overview`, `search`, `read`, `around`, `tools` and `tasks`. Rebuild older containers for protocol 6.

External ACP access is off by default. Enabling it allows agents that advertise HTTP MCP to query earlier turns in the current conversation while they run. Each turn allows up to 8 lookups and 32,000 response characters. Enable “Current handoff only” to restrict access to the latest handoff, with no access on turns without a handoff. Expand the message checkpoint for usage, access status and links to source messages. Filtering cannot guarantee removal of all sensitive data. Results may reach the agent’s model provider. Disabling lookups leaves automatic handoff unchanged.

![Settings](screenshots/setting.png)

**Desktop** — in-process server, themed window, tray.

![Desktop](screenshots/desktop.png)

**Android** — one tab, full-screen content, a drawer for conversations.

<p>
  <img src="screenshots/mobile_home.png" alt="Fizz on Android — home" width="300" />
  <img src="screenshots/mobile_conversation.png" alt="Fizz on Android — conversation" width="300" />
</p>

## Standalone plugins

After the first npm release, use `npm create @fizz/plugin@latest my-plugin` with Node.js 24. Run `npm install`, `npm run typecheck` and `npm run build` in the new directory. The [plugin SDK](packages/plugin-sdk/README.md) supplies the Vite preset and host types without a Fizz checkout.

## Repository map

The server is Hono with Next-style `route.ts` files mounted by path — adding an endpoint means adding a file, not editing a router. Packages are bundled directly, so there is no separate build step for each one.

| Path | Role |
| --- | --- |
| `packages/contracts` | Domain types and HTTP/SSE contracts; no runtime dependencies |
| `packages/workspace` | JSON storage, session source of truth, domain logic |
| `packages/agent` | Model resolution, streaming loop, context compaction, subagents |
| `packages/tools` | Workspace tools plus MCP / ACP / browser / project tool sets |
| `packages/skills` `plugin` `mcp` `acp` `git` `shells` `win-sandbox` | Skills, plugins, MCP, external agents, worktrees, shell detection, Windows sandbox |
| `packages/agent-client` `agent-kit` `agent-ui` `ui` `i18n` | Host contract, shared shell, panels, primitives, EN/ZH copy |
| `apps/server` | Hono, SSE, WebSocket, same-origin web hosting |
| `apps/web` `apps/desktop` `apps/mobile` `apps/extension` | Browser, Electron, Capacitor Android and Chrome extension shells |

There is no router and no second main view: the URL stays `/` and the work area is a set of tabs.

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
