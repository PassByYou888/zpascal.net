# Z-Series Website Source Code (StarStack Dev Platform Site)

This repository contains **the complete source code of the Z-Series website**, released as an **open-source blank-site template** (site brand: **StarStack Dev Platform / 星栈开发平台**). It includes the public site, the community forum (zforum), the operations console, messaging/friends, operations APIs, the local site service (site-engine), and the source code and build projects for every binary component.

No production content is bundled — only the site framework, page modes, and backend capabilities:

- **No production data**: no user accounts, threads, replies, private messages, submissions, uploaded images, push records, or traffic logs.
- **No passwords, keys, certificates, or tokens**: all credentials are randomly generated on first local startup and written to `zforum/data/` (ignored by `.gitignore`).
- **No downloadable content or prebuilt binaries**: no installers, archives, download directories, or compiled exe/dll files. Runtime binaries are provided as source with build scripts and projects, and must be compiled locally.
- **Everything starts empty**: forum content, the open-source project directory, capabilities, solutions, gallery, and pushes are all created by the deployer. The project directory ships with no preset categories, branches, or projects; administrators create them in the backend. First startup only initializes the administrator account, invite codes, and a generic welcome thread.

> 中文说明：[README.md](README.md)

## Repository Layout

```text
.
├── start.js / start.cmd / start.sh      # Launcher: loads .env and starts site-engine + zforum
├── .env.example                         # Configuration sample
├── wwwroot/                             # Static frontend (HTML / CSS / JS / empty JSON templates)
├── zforum/
│   ├── server.js                        # Node.js host: static site + forum + admin + ops API + NNTP
│   ├── admin.js                         # CLI admin utility (password reset, etc.)
│   ├── rebuild-project-catalog.js       # Rebuild project-directory snapshot from backend data
│   ├── lib/                             # Forum, users, content, taxonomy, mail, guards, views
│   ├── assets/                          # Forum frontend scripts and styles
│   └── service/                         # ZForumHost.cs (optional Windows service wrapper) + build.cmd
├── site-engine/
│   ├── src/zsite_engine.pas             # Directory/recommendation service (Free Pascal)
│   ├── vendor/zcore/                    # Vendored ZCore units (including Learn/)
│   ├── data/                            # Empty-site JSON templates
│   ├── build.cmd / build.sh             # Engine build scripts
│   └── README.md                        # Engine build & data notes
├── tools/README.md                      # Notes on content tooling (not shipped with the blank site)
├── scripts/                             # Build-all helper scripts
└── docs/screenshots/                    # Screenshots taken from a local empty-site run
```

## Main Modules

- `wwwroot/`: public frontend with home, updates, open-source project directory, project board, capabilities, solutions, gallery, search, submission, community, messages/friends, profile, about, contact, and 404 pages; supports Chinese/English, light/dark themes, and responsive layouts.
- `zforum/`: full community backend with invite-code registration/login, boards and threads, replies, messages/friends, submissions, push content, mail templates, a read-only NNTP mirror, traffic stats, and rate limiting.
- `zforum/lib/views.js`, `web.js`: server-rendered pages, routes, and APIs.
- `admin.js` and `/admin/`: operations console and CLI utilities.
- `site-engine/`: a local Free Pascal directory service exposing directory-graph and site-data APIs; the rest of the site still works when it is disabled.
- `wwwroot/assets/*.json` and `site-engine/data/*.json`: empty data templates that run as-is; the directory, categories, and content are created in the backend.

Requirements: **Node.js 18+ (zero npm dependencies, built-in modules only)**. Building the engine requires Free Pascal 3.2.2+; the optional Windows service wrapper requires .NET Framework 4.x `csc.exe`.

## Quick Start (Local Empty Site)

