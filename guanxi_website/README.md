# 冠希理财网站 + 后端

这是冠希理财的静态前端和轻量 Node.js 后端版本。

## 本地运行

```bash
npm start
```

启动后访问：

```text
http://localhost:3000
```

## 已实现接口

- `POST /api/auth/register`：注册账号。
- `POST /api/auth/login`：登录账号。
- `POST /api/auth/logout`：退出登录。
- `GET /api/me`：获取当前登录用户。
- `GET /api/transactions`：获取当前用户账单。
- `POST /api/transactions`：新增一笔收入或支出。
- `DELETE /api/transactions/:id`：删除账单。
- `GET /api/stats`：获取收入、支出、结余和分类统计。

## 数据存储

后端会自动创建：

```text
data/db.json
```

当前版本适合朋友体验和小范围测试。正式上线前建议改为 PostgreSQL、MySQL 或 MongoDB，并增加更完整的安全策略。

## GitHub 部署建议

如果只是 GitHub Pages，只能部署静态页面，不能运行这个后端。

如果要让注册、登录和账单保存真正可用，请把整个 `guanxi_website` 目录上传到 GitHub，然后部署到支持 Node.js 的平台，例如 Render、Railway、Fly.io 或自有服务器。

部署命令：

```bash
npm start
```

常见平台会自动读取 `package.json`，启动 `server.js`。
