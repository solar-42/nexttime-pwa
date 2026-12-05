# 许可范围与第三方来源

本仓库自行编写的源码和文档采用根目录 MIT License。以下材料保持各自许可，不重新授予 MIT：

- `src/memories/archive/vendor/validator.js`：从 `solar-42/fddm` 生成，Apache-2.0；来源提交在文件头，完整许可位于 `public/licenses/nexttime-archive.txt`。
- `src/public-catalog/vendor/`：fddm 的 Apache-2.0 代码与 AJV 等的 MIT 运行时；具体修改及原许可见该目录 `NOTICE.md` 和 `licenses/`。
- `src/memories/assets/` 的 Lucide SVG 图标及由猫咪图标生成的 PWA 图标：ISC，保留 `src/memories/assets/LICENSE`。`example-stage.svg`、`developer-avatar.svg` 是为此仓库编写的示意图，采用 MIT。
- `src/memories/data/city-points.json`：GeoNames 城市坐标摘录，CC BY 4.0，保留 GeoNames ID；`map-land.json`：Natural Earth 低精度陆地轮廓，public domain。来源见同目录 `map-sources.md`。
- `tests/fixtures/public-records.json` 是 fddm 协议的合成测试数据，非实际演出／歌词；作为测试夹具沿用 fddm 的 Apache-2.0 许可。
- Mediabunny 视频处理依赖采用 MPL-2.0；本项目不修改其库源码。分发其构建代码时须保留原许可及对应源码获取方式：https://github.com/Vanilagy/mediabunny（实际版本以锁文件为准）。
- npm 依赖遵循各自许可证，锁定版本见 `package-lock.json`。本仓库不重新许可依赖。

真实演出资料、歌词、照片、音乐、视频、用户回忆与头像不属于本软件的 MIT 授权。公开演出数据由用户主动从独立 fddm 发行版下载，来源与权利声明见该仓库。第三方地图服务需使用自己的配置并遵循服务条款。

本仓库未包含开发者的两张本机 JPG、私人配置、云端账户 ID、原始工作簿、用户 `.nexttime` 文件或部署日志。若本机提供同名私有 JPG，构建可选用它们；新克隆默认使用示意图。产品名称与开发者署名不代表对第三方修改版本的背书。
