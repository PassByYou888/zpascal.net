'use strict';

/**
 * 重建 Z 系开源项目分类目录静态快照：
 *   node rebuild-project-catalog.js
 * 线上 /api/discover/catalog 会按 mtime 实时重建；这个脚本生成 assets/project-catalog.json 供前端兜底和巡检使用。
 */
const path = require('path');
const { ProjectCatalog } = require('./lib/project-catalog');

const webRoot = process.env.ZFORUM_WEBROOT || path.resolve(__dirname, '..', 'wwwroot');
const dataDir = process.env.ZFORUM_DATA_DIR || path.join(__dirname, 'data', 'site-data');
const pc = new ProjectCatalog({ dataDir, webRoot });
const cat = pc.build();
const info = pc.writeStatic(path.join(webRoot, 'assets', 'project-catalog.json'));
console.log(JSON.stringify({
  ok: info.ok, file: info.file, bytes: info.bytes,
  counts: cat.counts,
  domains: cat.domains.map((d) => ({ id: d.id, name: d.name, count: d.count, branches: d.branches.length })),
  auto_assigned: cat.auto_assigned
}, null, 2));