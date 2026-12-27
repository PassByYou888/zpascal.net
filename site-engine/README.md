# site-engine

`site-engine` 是 Z-Studio 网站的 Pascal 推荐与数据服务，默认监听 `127.0.0.1:18090`，由根目录的 `start.js` 按需拉起。它读取：

- `site-engine/data/catalog.json`：站点能力/项目目录（仓库内为空白模板）
- `site-engine/data/solutions.json`：行业方案（空白模板）
- `site-engine/data/distribution.json`：分发索引（空白模板）
- `site-engine/data/gallery-index.json`：图库索引（空白模板）
- `zforum/data/site-data/*.json`：论坛运营侧生成的站点数据（首次启动自动生成，不入库）

## 源码与依赖

- 引擎主体：`src/zsite_engine.pas`（Object Pascal，Free Pascal 3.2.2+）
- 依赖的 ZCore 单元已随仓库放在 `vendor/zcore/` 与 `vendor/zcore/Learn/`，不依赖任何本机绝对路径或外部目录。

## 构建

需要 Free Pascal Compiler（`fpc`）：

```bat
cd site-engine
build.cmd
```

Linux / macOS：

```sh
cd site-engine
sh build.sh
```

产物为 `site-engine/zsite_engine.exe`（Windows）或 `site-engine/zsite_engine`。仓库不提交编译好的二进制文件，请在本机自行构建。

手动命令等价于：

```sh
fpc -Mdelphi -O2 \
  -Fu"vendor/zcore" -Fu"vendor/zcore/Learn" \
  -FU"build" -o"zsite_engine" "src/zsite_engine.pas"
```

## 数据文件

`data/*.json` 是可直接运行的最小空站点模板。站点管理员可以在部署后替换为自己的数据，或通过运营后台/同步脚本更新；若不启动引擎，可在 `.env` 中设置 `ZF_ENABLE_ENGINE=0`，网站其余部分仍可运行。