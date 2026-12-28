# 智慧寝室管理

智慧寝室管理是一套寝室检查微信小程序。管理员配置学校、学院和楼栋，辅导员查寝并跟进整改，学生查看自己的寝室、检查记录和整改。

这份 `v1.0.0` 快照可以在本机用虚构数据跑通，不需要微信云账号。正式部署由使用方把自己的小程序和云环境接上。本仓库是新的公开历史，不包含原来的内部提交。

授权使用 [Apache-2.0](LICENSE)。

```text
Copyright 2026 NibblesProject
```

第三方组件仍使用它们自己的许可，见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 能做什么

- 管理员、辅导员、学生三种角色登录。小程序不保存密码，也不保存会话令牌。
- 管理员按步骤填写学校名称、学院、校区楼栋、查寝问题和可选扣分、订阅消息模板。
- 辅导员分配和执行查寝，学生提交整改。
- 学生名单可以用表格导入。导入账号不会带统一密码。
- 本地模拟云数据库和云函数。页面通过云函数访问数据，不直接读写数据库。

微信开发者工具、真机和真实微信云还没有在这个快照上验收。Node 联调通过，不能写成小程序已经在微信里编译通过。

## 环境

需要 Node.js 18 或更高版本，并且 `node` 和 `npm` 在 `PATH` 里。macOS 可以双击根目录的 `启动本地小程序.command`，它只使用 `PATH` 中的 Node.js，不下载运行时，也不安装依赖。

## 安装并启动

在仓库根目录执行：

```sh
npm ci --ignore-scripts
npm run dev:local
```

`npm ci --ignore-scripts` 按锁文件安装，下载地址是 `https://registry.npmjs.org/`，不执行安装脚本，也不连接微信云。直接依赖是 `tdesign-miniprogram`、`wx-server-sdk` 和 `xlsx`。

默认服务只监听 `127.0.0.1:37891`。它不接受局域网或公网连接。首次启动在 `.local/` 写入虚构账号和数据。终端只提示口令文件的位置，不打印口令。

常用命令：

```sh
node local/start.js start --no-open
node local/start.js stop
node local/start.js reset --no-start
```

`stop` 只结束本程序自己记录的进程。`reset` 删除 `.local/data` 和 `.local/demo-accounts.json`，然后重新生成虚构数据和新口令。它不连接云端。

不需要自动打开微信开发者工具时，使用 `start --no-open`。

## 演示账号

口令不在仓库里。首次启动后查看本机文件 `.local/demo-accounts.json`。这个文件只给当前用户读取。在小程序里改密之后，以新口令为准，文件不会自动更新。不要提交、转发，也不要写进正式环境。

| 角色 | 姓名 | 手机号 | 学工号 |
| --- | --- | --- | --- |
| 管理员 | 沈示范 | 19900000001 |  |
| 辅导员 | 林示范 | 19900001001 | `T-DEMO-0001` |
| 学生 | 陈示例 | 19900002001 | `S-DEMO-0001` |
| 学生 | 周示例 | 19900002002 | `S-DEMO-0002` |

登录使用手机号或学工号其中之一，再加口令。学生记录上的 `teacherId` 是辅导员引用，不能当作学工号。两名学生的寝室是 `DEMO-1-101`，楼栋是「示范楼」。这些都是虚构数据。

本机同时只有一个模拟微信身份。换角色时先退出，再登录下一个账号。请求里自带的 openid、角色或 `actor` 会被丢掉。

## 在微信开发者工具里看页面

本快照没有在开发者工具里执行过编译。需要看页面时：

1. 先让本机服务监听 `127.0.0.1:37891`。
2. 从[微信官方稳定版](https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html)安装开发者工具，并用微信扫码登录。
3. 导入仓库下生成的 `.local-wechat/`。AppID 保持 `touristappid`，不要填写真实小程序，不要上传。
4. 该副本只把业务请求发到 `http://127.0.0.1:37891`。

