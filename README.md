# Z 系网站源代码（星栈开发平台 Site）

这是 **Z 系网站的完整源代码**仓库，采用 **开源空站模板** 形态发布（站点品牌：**星栈开发平台 / StarStack Dev Platform**）。仓库包含对外展示站、社区论坛（zforum）、运营后台、消息与好友、运营 API、站点推荐服务（site-engine）以及全部二进制组件的源码与构建工程。

仓库不携带任何生产内容，只提供网站框架、页面模式与后台能力：

- **不包含任何生产数据**：没有用户账号、帖子、回复、私信、投稿、上传图片、站点推送记录或统计日志。
- **不包含任何密码、密钥、证书或 Token**：所有凭据在首次启动时于本机随机生成，并写入被 `.gitignore` 忽略的 `zforum/data/`。
- **不包含任何可下载内容或预编译二进制**：没有安装包、压缩包、下载目录或编译好的 exe/dll；网站运行所需的二进制组件均以源码形式提供，并附带编译脚本与工程，由使用者自行编译。
- **所有内容由使用者自行建设**：论坛、开源项目目录、能力目录、行业方案、图库与推送内容均从空数据开始。开源项目目录不预置分类、分支或项目，由管理员在后台按需创建；首次启动只初始化管理员、邀请码与一篇通用欢迎帖。

> English version: [README_EN.md](README_EN.md)

## 目录结构

```text
.
├── start.js / start.cmd / start.sh      # 统一启动器：读取 .env，拉起 site-engine 与 zforum
├── .env.example                         # 配置样例（复制为 .env 使用）
├── wwwroot/                             # 静态展示站（HTML / CSS / JS / 空白 JSON 数据模板）
├── zforum/
│   ├── server.js                        # Node.js 站点宿主：静态站 + 论坛 + 后台 + 运营 API + NNTP
│   ├── admin.js                         # 命令行运维工具（重置密码等）
│   ├── rebuild-project-catalog.js       # 按后台数据重建开源项目目录静态快照
│   ├── lib/                             # 论坛、用户、内容、分类、邮件、风控、视图等模块
│   ├── assets/                          # 论坛前端脚本与样式
│   └── service/                         # ZForumHost.cs（Windows 服务包装器源码与构建脚本）
├── site-engine/
│   ├── src/zsite_engine.pas             # 推荐与目录服务（Object Pascal / Free Pascal）
│   ├── vendor/zcore/                    # 引擎依赖的 ZCore 单元闭包（随仓库自带）
│   ├── data/                            # 空站点 JSON 数据模板
│   ├── build.cmd / build.sh             # 引擎构建脚本
│   └── README.md                        # 引擎构建与数据说明
├── tools/README.md                      # 内容构建工具说明（生产内容脚本不随空站分发）
├── scripts/                             # 一键构建全部二进制组件的脚本
└── docs/screenshots/                    # README 截图（由空白站点本地启动后截取）
```

## 主要模块

- `wwwroot/`：展示站前端，包含首页、动态、开源项目目录、项目看板、能力目录、行业方案、图库、搜索、投稿、社区动态、消息与好友、个人资料、关于、联系、404 等页面，支持中英文切换、明暗主题和响应式布局。
- `zforum/`：完整社区后端，包含邀请码注册/登录、板块与主题、回帖、站内消息与好友、投稿、内容推送、邮件模板、NNTP 只读镜像、访问统计与限流保护。
- `zforum/lib/views.js`、`web.js`：服务端渲染页面、路由与 API。
- `admin.js` 与 `/admin/`：运营后台与命令行管理工具。
- `site-engine/`：Pascal 编写的本地推荐与目录服务，提供目录图谱与站点数据接口；不启动引擎时网站主体仍可运行。
- `wwwroot/assets/*.json`、`site-engine/data/*.json`：可直接运行的空数据模板；项目目录、分类与内容均在后台建立。

运行依赖：**Node.js 18+（零 npm 依赖，使用 Node 内置模块）**。引擎构建需要 Free Pascal 3.2.2+；Windows 服务包装器需要 .NET Framework 4.x 的 `csc.exe`。

## 快速开始（本地空白站点）

1. 安装 Node.js 18 或更新版本。
2. 复制配置并修改端口（本地测试建议使用 18080，避免占用 80 端口）：

   ```powershell
   copy .env.example .env
   ```

   `.env` 本地示例：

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

