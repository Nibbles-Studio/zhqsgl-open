# 本地验收

学校配置的操作步骤见 [school-setup.md](school-setup.md)。下面先记录第三阶段。从「第二阶段历史边界」起是当时已经写明的验收结果，其中的 195 项和 109 个云函数没有改写。

## 第三阶段学校配置（2026-12-28）

只使用虚构数据。源码复制到临时目录后，用空的 npm 缓存重新安装依赖，再执行检查。没有连接微信云或学校系统，没有读取云凭据，没有执行 `database/init.js --apply`。仓库里已有的 `.local` 演示库没有被读取、重置或覆盖。测试服务使用随机回环端口，没有监听 `127.0.0.1:37891`。

临时目录排除 `node_modules`、`.git`、`.local`、`.local-wechat`、`.local-data`、`cloudfunctions/**/_shared/`、密钥和数据库文件。

### 执行环境

- Node.js 24.24.0。文档不记录本机安装路径。
- npm 12.2.3。缓存是空目录。用户配置和全局配置是两个内容为空的 npmrc。文档不记录这些文件的本机路径。
- 没有打开微信开发者工具，没有扫码登录。

### 命令结果

| 命令 | 结果 |
| --- | --- |
| `npm ci --ignore-scripts` | 退出码 0。空缓存下 `added 131 packages, and audited 132 packages`。没有执行安装脚本。输出有 `request` 和 `har-validator` 的弃用警告，并报告 19 个漏洞（8 个中等、8 个高、3 个严重）。没有执行 `npm audit fix` |
| `node scripts/prepare-cloud.js --check` | 退出码 0。`functions 111 {"present":111}`。`npm test` 的准备步骤打印同一行 |
| `node database/init.js` | 退出码 0。`ok` 为 true，`mode` 为 `dry-run`，`target` 为 `memory`，`applied` 为 false，`readyToApply` 为 false。`school_config` 的动作是 `ensure`，权限是 `ADMINONLY`。演示种子关闭。消息为「这是演练，没有连接云端，也没有写入数据。」 |
| `npm test` | 退出码 0。`tests 262`，`suites 15`，`pass 262`，`fail 0`，`cancelled 0`，`skipped 0`，`todo 0`。Node.js 24。 |

`npm test` 的定义仍是 `node scripts/prepare-cloud.js && node --test tests/*.test.js`。

### 学校配置集成

`tests/school-setup-integration.test.js` 里的 4 项测试通过。套件收尾钩子失败，所以全量结果把「学校配置本地联调」列进失败清单。它启动本地 HTTP 服务，加载临时目录里的页面，并调用真实云函数入口和守卫。覆盖范围：

- 无参数演练不写云。内存中的 `--demo` 只创建空的 `school_config`，权限为 `ADMINONLY`，输出不含口令。再次初始化不覆盖已有 `_id` 为 `school` 的版本、学校名称、楼栋 `01` 和原有字段。
- 健康检查在没有本地密钥时返回 401。服务只监听 `127.0.0.1` 的随机端口。小程序副本的 AppID 为 `touristappid`，没有 `cloudfunctionRoot`。`pages/admin/settings/settings` 已登记，并向导使用的 TDesign 组件可以解析。新的本地库里 `school_config` 存在且文档为空。
- 未配置时管理员可以进入首页并看到原流程仍可继续使用，管理员统计成功，用户页使用默认学院。辅导员首页统计成功。查寝页为未配置、不计分、允许提交。分配查寝成功且 `notificationCode` 为 `NOT_CONFIGURED`。客户端调用 `sendSubscriptionMessage` 被拒绝。检查结果保留客户端总分 86，且 `notificationSent` 为 false。学生上报不要求订阅。学生保存学校配置被拒绝。
- 管理员从仪表盘进入向导。第一次保存得到版本 1，立刻再保存得到 `ALREADY_SAVED`。`openImport=1` 会打开账户管理页，批量导入弹窗 `batchImportVisible` 为 true，停在选择文件。保存会丢掉配置里的口令字段，并去掉重复的校区加楼栋。继续编辑后打开扣分并保存。两份页面按同一版本同时保存时，一份成功、一份 `VERSION_CONFLICT`。磁盘上的 `school` 文档只保留胜出的学校名称，失败的名称不在文档里，学院、楼栋和查寝问题保持保存前的内容。再用旧版本写入「青岚冲突未写入」仍然返回 `VERSION_CONFLICT`，文档与冲突后的那一行相同。辅导员和学生可以读到保存结果，不能写。学院列表改为已保存的学院。寝室 `01-201` 在云函数里显示为 `01号楼` 并映射回 `01`，页面在唯一校区下显示「钱湖01号楼」，不会变成 `1号楼` 或「回龙01号楼」。打开扣分后，带上当前 `ruleVersion` 的检查按目录扣分记为 80，忽略客户端传入的扣分。`server/shared/scope.js` 会把合法的 `ruleVersion` 放进检查数据。模板仍为空时分配查寝成功，`notificationCode` 为 `TEMPLATE_DISABLED`。

