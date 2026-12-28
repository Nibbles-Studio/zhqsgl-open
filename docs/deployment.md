# 部署与现有库更新

本地演示不需要云账号，步骤见 [local-development.md](local-development.md)。本文说明如何按需准备微信云，以及已有数据库再次初始化时会保留什么。

微信开发者工具、真机和真实微信云尚未验收。本文命令里，演练、`--demo` 和 `prepare-cloud --check` 可以在没有云凭据时执行。`--apply` 会写入指定环境；这份公开快照没有执行过它。

## 架构

正式小程序和本地副本进入同一套云函数保护层。正式路径使用 `app.js` 里的 `wx.cloud.init`。本地副本只在 `.local-wechat/` 中把调用改到本机。

```mermaid
flowchart TD
  pages["页面与 utils/session.js"]
  official["正式工程 callFunction"]
  adapter[".local-wechat 适配器"]
  loop["127.0.0.1:37891"]
  guard["guard.protect"]
  policy{"roles.js"}
  scope["scope.js"]
  handler["业务函数第三参 actor"]
  cloudDb[("微信云数据库")]
  localDb[(".local/data")]

  pages --> official
  pages --> adapter
  official --> guard
  adapter --> loop
  loop --> guard
  guard --> policy
  policy -->|business| scope
  policy -->|public、session、internal| handler
  policy -->|retired 或未列出| deny["拒绝"]
  scope --> handler
  handler -->|正式环境的 wx-server-sdk| cloudDb
  handler -->|本机 local/sdk.js| localDb
```

同一次调用只进入其中一个数据库。正式环境写入微信云数据库，本地进程经 `local/sdk.js` 写入 `.local/data`。本地身份由 `.local/dev-openid` 决定。请求里的 openid、角色和 `actor` 会被丢掉。

## 部署前的本地核对

在仓库根目录、Node.js 18 或更高版本上执行：

```sh
npm ci --ignore-scripts
node scripts/prepare-cloud.js --check
node database/init.js
```

`npm ci --ignore-scripts` 按锁文件从 `https://registry.npmjs.org/` 安装，不执行安装脚本，也不连接微信云。可能出现依赖弃用提示和审计摘要。不要接着执行 `npm audit fix`。

`prepare-cloud --check` 退出码为 0，且输出的状态都是 `present`，才表示保护行齐全。无参数的 `node database/init.js` 退出码为 0，`mode` 为 `dry-run`，`target` 为 `memory`，`applied` 为 false。没有管理员环境变量时 `readyToApply` 为 false。

全量 Node 测试是 `npm test`。它会先准备被 git 忽略的 `_shared`，再运行 `node --test tests/*.test.js`。退出码以当次输出为准。它不代替开发者工具或真实云。

## 准备云函数

```sh
npm run prepare:cloud
```

脚本把 `server/shared/*.js` 复制到每个 `cloudfunctions/<函数名>/_shared/`。这是复制，不是符号链接。已有保护行的 `index.js` 会保留原样，包括原来的 CRLF。缺少 `guard.js`、`session.js` 或 `roles.js` 时，准备失败。

修改 `server/shared` 后要重新准备，再上传云函数。`_shared` 不要提交。

`project.config.json` 的 `packOptions.ignore` 排除 `server`、`scripts`、`tests`、`database`、`docs`、`local`、`.local`、`.local-wechat`、`.local-data`、`local/node_modules`，以及后缀 `.env`、`.db`、`.sqlite`、`.pem`、`.key`。上传使用正式工程，不要上传 `.local-wechat/`。

## 正式小程序里要改的占位

当前 `app.js` 在启动时执行：

```js
wx.cloud.init({
  env: 'YOUR_CLOUD_ENV_ID',
  traceUser: true,
})
```

接入自己的云环境时，把 `YOUR_CLOUD_ENV_ID` 换成该环境的 ID。仓库里的 `project.config.json` 使用 `touristappid`，只能作为游客或测试号。正式小程序使用自己在微信公众平台登记的 AppID。这两处替换属于使用方的部署配置，本快照没有代填，也没有上传。

