# 更新记录

本文件只记录 zhqsgl-open 的公开快照。这个仓库不包含更早的内部历史、旧分支或内部待办。

授权为 Apache-2.0，文本在仓库根目录 [LICENSE](LICENSE)。

## 1.0.0（2026-12-28）

第一份可供新环境和开发者使用的公开快照。本地演示不需要微信云账号。云端部署由使用方按 [docs/deployment.md](docs/deployment.md) 自行执行。

### 本地演示

- 根目录用 `npm ci --ignore-scripts` 按锁文件安装。锁文件下载地址是 `https://registry.npmjs.org/`。
- `npm run dev:local`、`node local/start.js` 和 macOS 上的 `启动本地小程序.command` 都进入 `local/start.js`。启动脚本只使用 PATH 中的 Node.js 18 或更高版本。
- 服务默认只监听 `127.0.0.1:37891`。请求必须携带本地密钥。身份来自 `.local/dev-openid`，不读取请求里的身份字段。
- 首次启动写入虚构的管理员、辅导员、两名学生，以及查寝和整改样例。口令只写在 `.local/demo-accounts.json`，终端不打印口令。
- `stop` 只结束本启动程序记录的进程。`reset` 删除 `.local/data` 和 `.local/demo-accounts.json`，不连接云端。
- 端口为 37891 时可以生成 `.local-wechat/`。AppID 保持 `touristappid`。该目录不要上传，也不要提交。

### 账号、权限和学校配置

- 登录入口是 `userLogin`。小程序不保存密码或会话令牌。
- 角色白名单在 `server/shared/roles.js`。业务函数使用保护层传入的 `actor`。
- 首位管理员由 `database/init.js` 按环境变量离线创建。已有管理员时不覆盖。
- 学校配置是 `school_config` 集合里 `_id` 为 `school` 的一条记录。保存必须带上一次读到的 `version`。冲突时返回 `VERSION_CONFLICT`，不覆盖对方的写入。
- 重复初始化只补齐缺失的集合、索引和角色，不改写已有业务文档，也不写入或覆盖学校配置正文。
- 集合保持仅管理端可读写，小程序端不能直接读写；当前页面经云函数访问。照片上传仍使用 `wx.cloud.uploadFile`。

### 尚未验收

- 微信开发者工具里的编译、预览和上传。
- 真机。
- `database/init.js --apply` 以及任何真实微信云环境。

Node 命令的用法见 [README.md](README.md) 和 [docs/local-development.md](docs/local-development.md)。某一次测试的通过条数不记在这里，以本机 `npm test` 的输出为准。

### 使用前需要知道的差异

- `app.js` 的云环境仍是 `YOUR_CLOUD_ENV_ID`。正式工程的 `project.config.json` 仍是 `touristappid`。
