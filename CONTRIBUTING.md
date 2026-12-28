# 参与贡献

感谢你愿意改进智慧寝室管理。这个仓库按 [Apache-2.0](LICENSE) 授权。提交代码即表示你同意按同一许可证授权你的贡献。这里没有另外的贡献者协议。

公开讨论只使用仓库里的虚构演示数据。口令、密钥、真实人员或学校资料按 [SECURITY.md](SECURITY.md) 处理，不要写进 Issue 或拉取请求。

## 报告问题

功能缺陷、文档错误和使用问题请开 [Issue](https://github.com/Nibbles-Studio/zhqsgl-open/issues)。

写清楚这三件事：

1. 你执行的命令和退出码。
2. 期望看到的结果，以及实际看到的结果。
3. 微信开发者工具、真机或真实微信云是否实际运行过。没有运行过就直接写没有。

示例只用 README 里的虚构身份。不要附带截图里的真实姓名、数据库导出、口令文件或本机绝对路径。

安全问题不要开公开 Issue，见 [SECURITY.md](SECURITY.md)。

## 提出改动

先开 Issue 说明想改什么，或者直接提交拉取请求。小的文档和笔误可以直接提拉取请求。

改动请保持现有行为的边界：

- 角色和入口以 `server/shared/roles.js` 为准。未列出的云函数保持拒绝。
- 已经停用的入口保持停用，不要为了页面上的旧按钮重新放行。
- 示例、测试和文档里的人名、手机号、学号、校名继续使用虚构演示数据。

## 本地开发

需要 Node.js 18 或更高版本，并且 `node` 在 `PATH` 里。在仓库根目录按锁文件安装，不执行安装脚本：

```sh
npm ci --ignore-scripts
```

直接依赖是 `tdesign-miniprogram`、`wx-server-sdk` 和 `xlsx`。不要把 `npm audit fix` 当作安装步骤，它会改动锁文件。安装不会连接微信云。

本地演示：

```sh
npm run dev:local -- start --no-open
node local/start.js stop
node local/start.js reset --no-start
```

macOS 上的 `启动本地小程序.command` 把参数交给同一脚本。它不下载 Node，也不执行 `npm install`。默认地址是 `127.0.0.1:37891`。启动、演示账号和停止的说明见 [docs/local-development.md](docs/local-development.md)。

已经监听 `127.0.0.1:37891` 的进程是正在使用的本地演示。测试和其他命令不要结束它。

## 测试

提交前在仓库根目录执行：

```sh
node scripts/prepare-cloud.js --check
node database/init.js
npm test
```

`prepare-cloud --check` 只检查云函数保护行，不改文件。`database/init.js` 不带参数时是内存演练，不连接云端。`npm test` 的退出码为 0 才算通过。测试使用临时目录和虚构数据。

修改 `server/shared` 之后，上传云函数前要重新执行 `npm run prepare:cloud`。`cloudfunctions/**/_shared/` 是生成的副本，不要手改后提交。

## 拉取请求

说明改了什么、用哪条命令验证，以及开发者工具、真机、真实云是否实际运行过。

修改已有的 WXML、WXSS 或脚本时，保留该文件原来的换行。不要为了一次小改动重写整份文件。

## 不要提交

这些路径含有本机密钥或生成物，不能进版本库，也不能打进正式小程序包：

- `.env`、`.env.*`、`*.pem`、`*.key`、`*.db`、`*.sqlite*`
- `.local/`、`.local-wechat/`、`.local-data/`
- `cloudfunctions/**/_shared/`
- `node_modules/`、`project.private.config.json`
- 口令、云密钥、数据库导出、真实名单和照片