本地副本会把 AppID 固定为 `touristappid`，关闭合法域名校验，并且不带 `cloudfunctionRoot`。它只访问 `http://127.0.0.1:37891`。导入步骤见 [local-development.md](local-development.md)。开发者工具需要自行从微信官方稳定版下载并扫码登录。命令行打开项目前，在工具的「设置 -> 安全设置」里自行开启服务端口。程序不会修改这项设置，也不会代扫登录。

当前打开逻辑只支持 macOS 上的微信开发者工具。其他系统请手动导入。

## 初始化命令

在仓库根目录执行。口令和云凭据不能放在命令行里；出现 `--password`、`--secret-id` 或 `--secret-key` 时命令拒绝执行。

```sh
node database/init.js
node database/init.js --dry-run
node database/init.js --demo
node database/init.js --apply --env <环境ID> --confirm <同一个环境ID>
```

`--demo` 和 `--apply` 不能同时使用。

| 模式 | 行为 |
| --- | --- |
| 无参数、`--dry-run` | 内存演练，退出码 0，不连接云端。管理员参数缺失时 `admin.action` 为 `missing-parameters`，`readyToApply` 为 false。口令不符合规则时 `admin.action` 为 `weak-password`，仍然不写入。 |
| `--demo` | 在内存中创建虚构师生和寝室。进程结束即丢弃。需要 `STURGEON_DEMO_PASSWORD`。 |
| `--apply` | 写入 `--env` 与 `--confirm` 相同的那个环境。 |

输出是 JSON。口令和哈希不会打印。`--demo` 或 `--apply` 在参数不足、口令不符合规则或确认不一致时以非 0 退出，`ok` 和 `applied` 都是 false。索引创建失败时退出码为 1，并且不把失败报成成功。管理机缺少下面两个包时退出码为 3，代码是 `SDK_MISSING`。

`--apply` 在确认环境之后才会加载云管理包。这两个包不要写进小程序的 `package.json`：

```sh
npm install @cloudbase/manager-node @cloudbase/node-sdk
```

上面这条安装只在单独的管理机执行。本快照没有执行过它，也没有执行过 `--apply`。

### 环境变量

首位管理员只从环境变量读取。三个变量要同时提供，命令才会在空库上创建管理员。

| 变量 | 含义 |
| --- | --- |
| `STURGEON_ADMIN_NAME` | 管理员姓名 |
| `STURGEON_ADMIN_PHONE` | 11 位手机号 |
| `STURGEON_ADMIN_PASSWORD` | 10 到 128 位，同时含字母和数字；不能等于或包含手机号、姓名，也不能使用程序拒绝的常见弱口令 |

真实写入再读：

| 变量 | 含义 |
| --- | --- |
| `TENCENTCLOUD_SECRETID` | 腾讯云 API 密钥 ID |
| `TENCENTCLOUD_SECRETKEY` | 腾讯云 API 密钥 Key |
| `TCB_ENV_ID` | 可选。若设置，必须和 `--env` 相同 |
| `CLOUDBASE_ENV_ID` | 同上，另一个可接受的环境 ID 变量 |

虚构师生只在两种情况下写入：

- `node database/init.js --demo`
- `node database/init.js --apply`，并且同时有 `STURGEON_ENABLE_DEMO_SEED=1` 和 `STURGEON_ENV_KIND=demo`

正式环境不要设置这两个演示变量。`--demo` 的登录密码用 `STURGEON_DEMO_PASSWORD`。三种身份各自保存 `server/shared/password.hashPassword` 的结果。不要把这个值写进仓库。

本地演示服务不使用这些云变量。它调用 `initLocalDemo`，口令随机生成后写入 `.local/demo-accounts.json`。

## 首位管理员

初始化程序是本机命令，不是云函数。不要把它放进 `cloudfunctions/`，也不要增加一个可由小程序调用的建管理员函数。

空库上的管理员文档使用 `passwordHash`、`authVersion: 0`、`mustChangePassword: false`、`status: 正常`、`role: admin`。不写明文字段 `password`，也不写 `temporaryPasswordExpiresAt`。

已有用户身上的旧明文 `password` 不由本脚本迁移或清除。那一步需要单独的受控重置。重置后的临时口令只在 `resetUserPassword` 的当次响应里出现一次，见 [passwords.md](passwords.md)。

## 已有数据库再次执行

再次执行只补齐还不存在的集合、索引、角色和引导标记。

