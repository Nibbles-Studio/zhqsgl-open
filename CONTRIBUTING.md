# 参与贡献

zhqsgl-open 是智慧寝室管理小程序的公开仓库。提交的修改以仓库根目录 [LICENSE](LICENSE) 中的 Apache-2.0 授权。本文件没有另行指定贡献者协议或联系邮箱。

公开讨论只使用虚构数据。含有口令、密钥、真实人员或学校身份的问题按 [SECURITY.md](SECURITY.md) 处理，不要写进 Issue 或拉取请求。

## 环境

需要 Node.js 18 或更高版本，并让 `node` 出现在 `PATH` 中。在仓库根目录按锁文件安装，不执行安装脚本：

```sh
npm ci --ignore-scripts
```

锁文件中的 `resolved` 地址使用 `https://registry.npmjs.org/`。直接依赖以根目录 `package.json` 为准：`tdesign-miniprogram`、`wx-server-sdk`、`xlsx`。安装过程可能打印传递依赖的弃用提示和审计摘要。不要把 `npm audit fix` 当作安装步骤，它会改动锁文件。

`npm ci` 不连接微信云。本地服务会把 `wx-server-sdk` 转到 `local/wx-server-sdk.js`。学生表格导入使用安装结果里的 `xlsx`。

## 检查

在仓库根目录执行：

```sh
node scripts/prepare-cloud.js --check
node database/init.js
npm test
```

`node scripts/prepare-cloud.js --check` 只检查云函数保护行，不改文件。输出最后一行是 `functions`、函数个数和各状态计数。全部为 `present` 时退出码为 0。

`node database/init.js` 是演练。退出码为 0，`applied` 为 false，不连接云端。没有首位管理员环境变量时，`readyToApply` 为 false。这不表示云环境已经可以写入。

`npm test` 的定义是 `node scripts/prepare-cloud.js && node --test tests/*.test.js`。退出码为 0 才算这组 Node 测试通过。测试条数以当次输出为准，不要写死在说明或断言以外的地方。这组命令不编译微信开发者工具，也不连接真实微信云。

测试使用临时目录和虚构数据。已经监听 `127.0.0.1:37891` 的进程属于正在使用的本地演示，测试和手工命令都不要结束它。

## 本地演示

启动、导入 `.local-wechat`、查看演示账号、切换唯一模拟身份、停止和重置，见 [docs/local-development.md](docs/local-development.md)。学校配置、版本冲突、已有库更新和云端初始化见 [docs/deployment.md](docs/deployment.md)。

常用命令：

```sh
node local/start.js start --no-open
node local/start.js stop
node local/start.js reset --no-start
```

`package.json` 里的 `dev:local` 就是 `node local/start.js`。需要附带参数时写成 `npm run dev:local -- start --no-open`。macOS 上的 `启动本地小程序.command` 把参数原样交给同一脚本，并且不下载 Node，也不执行 `npm install`。

默认端口是 `127.0.0.1:37891`。换端口只用于隔离测试；端口不是 37891 时，启动程序不生成给开发者工具导入的副本。

## 不要提交

这些路径和文件已由 `.gitignore` 或 `project.config.json` 的 `packOptions.ignore` 排除。本地生成物里有密钥，不能加入版本库，也不能打进正式小程序包：

- `.env`、`.env.*`、`*.pem`、`*.key`、`*.db`、`*.sqlite*`
- `.local/`、`.local-wechat/`、`.local-data/`、`local/node_modules/`
- `cloudfunctions/**/_shared/`
- `node_modules/`、`project.private.config.json`
- 口令、云密钥、数据库导出、真实名单和照片

`server/shared` 修改后要重新执行 `npm run prepare:cloud`，再上传云函数。`_shared` 是生成的副本。

示例、测试和文档里的人名、手机号、学号、校名都使用仓库里的虚构演示数据。不要把真实学校或真实人员写进示例。

修改已有的 WXML、WXSS 或脚本时，保留该文件原来的换行。不要为了一次小改动重写整份文件。

## 拉取请求

说明改了什么、如何用上面的命令复现，以及微信开发者工具、真机、真实云是否实际运行过。没有运行过就直接写没有运行过。

不要附带真实界面截图、数据库导出、口令文件或本机绝对路径。日志若含有这些内容，先删除再贴出。不要新增徽章、下载统计或联系邮箱。

功能边界以 `server/shared/roles.js` 为准。未列出的云函数保持拒绝。停用入口保持停用，不要为了页面上的旧按钮重新放行。

## 敏感问题

发现口令哈希泄露、会话绕过、云密钥或真实数据进入仓库时，不要开公开 Issue 讨论细节。按 [SECURITY.md](SECURITY.md) 只报告相对路径和影响类别。