3. 构建推荐引擎（可选，但建议；没有引擎时可把 `ZF_ENABLE_ENGINE` 设为 `0` 先运行站点）：

   ```powershell
   site-engine\build.cmd
   ```

4. 启动：

   ```powershell
   node start.js
   ```

5. 浏览器打开 `http://127.0.0.1:18080/`。

### 首次启动自动生成的文件

首次启动时，`zforum/data/` 会自动创建（该目录已被 `.gitignore` 忽略，不会进入仓库）：

- `zforum/data/initial_credentials.txt`：管理员用户名 `admin`、本机随机生成的初始密码，以及 10 个首批邀请码（单次使用、30 天有效）。
- `zforum/data/admin-console-initial.txt`：运营后台 `/admin/` 的初始管理口令。
- `zforum/data/ops_token.txt`：运营 API 的本地 Token（如启用）。
- `zforum/data/forum.json`：论坛数据库（仅含 1 篇空白站点欢迎帖）。
- `zforum/data/site-data/`：站点动态数据目录（空）。

修改论坛管理员密码：

```powershell
cd zforum
node admin.js passwd admin 你的新密码
```

## 二进制组件：源码与构建方式

仓库**不提交任何预编译二进制**。网站运行时会用到以下可执行组件，二者的源码、依赖和构建工程都已包含在仓库中：

- **推荐服务 `site-engine/zsite_engine.exe`（Windows）或 `site-engine/zsite_engine`（Linux/macOS）**
  - 源码与工程：`site-engine/src/zsite_engine.pas`，依赖单元位于 `site-engine/vendor/zcore/`（含 `Learn/` 闭包）。
  - 构建：Windows 执行 `site-engine\build.cmd`；Linux / macOS 执行 `sh site-engine/build.sh`。
  - 要求 Free Pascal 3.2.2+，使用 `-Mdelphi -O2`，不依赖任何外部绝对路径。
  - 细节见 [`site-engine/README.md`](site-engine/README.md)。
- **Windows 服务包装器 `zforum/bin/ZForumHost.exe`（仅 Windows 服务部署需要）**
  - 源码与工程：`zforum/service/ZForumHost.cs` 与 `zforum/service/build.cmd`。
  - 构建：`zforum\service\build.cmd`，调用 .NET Framework 4.x 的 `csc.exe`。
  - 直接运行 `node start.js` 部署时不需要该组件。

Windows 下可一次构建全部组件：

```powershell
scripts\build-binaries.cmd
```

> Node.js 运行时不属于仓库内容，请从 Node.js 官方渠道安装。

## 空白站点与数据说明

- `wwwroot/assets/*.json`、`wwwroot/*.json` 与 `site-engine/data/*.json` 均为**空白数据模板**（计数为 0、数组为空），可直接运行。
- 开源项目目录、分类、分支与项目全部由后台创建；内容构建脚本不随空站模板分发，说明见 [`tools/README.md`](tools/README.md)。
- 论坛数据库、用户上传、推送图片、生产截图、发布包和下载目录均未随仓库分发；静态页面中涉及被移除媒体资源的位置使用中性占位图，不指向任何外部私有资源。
- 能力目录、行业方案、图库等页面在空白状态下显示空状态提示；部署后可在后台或数据接口中录入自己的内容。
- 页面中的 `__SITE_ORIGIN__` / `__SITE_HOST__` 是域名占位符，zforum 在响应静态页面时会按 `.env` 中的 `ZF_PUBLIC_ORIGIN` / `ZF_SITE_HOST` 或请求 Host 自动替换，不需要改页面源码。
- 页面中的 `contact@example.com` 等示例值均为占位，部署前请按需修改为自己的站点信息。

### 部署安全清单

