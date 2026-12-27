# 内容构建工具说明

为避免开源仓库携带生产内容，正式的站点目录、项目清单与分发数据构建脚本不随空站模板分发。

站点部署后，请通过管理后台或你自己的数据管线维护以下空模板文件：

- `wwwroot/assets/project-catalog.json`
- `wwwroot/assets/taxonomy.json`
- `wwwroot/catalog.json`
- `wwwroot/assets/gallery.json`
- `zforum/lib/project-taxonomy.v2.json`

开源项目目录不预置任何分类与项目，由后台按实际需要创建。
