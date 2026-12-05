# 自行部署到 Cloudflare

1. `npm ci`，从 `.env.example` 新建自己的 `.env.local`，将 `VITE_APP_ORIGIN` 改为自己的 HTTPS 域名。
2. `npm run build && npm run check:dist`。
3. 新建 `.local/wrangler.deploy.jsonc`，复制根目录 `wrangler.example.jsonc`。修改 Worker 名、域名与自己的 D1 ID。不要将真实配置提交 Git。
4. 如需已有验证服务，创建自己的 D1 并运行 `npx wrangler d1 migrations apply DB --remote --config .local/wrangler.deploy.jsonc`。生产迁移前先备份并核对目标。
5. 根据实际启用功能设置 Worker Secret。高德服务使用 `AMAP_JS_KEY`、`AMAP_SECURITY_CODE`（准确变量见 `server/types.ts`）；浏览器 JS Key 会通过配置接口交给浏览器，安全码留在服务端。仅开放自己需要的服务。
6. 执行 `npm run deploy:check` 检查，然后 `npm run deploy`。Wrangler 使用登录会话或由环境安全注入的令牌。绑定自己的自定义域名并核对 `APP_ORIGIN`。

`.dev.vars.example` 仅用于本地开发；Apple 验证功能不配置时应保持关闭。`wrangler.local.jsonc` 是本地验证配置，不能代替线上配置。公开分享的 D1/R2、身份、处理器、审核和邮件仍在开发，不要按旧验证服务配置声称它们可用。

公开仓库默认不提交任何账户 ID、真实密钥、部署结果、Worker 日志、私人媒体或 `.nexttime` 包。`VITE_*` 会进入客户端，不得放私钥或服务端安全码。