- 修改 `.env` 中的 `ZF_BIND`、`ZF_PUBLIC_ORIGIN`、`ZF_SITE_HOST`；公网部署建议使用 Nginx/Caddy/IIS 反向代理终止 TLS，保持 `ZF_ENABLE_HTTPS=0`，或自行配置 `ZF_CERT_PFX`。
- 首次登录后立即修改论坛管理员密码与 `/admin/` 后台口令；不要提交 `.env`、`zforum/data/`、`zforum/logs/`、`zforum/cert/`。
- `zforum/lib/config.js` 中的 `QQ_GROUP` 默认为空；如不需要社区 QQ 群模块可保持为空（侧栏卡片会自动隐藏）。
- 注册采用邀请码制；账号资料核验规则、板块设置等均可在 `zforum/lib/config.js`、`zforum/lib/store.js` 中按需调整。
- 普通部署直接运行 `node start.js` 即可；需要 Windows 服务常驻时再编译并使用 `ZForumHost.cs`。

## 截图

以下截图均由本仓库的空白站点在本地启动后实际截取（默认中文浅色主题；另有暗色主题、英文界面与移动端视图）：

### 首页与主题

**中文浅色首页**

<img src="docs/screenshots/01-home-zh-light.jpg" alt="中文浅色首页" width="720">

**暗色主题首页**

<img src="docs/screenshots/02-home-dark.jpg" alt="暗色主题首页" width="720">

**英文界面首页**

<img src="docs/screenshots/03-home-en.jpg" alt="英文界面首页" width="720">

**移动端首页**

<img src="docs/screenshots/29-mobile-home.jpg" alt="移动端首页" width="300">

### 展示站页面

**开源项目目录（空白模板）**

<img src="docs/screenshots/06-topics.jpg" alt="开源项目目录" width="720">

**动态与更新**

<img src="docs/screenshots/07-updates.jpg" alt="动态与更新" width="720">

**项目看板**

<img src="docs/screenshots/08-projects.jpg" alt="项目看板" width="720">

**社区动态**

<img src="docs/screenshots/09-community.jpg" alt="社区动态" width="720">

**能力目录（空白状态）**

<img src="docs/screenshots/04-capabilities-empty.jpg" alt="能力目录空白状态" width="720">

**截图图库（空白状态）**

<img src="docs/screenshots/05-gallery-empty.jpg" alt="图库空白状态" width="720">

**行业方案（空白状态）**

<img src="docs/screenshots/11-solutions-empty.jpg" alt="行业方案空白状态" width="720">

**搜索页**

<img src="docs/screenshots/16-search.jpg" alt="搜索页" width="720">

**平台技术（空白模板）**

<img src="docs/screenshots/12-platform.jpg" alt="平台技术" width="720">

**模型库存档**

<img src="docs/screenshots/10-models.jpg" alt="模型库存档" width="720">

**关于**

<img src="docs/screenshots/13-about.jpg" alt="关于" width="720">

**联系管理员**

<img src="docs/screenshots/14-contact.jpg" alt="联系管理员" width="720">

**内容投稿**

<img src="docs/screenshots/15-submission.jpg" alt="内容投稿" width="720">

**截图走廊（空白状态）**

<img src="docs/screenshots/25-corridor.jpg" alt="截图走廊" width="720">

**一键分发目录（空白模板）**

<img src="docs/screenshots/26-dist.jpg" alt="一键分发目录" width="720">

**RSS / Atom 订阅**

<img src="docs/screenshots/27-feeds.jpg" alt="RSS / Atom 订阅" width="720">

**消息与好友（未登录状态）**

<img src="docs/screenshots/23-im.jpg" alt="消息与好友" width="720">

**知识画像与个人资料**

<img src="docs/screenshots/24-profile.jpg" alt="知识画像与个人资料" width="720">

### 论坛与后台

**社区论坛首页**

<img src="docs/screenshots/17-forum-index.jpg" alt="社区论坛首页" width="720">

**论坛主题帖**

<img src="docs/screenshots/18-forum-thread.jpg" alt="论坛主题帖" width="720">

**论坛登录**

<img src="docs/screenshots/19-forum-login.jpg" alt="论坛登录" width="720">

**论坛邀请码注册**

<img src="docs/screenshots/20-forum-register.jpg" alt="论坛注册" width="720">

**NNTP 只读镜像说明**

<img src="docs/screenshots/21-forum-nntp.jpg" alt="NNTP 只读镜像说明" width="720">

**运营后台登录**

<img src="docs/screenshots/22-admin-login.jpg" alt="运营后台登录" width="720">

**404 页面**

<img src="docs/screenshots/28-404.jpg" alt="404 页面" width="720">

## 许可证

[MIT License](LICENSE) © 2026 StarStack Contributors