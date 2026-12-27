# Z-Series Website Source Code (Z-Studio Site)

This repository contains **the complete source code of the Z-Series website**: the public site, the community forum (zforum), the operations console, messaging/friends, operations APIs, the Z-Series recommendation engine (site-engine), and the content/data tooling.

It is published as an **empty site**:

- **No production data**: no user accounts, threads, replies, private messages, submissions, uploaded images, push records, or traffic logs.
- **No passwords, keys, certificates, or tokens**: all credentials are randomly generated on first local startup and written to `zforum/data/` (ignored by `.gitignore`).
- **No downloadable binaries**: no installers, archives, or prebuilt executables are committed. The runtime executable components are provided as source with build scripts, and must be compiled locally.
- **Everything starts empty**: forum content, project catalog, capabilities, solutions, gallery, and pushes are all built by the deployer. First startup only creates the administrator account, invite codes, and a generic welcome thread.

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
│   ├── rebuild-project-catalog.js       # Rebuild project catalog
│   ├── lib/                             # Forum, users, content, taxonomy, mail, guards, views
│   ├── assets/                          # Forum frontend scripts and styles
│   └── service/                         # ZForumHost.cs (optional Windows service wrapper) + build.cmd
├── site-engine/
│   ├── src/zsite_engine.pas             # Recommendation/catalog service (Free Pascal)
│   ├── vendor/zcore/                    # Vendored ZCore units (including Learn/)
│   ├── data/                            # Empty-site JSON templates
│   ├── tools/                           # Distribution data builder
│   ├── build.cmd / build.sh             # Engine build scripts
│   └── README.md                        # Engine build & data notes
├── tools/                               # Python 3 content/taxonomy/build utilities (stdlib only)
├── scripts/                             # Build-all helper scripts
└── docs/screenshots/                    # Screenshots taken from a local empty-site run
```

## Requirements

- **Node.js 18+** (tested on Node 22; zero npm dependencies, built-in modules only)
- **Python 3** (standard library only, for `tools/` scripts)
- **Free Pascal 3.2.2+** to build the site engine
- **.NET Framework 4.x `csc.exe`** (Windows only) to build the optional `ZForumHost.exe` service wrapper

## Quick Start (Local Empty Site)

```powershell
copy .env.example .env
# For local testing, set ZF_BIND=127.0.0.1 and ZF_HTTP_PORT=18080
site-engine\build.cmd
node start.js
```

Then open `http://127.0.0.1:18080/`.

If you want to start the site without building the engine first, set `ZF_ENABLE_ENGINE=0` in `.env`.

### Files Generated on First Startup (not committed)

- `zforum/data/initial_credentials.txt`: forum admin username `zstudio`, random initial password, and 10 one-time invite codes (valid 30 days).
- `zforum/data/admin-console-initial.txt`: initial passcode for the `/admin/` operations console.
- `zforum/data/ops_token.txt`: local operations API token (when enabled).
- `zforum/data/forum.json`: forum database (contains only one generic welcome thread).
- `zforum/data/site-data/`: live site data directory (empty).

Change the forum admin password:

```powershell
cd zforum
node admin.js passwd zstudio YourNewPassword
```

## Binary Components: Source and Build Instructions

No prebuilt binaries are committed. The runtime executable components can be built from the included sources:

- **Recommendation engine `site-engine/zsite_engine.exe` (Windows) or `site-engine/zsite_engine` (Linux/macOS)**
  - Source: `site-engine/src/zsite_engine.pas` plus vendored units under `site-engine/vendor/zcore/` (including `Learn/`).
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
- No forum database, user uploads, pushed images, production screenshots, release packages, or download directories are included. Removed media references in static pages use neutral placeholders.
- `__SITE_ORIGIN__` / `__SITE_HOST__` placeholders in pages are replaced at response time from `ZF_PUBLIC_ORIGIN` / `ZF_SITE_HOST` (or the request Host); no page source edits are required.
- Replace example values such as `contact@example.com` and organization links with your own site information before deployment.
- For public deployments, set `ZF_BIND`, `ZF_PUBLIC_ORIGIN`, `ZF_SITE_HOST`, and terminate TLS at a reverse proxy (Nginx/Caddy/IIS) or configure `ZF_CERT_PFX`. Never commit `.env`, `zforum/data/`, `zforum/logs/`, or `zforum/cert/`.
- Change the forum admin password and `/admin/` console passcode immediately after first login.
- `QQ_GROUP` in `zforum/lib/config.js` is empty by default; the community QQ card hides automatically when empty.

