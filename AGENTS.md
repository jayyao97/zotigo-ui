# AGENTS.md

## Project

This repository contains the Zotigo Desktop and Web clients. Keep it small, reviewable, and safe to open source.

## Scope

Both clients manage a running `zotigod` daemon through public HTTP APIs only. Their current surface includes:

- `GET /health`
- `/agents` and `/agents/codex/prepare`
- `/config/profiles`, `/config/models`, `/config/models/test`, and `/skills`
- `/projects`, `/repositories`, `/sources/inspect`, `/sources/directories`, and `/workspaces`
- `/files/capabilities`, `/files/open`, `/files/save`, and `/files/list` for remote workspace text files; `/files/upload` for message attachments
- `/catalog/snapshot`, `/catalog/sessions`, and `/catalog/navigation` (with `/order`, `/pin`, and `/import`)
- `/channels/connections` and `/channels/conversations`
- `/schedules` (list, create, update, delete, and run now)
- `/usage/activity` and `/usage/sessions`
- `/updates`
- `/sessions` and public session actions, items, events, approvals, images, queue, and organization endpoints

Keep the exact contract aligned with `zotigo/docs/zotigod-api.md`. Do not call internal worker endpoints from the Electron UI, preload, or client code.

## UI design and interaction

- For every Desktop, Web and mobile UI change or review, first read [Zotigo UI design](docs/ui-design.md). Use [Apple’s Human Interface Guidelines](https://developer.apple.com/design/human-interface-guidelines) as the shared reference for visual style **and** interaction across the product. Consult the relevant platform and component guidance when designing a new pattern.
- Keep hierarchy, typography, spacing, status meanings, action labels and feedback consistent across clients. Make the main action obvious, disclose secondary detail on demand, and preserve context when navigating or refreshing.
- Adapt navigation, density, controls and input to the platform. Support keyboard and pointer use on Desktop, responsive layouts and touch on Web, and native navigation and accessibility on mobile. Check populated and exceptional states at the affected sizes.
- For Desktop and Web, also read and follow [.codex/skills/zotigo-codex-design-system/SKILL.md](.codex/skills/zotigo-codex-design-system/SKILL.md) for the existing workbench, components and tokens. For mobile, follow [mobile/AGENTS.md](mobile/AGENTS.md) and [iOS design](docs/ios-design.md). Honor explicit user design directions.

## Engineering Rules

- Use pnpm.
- Work on feature branches. Do not commit directly to `master`.
- Keep renderer Node access disabled. Use preload to expose narrow, typed APIs.
- Bind daemon requests and long-lived subscriptions to an immutable host context; never use a process-global selected host. Keep credentials in the backend and scope connection-specific preferences by host. UI language and layout preferences belong to the client, independent of the selected host.
- Follow the layer rule in `docs/architecture.md` (`src → shared`, `backend → shared`, `electron`/`web` → `backend`, `shared`); `tests/layering.test.ts` enforces it.
- Keep zotigod HTTP calls in `backend/`, not scattered through React components. Desktop IPC and Web HTTP adapters call the same application service.
- Mobile (`mobile/`) uses React Native and calls public daemon APIs through its immutable mobile connection client; it must not import Node `backend/`. Share pure types/domain logic; native UI is maintained separately.
- Share React components across Desktop and Web. Folder picking uses `DirectoryBrowser` and the selected daemon, including Local. Other OS integration belongs in Electron; Web authentication and browser transport belong in the Web adapter.
- Manage user-facing renderer copy through typed keys in `shared/i18n/`; include English and Chinese, accessibility labels, and full-sentence interpolation. Follow `docs/localization.md`. Keep protocol values and user/model content unchanged.
- Prefer React local state until there is a concrete need for more state management.
- When a change alters user-visible behavior, update `README.md` / `docs/usage.md` / `docs/installation.md` in the same change. User docs are English first with a Simplified Chinese copy (`README.zh-CN.md`, `docs/zh-CN/`); keep both in sync. Developer references stay English only.
- Avoid speculative abstractions, broad cleanup, auth, code signing, real workers, browser-use, and computer-use unless explicitly requested.
- Daemon process management and updates already exist in a narrow form; do not extend them unless explicitly requested. `electron/daemonManager.ts` lets Desktop build (`go build`) and start a loopback `zotigod` from a Zotigo source checkout when none is healthy (`ZOTIGO_DESKTOP_MANAGE_DAEMON=0` disables it); Web never starts a daemon. `backend/clientUpdates.ts` runs the installed `zotigo-update` helper for the client, and daemon updates go through `/updates`.

## Checks

Run these before handing off meaningful code changes:

```bash
pnpm test
pnpm typecheck
pnpm build
```

## Source distribution

- `install.sh` installs Desktop/Web plus the `daemon-version` pinned daemon using that revision's installer helpers. Keep the pin aligned with the daemon PR/release; local testing may use `--daemon-source`.
- macOS development daemon builds must use the daemon checkout's `scripts/sign-macos-daemon.sh` before publication. Keep the fixed binary path and persistent `com.zotigo.daemon` signing identity; do not silently fall back to ad-hoc signatures. See the daemon installation guide for certificate setup.
- `pnpm build:web` skips the preload build; `pnpm package:desktop` stages only runtime outputs and notices. Node.js 22.12+ is required; the source installer reuses a suitable local runtime or provisions the pinned private runtime.
- Default installation selects the highest stable `vX.Y.Z` tag. The paired daemon owns `scripts/toolchains.sh` and the pinned official download manifest; do not introduce a second toolchain manager.
- Installer smoke tests must use an isolated prefix and HOME, and must not replace a developer's running services.
