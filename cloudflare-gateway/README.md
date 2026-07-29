# Taskon Pulse Gateway

独立单用户入口。Gateway 在浏览器与私有 Sites 后台之间完成 Firebase 登录、90 天加密会话、同源校验和安全代理；业务数据仍由原 Sites 项目管理。

## 生产密钥

以下值全部通过 Cloudflare Worker Secret 配置，不写入仓库：

- `FIREBASE_API_KEY`
- `FIREBASE_PROJECT_ID`
- `ADMIN_EMAIL`
- `ADMIN_FIREBASE_UID`
- `SESSION_ENCRYPTION_KEY`（32 字节 base64url 或 64 位十六进制）
- `SESSION_ENCRYPTION_KEY_PREVIOUS`（仅密钥轮换时使用）
- `SITE_ORIGIN`
- `SITE_BYPASS_TOKEN`

Firebase 需要启用 Email/Password，只创建并验证固定管理员账号。密码重置使用 Firebase 托管页面，完成后通过 Gateway 的 `/auth/action` 返回 Taskon Pulse 登录页。若后续启用自定义邮件处理页，也可以继续使用相同的 `/auth/action` 路由。

## 安全边界

- 浏览器只连接 Gateway，不接收 Sites 私有访问令牌。
- 除登录、找回、重置和健康检查外，全部页面与 API 都校验管理员会话。
- 所有写请求校验同源 `Origin`。
- Gateway Cookie 不转发给 Sites，上游 Cookie 不返回浏览器。
- 上游若要求 ChatGPT 登录，Gateway 返回自己的不可用页，不执行跳转。
