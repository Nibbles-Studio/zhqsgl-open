# 安全说明

zhqsgl-open 当前公开版本是 1.0.0。更早的内部记录不在这个仓库里，因此没有可以并列比较的旧公开版本。

本文件不提供安全邮箱、即时通讯账号或私有表单。在维护者把接收方式写进本文件之前，不要把敏感材料发到任何猜测的地址，也不要假设 GitHub 私密报告、Security Advisories 或讨论区已经打开。

## 公开场合不要发送的内容

Issue、拉取请求、提交说明和日志摘录里不要出现：

- 口令、口令哈希、临时口令、会话、本地密钥、云 API 密钥
- 真实姓名、手机号、学号、工号、openid、照片、寝室名单
- 数据库导出、`.local/`、`.local-wechat/`、`.env` 和备份文件
- 真实学校名称、学院编制、楼栋清单和订阅消息模板 ID
- 可直接复用的请求包、响应包和利用步骤

公开缺陷使用仓库 Issues：<https://github.com/NibblesProject/zhqsgl-open/issues>。仓库若还没有公开，或 Issues 没有打开，就先不要改投到别的网站。

可以公开写的内容是虚构数据下的缺陷、文档和功能问题。描述时使用 [docs/local-development.md](docs/local-development.md) 里的演示身份，并说明自己执行的命令和退出码。

## 尚未公布渠道时怎么报告安全问题

只写影响类别和仓库里的相对路径，例如「`cloudfunctions/userLogin/index.js` 的成功响应包含口令哈希」。不要附带账号、请求、响应、截图或真实学校的数据。

维护者需要更多材料时，会先修改本文件并写明接收方式。在那之前，没有第二步可以做。不要把材料发给仓库里出现过的个人账号。

## 身份和口令

小程序不保存密码，也不保存会话令牌。正式环境的身份来自云函数上下文里的 `OPENID`，再由 `auth_sessions` 关联到 `users`。请求里的 `actor`、角色、openid 不作为登录身份。

可登录账号保存 `passwordHash`，不保存可登录的明文 `password`。规则、临时口令和导入账号的未激活状态见 [docs/passwords.md](docs/passwords.md)。会话期限、停用入口和角色白名单见 [docs/cloud-security.md](docs/cloud-security.md)。

首位管理员只在离线初始化时创建，口令来自环境变量，不能放在命令行参数里。仓库和文档不提供可用口令。本地演示口令由启动程序随机生成，只写入 `.local/demo-accounts.json`。

## 本地文件

本地服务只监听 `127.0.0.1`。每个请求都要带本次进程的 `X-Local-Key`。密钥在 `.local/local.key`，模拟身份在 `.local/dev-openid`。同一时间只有这一个模拟身份。

`.local-wechat/` 是给开发者工具导入的副本，适配器里带有本地密钥。不要上传，不要合并回正式工程，不要提交。

这些目录被 git 忽略。`project.config.json` 的 `packOptions.ignore` 还排除 `local`、`server`、`scripts`、`tests`、`database`、`docs`、`.local`、`.local-wechat`、`.local-data`，以及 `.env`、`.db`、`.sqlite`、`.pem`、`.key`。

## 依赖和云端

安装使用 `npm ci --ignore-scripts`，避免执行依赖包里的安装脚本。不要为了消除审计提示去执行 `npm audit fix`。

`database/init.js --apply` 才会使用云凭据。凭据只放在 `TENCENTCLOUD_SECRETID` 和 `TENCENTCLOUD_SECRETKEY`。命令行若出现密钥参数，初始化会拒绝并声明没有连接云端。本快照没有执行过 `--apply`。

`@cloudbase/manager-node` 和 `@cloudbase/node-sdk` 只装在单独的管理机上，不写入小程序依赖。

学校配置、已有库更新和版本冲突的操作说明见 [docs/deployment.md](docs/deployment.md)。

## 已知边界

以下行为来自当前源码。微信开发者工具、真机和真实微信云尚未验收。

- 角色只有 `admin`、`teacher`、`student`。未列入 `server/shared/roles.js` 的云函数默认拒绝。停用入口返回「该入口已停用」。
- 本地 `cloud.openapi` 会失败，不会向外发送订阅消息或其他开放接口调用。
- 本地副本里，小程序端直接数据库调用失败，代码是 `LOCAL_DB_UNAVAILABLE`。
- 检查和整改照片仍由页面调用 `wx.cloud.uploadFile`。初始化不修改云存储权限。
- 本地数据库没有云端那样的事务和唯一索引约束。重复启动不会因此重置已有演示用户。
- `app.js` 里的云环境仍是占位符 `YOUR_CLOUD_ENV_ID`。仓库里的 `project.config.json` 使用 `touristappid`。