1. Install Node.js 18 or newer.
2. Copy the sample configuration and adjust ports (use 18080 for local tests to avoid port 80):

   ```powershell
   copy .env.example .env
   ```

   Example local `.env`:

   ```ini
   ZF_BIND=127.0.0.1
   ZF_HTTP_PORT=18080
   ZF_ENABLE_HTTP=1
   ZF_ENABLE_HTTPS=0
   ZF_NNTP_PORT=11119
   ZF_ENABLE_NNTP=1
   ZF_PUBLIC_ORIGIN=http://127.0.0.1:18080
   ZF_SITE_HOST=127.0.0.1
   ZF_ENABLE_ENGINE=1
   ZSITE_ENGINE_PORT=18090
   ```

3. Build the optional site engine (recommended; set `ZF_ENABLE_ENGINE=0` to start without it):

   ```powershell
   site-engine\build.cmd
   ```

4. Start the site:

   ```powershell
   node start.js
   ```

5. Open `http://127.0.0.1:18080/`.

### Files Generated on First Startup (not committed)

`zforum/data/` is created automatically on first startup and is ignored by `.gitignore`:

- `zforum/data/initial_credentials.txt`: admin username `admin`, a locally generated random initial password, and 10 one-time invite codes (valid 30 days).
- `zforum/data/admin-console-initial.txt`: initial passcode for the `/admin/` operations console.
- `zforum/data/ops_token.txt`: local operations API token (when enabled).
- `zforum/data/forum.json`: forum database (contains only one generic welcome thread).
- `zforum/data/site-data/`: live site data directory (empty).

Change the forum admin password:

```powershell
cd zforum
node admin.js passwd admin YourNewPassword
```

## Binary Components: Source and Build Instructions

No prebuilt binaries are committed. The runtime executable components can be built from the included sources:

- **Site service `site-engine/zsite_engine.exe` (Windows) or `site-engine/zsite_engine` (Linux/macOS)**
  - Source and project: `site-engine/src/zsite_engine.pas` plus vendored units under `site-engine/vendor/zcore/` (including `Learn/`).
  - Build: `site-engine\build.cmd` on Windows, or `sh site-engine/build.sh` on Linux/macOS.
  - Requires Free Pascal 3.2.2+, uses `-Mdelphi -O2`, and has no external absolute-path dependencies.
  - Details: [`site-engine/README.md`](site-engine/README.md).
- **Windows service wrapper `zforum/bin/ZForumHost.exe` (optional, Windows service deployments only)**
  - Source and project: `zforum/service/ZForumHost.cs` and `zforum/service/build.cmd`.
  - Build: `zforum\service\build.cmd`, which invokes .NET Framework 4.x `csc.exe`.
  - Not required when deploying with `node start.js`.

Build everything on Windows:

```powershell
scripts\build-binaries.cmd
```

> Node.js runtime is not bundled; install it from the official Node.js distribution.

## Empty-Site & Deployment Notes

- All JSON files under `wwwroot/assets/`, `wwwroot/`, and `site-engine/data/` are empty templates (zero counts, empty arrays) and run as-is.
- The open-source project directory, categories, branches, and projects are created in the backend; content build scripts are not distributed with the blank-site template — see [`tools/README.md`](tools/README.md).
- No forum database, user uploads, pushed images, production screenshots, release packages, or download directories are included. Removed media references in static pages use neutral placeholders.
- Capabilities, solutions, gallery, and other pages show empty-state hints until content is added in the backend or via data APIs.
- `__SITE_ORIGIN__` / `__SITE_HOST__` placeholders in pages are replaced at response time from `ZF_PUBLIC_ORIGIN` / `ZF_SITE_HOST` (or the request Host); no page source edits are required.
- Example values such as `contact@example.com` are placeholders; replace them with your own site information before deployment.
- For public deployments, set `ZF_BIND`, `ZF_PUBLIC_ORIGIN`, `ZF_SITE_HOST`, and terminate TLS at a reverse proxy (Nginx/Caddy/IIS) or configure `ZF_CERT_PFX`. Never commit `.env`, `zforum/data/`, `zforum/logs/`, or `zforum/cert/`.
- Change the forum admin password and `/admin/` console passcode immediately after first login.
- `QQ_GROUP` in `zforum/lib/config.js` is empty by default; the community QQ card hides automatically when empty.
- Plain deployments can run `node start.js`; compile `ZForumHost.cs` only when a Windows service is needed.

