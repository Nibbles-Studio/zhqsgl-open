<p align="center">
  <img src="docs/assets/banner.jpg" alt="智慧寝室管理" width="100%">
</p>

<p align="center">
  <img alt="Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-1b4654">
  <img alt="Node.js 18+" src="https://img.shields.io/badge/node-%3E%3D18-339933">
  <img alt="微信小程序" src="https://img.shields.io/badge/platform-WeChat-07C160">
</p>

<p align="center">
  管理员配置学校，辅导员查寝，学生查看寝室和整改。<br>
  本机用虚构数据就能跑起来，不需要微信云账号。
</p>

<p align="center">
  <a href="#快速开始">快速开始</a> ·
  <a href="#演示账号">演示账号</a> ·
  <a href="#学校配置">学校配置</a> ·
  <a href="#文档">文档</a>
</p>

## 能做什么

| 角色 | 在小程序里 |
| --- | --- |
| 管理员 | 填写学校、学院、楼栋和查寝规则，导入学生 |
| 辅导员 | 分配并执行查寝，跟进整改 |
| 学生 | 查看自己的寝室、检查记录和整改 |

页面通过云函数访问数据。小程序不保存密码，也不保存会话令牌。学生导入不会带统一密码。

授权使用 [Apache-2.0](LICENSE)。Copyright 2026 NibblesProject。第三方组件仍使用它们自己的许可，见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 快速开始

需要 Node.js 18 或更高版本，并且 `node` 和 `npm` 在 `PATH` 里。macOS 也可以双击根目录的 `启动本地小程序.command`。

```sh
npm ci --ignore-scripts
npm run dev:local
```

服务只监听 `127.0.0.1:37891`。首次启动把虚构账号写进 `.local/`，终端只提示口令文件的位置，不打印口令。

```sh
node local/start.js start --no-open
node local/start.js stop
node local/start.js reset --no-start
```

`stop` 只结束本程序自己记录的进程。`reset` 会换一套新的虚构数据和口令，不连接云端。

## 演示账号

口令在首次启动后的 `.local/demo-accounts.json`，只给当前用户读取。改密之后以新口令为准。不要提交或转发这个文件。

| 角色 | 姓名 | 手机号 | 学工号 |
| --- | --- | --- | --- |
| 管理员 | 沈示范 | 19900000001 |  |
| 辅导员 | 林示范 | 19900001001 | `T-DEMO-0001` |
| 学生 | 陈示例 | 19900002001 | `S-DEMO-0001` |
| 学生 | 周示例 | 19900002002 | `S-DEMO-0002` |

登录使用手机号或学工号其中之一，再加口令。两名学生的寝室是 `DEMO-1-101`，楼栋是「示范楼」。学生记录上的 `teacherId` 是辅导员引用，不能当作学工号。

本机同时只有一个模拟身份。换角色时先退出，再登录下一个账号。

要在微信开发者工具里看页面，先让本机服务保持运行，再用微信扫码登录[官方稳定版开发者工具](https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html)，导入 `.local-wechat/`。AppID 保持 `touristappid`。这个副本只把业务请求发到 `http://127.0.0.1:37891`。`.local/` 和 `.local-wechat/` 已被 Git 忽略。

## 学校配置

学校名称、学院、楼栋和查寝规则由管理员在 `pages/admin/settings/settings` 里按四步填写。保存成功后可以下载模板并导入学生。

未配置时，学院下拉可能显示四所示例学院：计算机学院、电子工程学院、机械工程学院、经济管理学院。保存之后以数据库里的配置为准。

配置在 `school_config` 集合、`_id` 为 `school` 的一条记录里。再次保存要带上刚读到的 `version`。版本不一致时返回 `VERSION_CONFLICT`，不会覆盖别人刚写入的内容。

## 接到自己的微信云

`app.js` 里的云环境是占位符 `YOUR_CLOUD_ENV_ID`。`project.config.json` 的 AppID 是 `touristappid`。使用自己的小程序时再换成自己的环境 ID 和 AppID。

```sh
npm run prepare:cloud
```

这条命令把 `server/shared` 复制到各个云函数的 `_shared`。正式环境不要打开演示种子。首位管理员只从 `STURGEON_ADMIN_NAME`、`STURGEON_ADMIN_PHONE`、`STURGEON_ADMIN_PASSWORD` 读取。不带参数运行 `database/init.js` 只做内存演练，不会连接云端。

## 测试

```sh
node scripts/prepare-cloud.js --check
node database/init.js
npm test
```

`npm test` 使用临时目录和虚构数据。通过与否看退出码。

## 文档

| 文档 | 内容 |
| --- | --- |
| [本地运行](docs/local-development.md) | 启动、文件位置和演示账号 |
| [部署](docs/deployment.md) | 云函数准备、初始化和已有库 |
| [学校配置](docs/school-setup.md) | 向导、版本和迁移 |
| [参与贡献](CONTRIBUTING.md) | 环境、测试和提交范围 |
| [安全](SECURITY.md) | 哪些内容不要发到公开场合 |
| [更新记录](CHANGELOG.md) | 公开版本 |
| [验收记录](docs/verification.md) | 一次干净安装的命令和结果 |
| [口令](docs/passwords.md) | 哈希、临时口令和导入账号 |
| [会话与权限](docs/cloud-security.md) | 登录、角色和上传边界 |

公开缺陷请写清命令和退出码，示例只用上面的虚构身份。不要附带口令、密钥、真实姓名、手机号、学号或学校资料。处理方式见 [SECURITY.md](SECURITY.md)。