- 已有 `role` 为 `admin` 或 `super_admin` 的用户时，不改姓名、手机号、哈希、`authVersion` 和旧的 `password` 字段，动作是 `skipped-existing`。
- 能登录的角色只有 `admin`、`teacher`、`student`。`super_admin` 只会阻止再创建首位管理员，当前会话不会把它当成可登录角色。
- 手机号已属于其他用户时，拒绝把该用户提升为管理员，代码是 `ADMIN_PHONE_CONFLICT`，原记录不改。
- 已有同名角色（`code`、`role` 或 `name` 任一相同）时，不覆盖 `permissions`。
- 不删除、不重写已有业务文档。
- `school_config` 只确保集合存在并设为仅管理端可读写。不写入默认校名、学院或模板，也不覆盖 `_id` 为 `school` 的已有记录。
- `init_meta` 里已有 `key` 为 `bootstrap` 的标记时跳过。
- 已存在的索引先通过 `checkIndexExists` 跳过。云开发对已有索引再次提交会先删后建，所以这里不重复提交。
- `users.phone` 的唯一索引会拒绝重复值，也会拒绝重复的空字符串。现有数据若已经如此，创建索引失败，初始化中止。

集合权限都设为 `ADMINONLY`（仅管理端可读写）。管理端指云函数和云开发控制台。

`node database/init.js` 的 `CLIENT_DB_BLOCKED` 写明：这些集合保持仅管理端可读写，小程序端不能直接读写；当前页面经云函数访问。`app.js`、`pages/` 和 `utils/` 没有 `wx.cloud.database`。检查和整改照片仍由页面调用 `wx.cloud.uploadFile`。

## 学校配置和版本冲突

学校配置不由初始化写入。管理员登录后打开 `pages/admin/settings/settings`。读写只走 `utils/school-config.js`，对应云函数 `getSchoolConfig` 和 `saveSchoolConfig`。

```mermaid
flowchart TD
  read["getSchoolConfig"]
  missing{"集合是否存在"}
  empty{"是否已有 school 文档"}
  wizard["设置向导"]
  save["saveSchoolConfig"]
  first["add，_id 固定为 school，version 变为 1"]
  update["where _id 与 version 条件更新，version 加 1"]
  conflict["VERSION_CONFLICT，不覆盖"]

  read --> missing
  missing -->|不存在| absent["COLLECTION_MISSING"]
  missing -->|存在| empty
  empty -->|没有文档| zero["configured false，version 0"]
  empty -->|已有文档| current["返回当前 version 和 config"]
  zero --> wizard
  current --> wizard
  wizard --> save
  save -->|提交的 version 是 0| first
  save -->|提交的 version 等于当前值| update
  save -->|version 不一致、重复创建或更新条数不是 1| conflict
```

向导有四步：学校和学院、校区和楼栋、查寝问题与扣分、通知模板与确认。读取成功前不能保存。校名 1 到 60 个字符。学院 1 到 100 个，名称不重复。楼栋 1 到 200 个，同一校区下名称不重复；校区可以为空字符串。问题标签 1 到 50 个，编号是小写字母开头的标识，分类是 `hygiene`、`safety`、`discipline`、`other`，等级是 `warning` 或 `danger`，扣分是 0 到 100 的整数。两个订阅模板 ID 留空，或为 10 到 128 位字母、数字、下划线或连字符。

无记录时读取结果是 `configured: false`、`version: 0`、`config: null`。首次保存必须提交 `version: 0`，成功后存储版本为 1。之后每次保存提交刚读到的版本，成功后版本加 1。版本上限是 10000000。

两条首次写入撞上同一个 `_id` 时，后一条失败。条件更新影响的条数不是 1 时也失败。两种情况都是 `VERSION_CONFLICT`，消息是「学校配置已被更新，请重新读取后再保存」。向导会停止继续保存。重新加载会用服务器上的配置替换未保存修改；下拉刷新在有未保存修改时会先询问。

集合不存在时返回 `COLLECTION_MISSING`，消息是「学校配置集合尚未初始化」。保存不会把缺集合报成成功。先完成上面的初始化，再打开向导。

请求里若带有集合名、角色、权限、操作者或口令字段，`scope.js` 直接拒绝。配置正文只保留校名、学院、楼栋、查寝项和两个模板 ID。