## Screenshots

All screenshots below were captured from this repository's empty site running locally (Chinese light theme by default; plus dark theme, English UI, and mobile):

### Home & Themes

**Home (Chinese light)**

<img src="docs/screenshots/01-home-zh-light.jpg" alt="Home light" width="720">

**Home (dark theme)**

<img src="docs/screenshots/02-home-dark.jpg" alt="Home dark" width="720">

**Home (English UI)**

<img src="docs/screenshots/03-home-en.jpg" alt="Home English" width="720">

**Home (mobile)**

<img src="docs/screenshots/29-mobile-home.jpg" alt="Mobile home" width="300">

### Public Pages

**Open-source project directory (empty template)**

<img src="docs/screenshots/06-topics.jpg" alt="Project directory" width="720">

**Updates**

<img src="docs/screenshots/07-updates.jpg" alt="Updates" width="720">

**Project board**

<img src="docs/screenshots/08-projects.jpg" alt="Project board" width="720">

**Community activity**

<img src="docs/screenshots/09-community.jpg" alt="Community" width="720">

**Capabilities (empty state)**

<img src="docs/screenshots/04-capabilities-empty.jpg" alt="Capabilities empty" width="720">

**Gallery (empty state)**

<img src="docs/screenshots/05-gallery-empty.jpg" alt="Gallery empty" width="720">

**Solutions (empty state)**

<img src="docs/screenshots/11-solutions-empty.jpg" alt="Solutions empty" width="720">

**Search**

<img src="docs/screenshots/16-search.jpg" alt="Search" width="720">

**Platform**

<img src="docs/screenshots/12-platform.jpg" alt="Platform" width="720">

**Model archive (empty template)**

<img src="docs/screenshots/10-models.jpg" alt="Models" width="720">

**About**

<img src="docs/screenshots/13-about.jpg" alt="About" width="720">

**Contact administrator**

<img src="docs/screenshots/14-contact.jpg" alt="Contact" width="720">

**Content submission**

<img src="docs/screenshots/15-submission.jpg" alt="Submission" width="720">

**Screenshot corridor (empty state)**

<img src="docs/screenshots/25-corridor.jpg" alt="Corridor" width="720">

**One-click distribution directory (empty template)**

<img src="docs/screenshots/26-dist.jpg" alt="Distribution directory" width="720">

**RSS / Atom feeds**

<img src="docs/screenshots/27-feeds.jpg" alt="Feeds" width="720">

**Messages & friends (signed out)**

<img src="docs/screenshots/23-im.jpg" alt="Messages" width="720">

**Knowledge profile & profile**

<img src="docs/screenshots/24-profile.jpg" alt="Profile" width="720">

### Forum & Admin

**Forum home**

<img src="docs/screenshots/17-forum-index.jpg" alt="Forum" width="720">

**Forum thread**

<img src="docs/screenshots/18-forum-thread.jpg" alt="Thread" width="720">

**Forum login**

<img src="docs/screenshots/19-forum-login.jpg" alt="Login" width="720">

**Forum invite-code registration**

<img src="docs/screenshots/20-forum-register.jpg" alt="Register" width="720">

**NNTP read-only mirror docs**

<img src="docs/screenshots/21-forum-nntp.jpg" alt="NNTP" width="720">

**Operations console login**

<img src="docs/screenshots/22-admin-login.jpg" alt="Admin" width="720">

**404 page**

<img src="docs/screenshots/28-404.jpg" alt="404" width="720">

## License

[MIT License](LICENSE) © 2026 StarStack Contributors