### 复测差异

收口前的副本曾缺发布元数据或共享模块的原子发布。收口快照在这些文件稳定后重新复制，并包含 `scripts/prepare-cloud.js` 的同目录临时文件再改名、`tests/cloud-logging.test.js`、`tests/prepare-cloud-race.test.js`、`LICENSE`、`THIRD_PARTY_NOTICES.md`、`tests/release-metadata.test.js`、`config/app-info.js`，以及无 `.git` 时用临时仓库检验 `.gitignore` 的测试。跑完后这些文件与工作区一致，没有漂移。`并行准备云函数时共享模块始终是完整文件` 通过。`云函数标准输出不打印口令、哈希、令牌或个人资料` 通过，早先 `updateUser` 得到 `UNAUTHENTICATED` 没有复现。`共享副本被忽略，不进入小程序包` 在这个没有 `.git` 的副本里通过。

公开发布前又跑了一次全量测试，退出码为 0，262 项全部通过。`getAdminStats` 不再把检查记录原样打进服务日志，学校配置套件的收尾钩子通过。部分页面控制台仍可能打印虚构演示数据，留到后续小版本清理。

### 复现

在空的临时目录中放入源码，排除上一节列出的生成物和 `.git`。准备空的 npm 缓存，以及两个空的 npmrc。然后：

```sh
npm ci --ignore-scripts
node scripts/prepare-cloud.js --check
node database/init.js
npm test
```

只跑学校配置集成时，在仓库根目录执行：

```sh
"$NODE" --test tests/school-setup-integration.test.js
```

该测试自己选择临时数据目录和端口 0，并确认没有改用 `127.0.0.1:37891`。

### 限制

- 没有微信开发者工具里的界面编译结果，也没有真实微信云上的读写结果。
- 没有执行 `database/init.js --apply`，没有加载云凭据。
- 没有去掉 `--ignore-scripts` 再安装一次，也没有执行 `npm audit fix`。
- 准备小程序副本时可能通过 HTTPS 下载已固定版本的 `tdesign-miniprogram`。这不连接微信云，也不能代替开发者工具编译。
- 漏洞计数来自 `npm ci` 的提示，不是测试失败数。

## 第二阶段历史边界

2026-12-28。只使用虚构数据。把拟交付的源码复制到临时目录，用空的 npm 缓存重新安装依赖，再执行检查。没有连接微信云或学校系统，没有读取云凭据。仓库里已有的 `.local` 演示库没有被读取、重置或覆盖。

临时目录保留 `.gitignore`，并排除 `node_modules`、`.local`、`.local-wechat`、密钥、数据库和 `cloudfunctions/**/_shared/`。

### 执行环境

- Node.js 24.24.0。新环境安装 Node.js 18 或更高版本即可运行启动脚本和测试。
- npm 12.2.3。使用独立的 npm CLI，空的缓存目录，以及不含凭据的空配置。没有修改系统级 npm 设置。
- 没有已签名的微信开发者工具，没有登录或安装。

### 锁文件

根目录 `package-lock.json` 的 131 个 `resolved` 地址都是 `https://registry.npmjs.org/`。原来指向 `mirrors.cloud.tencent.com` 的 130 条，以及指向 `registry.npmmirror.com` 的 1 条 `tdesign-miniprogram`，只替换了下载主机，版本和 integrity 仍是锁文件里的原值。其中 12 个较旧的包使用 sha1 integrity，其余为 sha512。

