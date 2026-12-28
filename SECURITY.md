# 安全策略

## 支持的版本

| 版本 | 安全更新 |
| --- | --- |
| 1.0.x | 支持 |

这个仓库只有公开的 1.0.x。更早的内部记录不在这里。

## 报告漏洞

请使用 GitHub 的私人漏洞报告，不要开公开 Issue：

<https://github.com/Nibbles-Studio/zhqsgl-open/security/advisories/new>

报告里只写影响类别和仓库中的相对路径。例如：「`cloudfunctions/userLogin/index.js` 的成功响应包含口令哈希」。

不要附带这些内容：

- 口令、口令哈希、临时口令、会话、本地密钥、云 API 密钥
- 真实姓名、手机号、学号、工号、openid、照片、寝室名单
- 数据库导出、`.local/`、`.local-wechat/`、`.env` 和备份文件
- 真实学校名称、学院编制、楼栋清单和订阅消息模板 ID
- 可直接复用的请求包、响应包和利用步骤

没有固定的回复时限。维护者会在同一条私人报告里确认是否受理。受理后在私人通告中处理。不受理时会在那里说明原因。需要更多材料时，会先改这份文件，写明接收方式。在那之前，不要把材料寄到仓库里出现过的个人账号，也不要改投到别的网站。

虚构数据下的普通缺陷、文档和功能问题仍使用 [Issues](https://github.com/Nibbles-Studio/zhqsgl-open/issues)。描述时使用 [README](README.md) 里的演示身份，并写上命令和退出码。

## 请保密的内容

Issue、拉取请求、提交说明和日志摘录里不要出现上面列出的口令、身份、学校资料和可复用的请求。

## 身份与密钥

小程序不保存密码，也不保存会话令牌。正式环境的身份来自云函数上下文里的 `OPENID`，再由 `auth_sessions` 关联到 `users`。请求里的 `actor`、角色或 openid 不作为登录身份。

可登录账号保存 `passwordHash`，不保存可登录的明文 `password`。口令规则见 [docs/passwords.md](docs/passwords.md)。会话期限和角色白名单见 [docs/cloud-security.md](docs/cloud-security.md)。

首位管理员只在离线初始化时创建。口令来自环境变量 `STURGEON_ADMIN_PASSWORD`，不要放在命令行参数里。仓库不提供可用口令。本地演示口令由启动程序随机生成，只写入 `.local/demo-accounts.json`。

云凭据只放在 `TENCENTCLOUD_SECRETID` 和 `TENCENTCLOUD_SECRETKEY`。`database/init.js --apply` 才会使用它们。命令行若出现密钥参数，初始化会拒绝并声明没有连接云端。

本地服务只监听 `127.0.0.1`。每个请求都要带本次进程的 `X-Local-Key`。密钥在 `.local/local.key`。`.local-wechat/` 是给开发者工具导入的副本，不要上传，不要提交。

安装使用 `npm ci --ignore-scripts`。不要为了消除审计提示去执行 `npm audit fix`。