保存成功后，向导提供「下载模板并导入学生」，打开 `/pages/admin/users/users?openImport=1`。确认步本身不导入。导入用户保持未激活，不写口令，没有统一密码。管理员对每个人调用 `resetUserPassword` 后，当次响应里的临时口令才能登录，登录后必须改密。强制改密完成前，保护层拒绝学校配置和其他业务函数。

未配置时，部分学院下拉会回退到 `config/school.js` 的示例名称。那份列表不是某所学校的编制。保存后的学院以 `school_config` 为准。

`getSchoolConfig` 允许管理员、辅导员和学生读取。`saveSchoolConfig` 只允许管理员。

## 数据字典

可执行的集合、字段和索引在 `database/schema.js`。索引用途和与云函数字段不一致的地方在 `database/indexes-recommendation.md`。初始化行为的长说明在 `database/README.md`，权限说明与上面的 `CLIENT_DB_BLOCKED` 一致。

部署时容易混淆的字段：

| 位置 | 含义 |
| --- | --- |
| `users.passwordHash` | 唯一可用于校验的口令记录。明文 `password` 不能登录。 |
| `users.authVersion` | 改密或重置时加 1，旧会话立即失效。 |
| `users.mustChangePassword` | 临时口令登录后为 true。完成改密前业务函数拒绝。 |
| `users.teacherId` | 辅导员文档上是工号。学生文档上通常是辅导员用户的 `_id`，不能当作学工号登录。 |
| `users.dormitoryId` | 通常是寝室文档 `_id`。 |
| `dormitories.dormitoryNumber` | 寝室业务编号。演示数据里是 `DEMO-1-101`。 |
| `school_config._id` | 固定为 `school`。全环境只有这一条。 |
| `school_config.version` | 正整数。没有文档时读取结果用 0 表示未配置。 |
| `auth_sessions` | 当前 openid 的一条会话，不存口令。 |
| `init_meta` | 初始化标记。业务云函数不读，不放口令。 |

动态集合名也列在 `database/schema.js` 的 `DYNAMIC_COLLECTIONS`。`dormitory_scores` 只被统计函数读取，仓库里没有写入它的代码。

## 云存储

初始化不修改存储权限。页面仍上传到 `inspection-photos/`、`inspection_photos/`、`rectification_photos/`、`rectifications/`。云函数上传到 `exports/` 和 `templates/`。

在上传改到云函数之前，不要把存储改成仅管理端可读写，否则现有拍照和整改上传会失败。也不要改成所有用户可读写。过渡规则和最终目标见 `database/schema.js` 的 `STORAGE_GUIDANCE`，以及 [cloud-security.md](cloud-security.md)。

## 三角色在正式环境里的起点

本地虚构账号只用于本机演示，不要导入正式环境。正式环境的第一位使用者是上面创建的管理员。

1. 管理员用手机号登录，进入 `pages/admin/dashboard/dashboard`。
2. 在设置向导里写入本校的校名、学院、楼栋和查寝项，再导入人员。
3. 辅导员进入 `pages/teacher/home/home`，使用自己负责的寝室和查寝批次。
4. 学生进入 `pages/student/home/home`，查看自己的寝室、检查和整改。

对象范围由 `server/shared/scope.js` 再限制。学生不能调用管理员函数。请求里伪造的角色不会变成登录身份。

## 风险

- 开发者工具、真机和 `--apply` 都还没有验收。演练成功只说明本机命令和参数检查可用。
- 占位环境 ID 和 `touristappid` 不能当成已经绑定的正式小程序。
- 把演示种子变量设到正式环境，会尝试写入虚构师生。正式环境不要设置。
- 已有 `super_admin` 时不会创建新的 `admin`，而 `super_admin` 又不能按当前规则登录。写入前先确认库里的管理员角色。
- 唯一索引和仅管理端权限一旦写入，不符合的旧数据或旧的直接数据库调用会被拒绝。先在演练输出里看 `warnings`。
- 学校配置冲突时继续用旧版本提交会失败。先重新读取。
- 本地服务、开发者工具副本和云凭据都留在本机。不要把它们放进 Issue。报告方式见 [SECURITY.md](../SECURITY.md)。