直接依赖是 `tdesign-miniprogram` ^1.10.1、`wx-server-sdk` ^3.0.1、`xlsx` 0.18.5。

### 命令结果

| 命令 | 结果 |
| --- | --- |
| `npm ci --ignore-scripts` | 退出码 0。空缓存下装上 131 个包，完整性校验通过。没有执行安装脚本 |
| `node scripts/prepare-cloud.js --check` | 退出码 0。`functions 109 {"present":109}` |
| `node database/init.js` | 退出码 0。`mode` 为 `dry-run`，`target` 为 `memory`，`applied` 为 false。集合权限都是 `ADMINONLY`。演示种子关闭 |
| `npm test` | 退出码 0。`tests 195`，`pass 195`，`fail 0`，`skipped 0`，`cancelled 0`，`todo 0`。墙钟约 8.5 秒 |

`npm test` 的定义是 `node scripts/prepare-cloud.js && node --test tests/*.test.js`。准备步骤生成被忽略的 `_shared` 副本。

用户文档中的启动由测试在临时数据目录执行。监听冲突时测试不会结束已经占用 `127.0.0.1:37891` 的进程。没有对仓库里的 `.local` 执行 `start`、`reset` 或双击启动。

### 已通过的范围

这些都在上面的 `npm test` 里实际执行，不是只确认脚本存在。

- 本地 SDK、回环服务、真实云函数入口、健康检查、身份伪造和限时文件票据。
- 启动脚本拉起本地服务后，页面副本、本地适配器、登录页和云函数一起跑。管理员、辅导员、学生进入各自首页；学生寝室、教师批次和整改链路通过；管理员新建和重置会强制改密。
- `tests/local-batches.test.js` 确认虚构查寝带有 `batchId`，教师能看到自己的批次，他人批次不可见。
- `tests/import-roundtrip.test.js` 的 12 个真实工作簿用例通过，包括前导零、未激活状态和失败行不入库。本地模板下载也通过。
- 角色声明、导入列、建号与重置载荷、空库上的三种角色权限通过。源码扫描没有真实密钥，也没有旧学院名。
- `本地服务日志不写出用户文档中的口令哈希` 通过：服务标准输出和云函数响应里没有口令哈希。

### 复现

在仓库根目录、Node.js 18 或更高版本上：

```sh
npm ci --ignore-scripts
node scripts/prepare-cloud.js --check
node database/init.js
npm test
```

`npm test` 退出码应为 0。学生表格导入依赖安装结果里的 `xlsx`。本地服务把 `wx-server-sdk` 转到 `local/wx-server-sdk.js`，不会因此连接微信云。

### 限制

- 本机没有已签名的微信开发者工具。Node 联调会发到本机回环地址，不代替开发者工具里的编译，也不连接真实微信云。官方工具需自行下载稳定版并扫码登录。导入 `.local-wechat` 时 AppID 保持 `touristappid`，不要上传。
- 没有执行 `database/init.js --apply`，没有加载云凭据。
- 没有去掉 `--ignore-scripts` 再安装一次。启动脚本本身不执行 `npm install`。这次服务是在依赖已经装好的目录里启动的，所以「完全不安装依赖也能登录」还没有单独验证。
- 82 个云函数的 `exports.main` 形式参数仍是 `(event, context)`。保护层调用时仍传入第三参。当前测试不把缺少这个形式参数判为失败。
- `node database/init.js` 仍会警告页面直接访问若干集合。全量测试里的源码扫描已通过，`pages`、`utils`、`app.js` 里没有 `wx.cloud.database`。警告文字和当前页面源码不一致。
- 本轮日志测试覆盖部分业务路径，确认服务标准输出和云函数响应不含口令哈希。正式开源前仍需复核其他事件、检查记录和姓名日志。三个相关云函数仍会打印查询数量和部分业务字段。
- 本地同时只有一个模拟 OPENID。地理位置、部分聚合算子和微信开放接口按本地运行说明失败，不会向外发送。
- 版本库不收录 `node_modules/`、`cloudfunctions/**/_shared/`、`.local/`、`.local-wechat/`、`.local-data/`、口令、密钥和数据库文件。