## Screenshots

All screenshots below were captured from this repository's empty site running locally (Chinese light theme by default; plus dark theme, English UI, and mobile):

### Home & Themes

**Home (Chinese light)**

<img src="docs/screenshots/01-home-zh-light.jpg" alt="Home light" width="720">

**Home (dark)**

<img src="docs/screenshots/02-home-dark.jpg" alt="Home dark" width="720">

**Home (English)**

<img src="docs/screenshots/03-home-en.jpg" alt="Home English" width="720">

**Mobile home**

<img src="docs/screenshots/29-mobile-home.jpg" alt="Mobile home" width="300">

### Public Pages

**Topics**

<img src="docs/screenshots/06-topics.jpg" alt="Topics" width="720">

**Updates**

<img src="docs/screenshots/07-updates.jpg" alt="Updates" width="720">

**Projects**

<img src="docs/screenshots/08-projects.jpg" alt="Projects" width="720">

**Community**

<img src="docs/screenshots/09-community.jpg" alt="Community" width="720">

**Capabilities (empty)**

<img src="docs/screenshots/04-capabilities-empty.jpg" alt="Capabilities empty" width="720">

**Gallery (empty)**

<img src="docs/screenshots/05-gallery-empty.jpg" alt="Gallery empty" width="720">

**Solutions (empty)**

<img src="docs/screenshots/11-solutions-empty.jpg" alt="Solutions empty" width="720">

**Search**

<img src="docs/screenshots/16-search.jpg" alt="Search" width="720">

**Platform (empty template)**

<img src="docs/screenshots/12-platform.jpg" alt="Platform" width="720">

**Model archive**

<img src="docs/screenshots/10-models.jpg" alt="Models" width="720">

**About**

<img src="docs/screenshots/13-about.jpg" alt="About" width="720">

**Contact**

<img src="docs/screenshots/14-contact.jpg" alt="Contact" width="720">

**Submission**

<img src="docs/screenshots/15-submission.jpg" alt="Submission" width="720">

**Screenshot corridor (empty)**

<img src="docs/screenshots/25-corridor.jpg" alt="Corridor" width="720">

**Z-Studio page (empty template)**

<img src="docs/screenshots/26-zstudio.jpg" alt="Z-Studio" width="720">

**Z-AgentHub page (empty template)**

<img src="docs/screenshots/27-zagenthub.jpg" alt="Z-AgentHub" width="720">

**Messages & friends**

<img src="docs/screenshots/23-im.jpg" alt="Messages" width="720">

**Profile**

<img src="docs/screenshots/24-profile.jpg" alt="Profile" width="720">

### Forum & Admin

**Forum index**

<img src="docs/screenshots/17-forum-index.jpg" alt="Forum" width="720">

**Forum thread**

<img src="docs/screenshots/18-forum-thread.jpg" alt="Thread" width="720">

**Forum login**

<img src="docs/screenshots/19-forum-login.jpg" alt="Login" width="720">

**Forum register**

<img src="docs/screenshots/20-forum-register.jpg" alt="Register" width="720">

**NNTP read-only mirror**

<img src="docs/screenshots/21-forum-nntp.jpg" alt="NNTP" width="720">

**Admin console login**

<img src="docs/screenshots/22-admin-login.jpg" alt="Admin" width="720">

**404 page**

<img src="docs/screenshots/28-404.jpg" alt="404" width="720">

## License

[MIT License](LICENSE) © 2026 Z-Series Contributors