`.local/` 和 `.local-wechat/` 含有本地密钥和演示口令，已经被 Git 忽略。

## 学校配置

学校名称、学院、楼栋和查寝规则不写死在代码里。管理员登录后，从仪表盘进入 `pages/admin/settings/settings`，按四步填写并保存。保存成功后可以下载模板并导入学生。

未配置时，学院下拉可能显示 `config/school.js` 里的四所示例学院：计算机学院、电子工程学院、机械工程学院、经济管理学院。那不是某一所学校的编制。保存之后以数据库里的配置为准。

配置保存在 `school_config` 集合、`_id` 为 `school` 的一条记录里。再次保存必须带上刚读到的 `version`。版本不一致时返回 `VERSION_CONFLICT`，不会覆盖别人刚写入的内容。

初始化只建立空集合，不写入校名。步骤、环境变量和已有数据库的规则见 [docs/deployment.md](docs/deployment.md)。

## 接到自己的微信云

`app.js` 里的云环境仍是占位符 `YOUR_CLOUD_ENV_ID`。`project.config.json` 的 AppID 仍是 `touristappid`。使用自己的小程序时再换成自己的环境 ID 和 AppID。

上传云函数前，在仓库根目录执行：

```sh
npm run prepare:cloud
```

它把 `server/shared` 复制到各个云函数的 `_shared`。正式环境不要打开演示种子。首位管理员只从 `STURGEON_ADMIN_NAME`、`STURGEON_ADMIN_PHONE`、`STURGEON_ADMIN_PASSWORD` 读取，口令不要放在命令行参数里。

`database/init.js --apply` 没有在真实云上执行过。不带参数运行它只做内存演练，不会连接云端。

## 测试

```sh
node scripts/prepare-cloud.js --check
node database/init.js
npm test
```

`npm test` 会先准备云函数共享模块，再运行 `tests/*.test.js`。测试使用临时目录和虚构数据，不连接微信云。通过与否看退出码。

`v1.0.0` 在 Node.js 24 上的结果是 262 项全部通过，失败 0，跳过 0，退出码 0。

照片上传仍由页面调用 `wx.cloud.uploadFile`。初始化不会把云存储改成仅管理端可读写。

## 文档

| 文档 | 内容 |
| --- | --- |
| [docs/local-development.md](docs/local-development.md) | 本地启动、文件位置和暂不模拟的能力 |
| [docs/deployment.md](docs/deployment.md) | 云函数准备、初始化、已有库和学校配置 |
| [docs/school-setup.md](docs/school-setup.md) | 学校配置的填写和迁移 |
| [docs/verification.md](docs/verification.md) | 一次干净安装的验收记录 |
| [docs/cloud-security.md](docs/cloud-security.md) | 会话、角色和上传边界 |
| [docs/passwords.md](docs/passwords.md) | 哈希、临时口令和导入账号 |
| [CONTRIBUTING.md](CONTRIBUTING.md) | 本地开发、测试和提交范围 |
| [SECURITY.md](SECURITY.md) | 敏感信息怎么处理 |
| [CHANGELOG.md](CHANGELOG.md) | 公开版本记录 |

## 安全

不要在 Issue、拉取请求或日志里粘贴口令、密钥、真实姓名、手机号、学号、照片、数据库导出或真实学校资料。公开缺陷请写清命令和退出码，示例只用上面的虚构身份。处理方式见 [SECURITY.md](SECURITY.md)。

## 已知限制

- 开发者工具、真机和真实微信云尚未验收。
- 订阅消息、微信登录和手机号快速验证在本地会失败，不会向外报成功。
- 同一台机器不能同时保持多个登录身份。
- 自助注册和旧的验证码入口已停用。
- 部分旧页面仍会向控制台打印调试信息。服务端统计接口不再打印检查记录和身份字段。后续小版本会继续收日志。
