# NextTime PWA

记录演出，也记录我们如何相见。

NextTime 是一个本地优先的演出与回忆 PWA：回忆、足迹、演出、助手四个标签，适配手机、iPad 和桌面。使用 Vue、TypeScript、Vite、IndexedDB / OPFS 与 Cloudflare Workers。

## 当前功能

- 从独立 `solar-42/fddm` 公共发行版按需下载演出资料，并增量更新本机目录。
- 演出筛选、详情、高德地图位置与足迹；整理片段、照片及本机视频回看副本。
- 标准 `.nexttime` 文件导入、预览、导出；最近删除与恢复；主题、个人及助手外观设置。
- 离线页面、更新提示、照片全屏浏览、分享与保存。

公开回忆分享正在开发。本机已支持选择片段、清理媒体元数据、卡片和完整阅读预览、保存及恢复草稿、确认后下载公开副本。尚未接入公开广场、上传、邮箱身份、审核和撤回；请勿将源码存在误认为线上服务已开放。`validation.html` 以及 CloudKit / Apple / MapKit 相关代码保留为历史验证工具，不是当前产品对这些服务的可用性承诺。

## 本地启动

需要 Node.js 22.12+、npm。完整媒体测试另外需要 FFmpeg 6+ 和 FFprobe。复制示例只针对新克隆；已有私人配置请保留。

```sh
npm ci
cp .env.example .env.local
npm run dev
```

打开终端显示的 URL。默认使用示意图，演出目录初始为空。地图、目录中转、身份等 API 需要自行配置 Worker；纯前端 dev server 不代理线上私人账户。

```sh
npm run build
npm run check:dist
```

## 测试及格式依赖

文件互通测试直接使用独立 fddm 仓库的校验器和合成夹具。将两仓库作为兄弟目录，固定参考版本：

```text
workspace/
  nexttime-pwa/  # 本仓库；目录名也可为 pwa
  fddm/
```

```sh
git clone https://github.com/solar-42/fddm.git ../fddm
git -C ../fddm checkout 717fe29e314d83b4c6997f8094b03bbbf0e49c67
npm ci --prefix ../fddm
npm test
```

请在全新 fddm 克隆上执行 checkout，避免切换自己的在用资料仓库。CI 使用同样的固定提交。普通构建不依赖 fddm 文件夹；重新生成校验器才需要它。Swift 互通验证另需原生项目，详见 `docs/development.md`。

## 部署

见 `docs/deployment.md`。仓库只提供配置模板，不包含正在运行网站的凭据、账户 ID 和部署目标。新上传服务尚未提供，不会自动创建 R2、付费处理器或邮件资源。

## 代码与数据

`src/` 是客户端，`server/` 是 Worker，`migrations/` 是已有验证服务的增量迁移，`shared/` 是共享契约，`tests/` 是测试，`scripts/` 是构建及验证工具。

演出资料、用户回忆、真实头像和现场照片不随仓库发布。原始照片与私密配置仍可在本机使用，详见 `NOTICE.md`。

## License

原创源码与文档采用 **MIT**。fddm 校验器保留 Apache-2.0、图标保留 ISC、城市参考坐标保留 CC BY 4.0；具体范围和完整原许可见 `NOTICE.md`。软件开源许可不覆盖演出音乐、歌词、照片、用户内容或第三方服务。
