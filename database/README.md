# 数据库初始化

这个目录给寝室小程序准备可重复执行的云数据库结构、索引和权限。演练和内存演示不需要云账号，也不安装依赖。真实写入使用腾讯云官方管理端 SDK，只在明确指定环境并再次确认后执行。

初始化程序是本机命令，不是云函数。不要把它部署到 `cloudfunctions/`，也不要在小程序里增加可创建管理员的函数。小程序不保存密码或会话令牌。

## 环境变量

首位管理员只从下面三个变量读取。命令行不能传密码。

| 变量 | 含义 |
| --- | --- |
| `STURGEON_ADMIN_NAME` | 管理员姓名 |
| `STURGEON_ADMIN_PHONE` | 11 位手机号 |
| `STURGEON_ADMIN_PASSWORD` | 10 到 128 位，必须同时有字母和数字，不能是手机号、姓名或常见弱口令 |

真实写入再读：

| 变量 | 含义 |
| --- | --- |
| `TENCENTCLOUD_SECRETID` | 腾讯云 API 密钥 ID |
| `TENCENTCLOUD_SECRETKEY` | 腾讯云 API 密钥 Key |
| `TCB_ENV_ID` | 可选。若设置，必须和 `--env` 相同 |
| `CLOUDBASE_ENV_ID` | 同上，另一个可接受的环境 ID 变量 |

虚构师生、寝室只在下面两种情况写入：

- `node database/init.js --demo`
- `node database/init.js --apply`，并且同时有 `STURGEON_ENABLE_DEMO_SEED=1` 和 `STURGEON_ENV_KIND=demo`

生产环境不要设置这两个演示变量。本地演示库的登录密码用 `STURGEON_DEMO_PASSWORD`，或由可编程接口传入。三种身份只保存 `server/shared/password.hashPassword` 的结果，仓库和输出里都没有可用密码。

## 命令

在仓库根目录执行。

```sh
node database/init.js
node database/init.js --dry-run
node database/init.js --demo
node database/init.js --apply --env <环境ID> --confirm <同一个环境ID>
```

演练退出码为 0，输出 `applied: false`，不连接云端。是否具备写入条件看 `readyToApply`。`--demo` 和 `--apply` 在参数不足、口令太弱或确认不一致时以非 0 退出，输出 `ok: false` 和 `applied: false`。

输出是 JSON。密码和哈希不会打印。失败不会被报成成功。

## 重复执行

第二次运行只补齐还不存在的集合、索引、角色和引导标记。

- 已有 `role` 为 `admin` 或 `super_admin` 的用户时，不改姓名、手机号、哈希、`authVersion` 和旧的 `password` 字段。
- 手机号已属于其他用户时，拒绝把该用户提升为管理员。
- 已有同名角色（`code`、`role` 或 `name` 任一相同）时，不覆盖 `permissions`。
- 不删除、不重写已有业务文档。
- `school_config` 只建空集合并设为仅管理端可读写。不写入默认校名、学院或模板，再次执行也不覆盖已有的那条固定主键记录。
- 索引若已存在则跳过。云开发的 `updateCollection` 对已存在索引会先删后建，所以这里先调用 `checkIndexExists`。

首位管理员文档使用 `passwordHash`、`authVersion: 0`、`mustChangePassword: false`，状态为 `正常`。不写明文字段 `password`，也不写 `temporaryPasswordExpiresAt`。哈希来自：

```js
require('../server/shared/password').hashPassword
```

若 `server/shared/password.js` 还没有导出 `hashPassword`，命令失败并返回 `PASSWORD_HASHER_UNAVAILABLE`。测试可以给 `initialize({ hashPassword })` 注入替身。共享模块就绪后去掉注入再做一次联调。本脚本不把明文留在库里，也不在日志里打印口令。

已有用户身上的旧 `password` 明文不由本脚本迁移或清除。那一步属于受控迁移或重置。

## 本地模拟库

本地启动组调用 `database/init-lib.js` 的 `initLocalDemo`。不连接云端。第一次调用会写入管理员、辅导员、两名学生和一间关联寝室。再次调用发现已有用户后跳过，不改已有哈希。

```js
const { initLocalDemo, createMemoryStore, demoDirectory } = require('./database/init-lib')

const store = createMemoryStore()
const result = await initLocalDemo({
  store,
  password: process.env.STURGEON_DEMO_PASSWORD
})
```

`password` 是字符串，10 到 128 位，同时包含字母和数字。管理员、辅导员和学生都用这一个调用方密码，各自独立哈希，校验走同一个 `hashPassword` / `verifyPassword`。不要把这个值写进仓库。

可选 `passwords` 覆盖单人：

```js
{
  admin: '<只覆盖管理员>',
  teacher: '<只覆盖辅导员>',
  students: { 'S-DEMO-0001': '<只覆盖该学生>' }
}
```

可选 `admin: { name, phone, password }` 覆盖虚构管理员。不传时使用 `demoDirectory()` 里的姓名和手机号。

登录目录（没有密码）：

| 身份 | 姓名 | 手机号 | 学工号 |
| --- | --- | --- | --- |
| admin | 沈示范 | 19900000001 | 无，用手机号登录 |
| teacher | 林示范 | 19900001001 | T-DEMO-0001 |
| student | 陈示例 | 19900002001 | S-DEMO-0001 |
| student | 周示例 | 19900002002 | S-DEMO-0002 |

登录请求是 `{ phone, password }` 或 `{ studentId, password }` 里的一种。学生文档上的 `teacherId` 是辅导员用户 `_id`，不能当作学工号。寝室 `DEMO-1-101` 的 `teachers.teacherId` 也是该辅导员 `_id`。学生的 `dormitoryId` 是寝室文档 `_id`，`dormitoryNumber` 与寝室业务编号相同。账号状态是 `正常`，`mustChangePassword` 为 false，`authVersion` 为 0。

命令行等价形式是只在环境里提供 `STURGEON_DEMO_PASSWORD` 后执行 `node database/init.js --demo`。进程结束时内存库消失。模拟服务要把自己的存储对象传给 `initLocalDemo({ store, password })`。存储需实现 `ensureCollection`、`findUsersByRole`、`findUserByPhone`、`findRoles`、`findByField`、`insert`、`ensureIndex`、`setAdminOnly`。

## 可注入存储

`database/init-lib.js` 的 `initialize` 接受存储对象。测试使用 `createMemoryStore()`。真实环境由 `database/cloudbase-store.js` 实现同一组方法：`ensureCollection`、`findUsersByRole`、`findUserByPhone`、`findRoles`、`findByField`、`insert`、`ensureIndex`、`setAdminOnly`。

## 权限

每个集合都设为 `ADMINONLY`（仅管理端可读写）。管理端指云函数和云开发控制台，小程序端 `wx.cloud.database()` 不能再直接读写。

`users`、`dormitories`、`inspections`、`rectifications`、`inspection_stu`、`dormitory_tag_records` 这些集合保持仅管理端可读写，小程序端不能直接读写；当前页面经云函数访问。本目录不修改页面。照片仍可由页面调用 `wx.cloud.uploadFile`。

控制台手工设置：

1. 打开腾讯云开发控制台，选中目标环境。
2. 进入文档型数据库，打开集合的权限管理。
3. 选择「仅管理端可读写」。自定义规则等价于 `{ "read": false, "write": false }`。
4. 保存后等待规则生效，再用小程序端读一次，确认被拒绝；用云函数读一次，确认仍然成功。

程序使用的接口是 `@cloudbase/manager-node`：

```js
manager.commonService().call({
  Action: 'ModifySafeRule',
  Param: { CollectionName, EnvId, AclTag: 'ADMINONLY' }
})
```

云函数安全规则不要放行任何创建管理员的函数。本仓库没有这种函数；若以后增加只供内部调用的函数，把该函数的 `invoke` 设为 `false`。不要用一次 `ModifySecurityRule` 覆盖整个环境里已经可用的函数规则，除非先读出 `DescribeSecurityRule` 再合并。

## 云存储

初始化不修改存储权限。页面仍用 `wx.cloud.uploadFile` 上传到：

- `inspection-photos/`
- `inspection_photos/`
- `rectification_photos/`
- `rectifications/`

云函数上传到 `exports/` 和 `templates/`。若现在把存储改成仅管理端可读写，现有拍照和整改上传会失败。

目标是把上传收进云函数，再把存储改为 `ADMINONLY`。在那之前，控制台不要使用「所有用户可读写」。过渡规则只允许登录用户写自己的文件：

```json
{
  "read": "auth.openid != null",
  "write": "auth.openid != null && resource.openid == auth.openid"
}
```

这条过渡规则仍然允许任何登录用户读取已知文件 ID，不能当成最终方案。

控制台步骤：

1. 云开发控制台打开目标环境的云存储权限。
2. 确认当前不是「所有用户可读写」。
3. 上传仍在小程序里时，只用上面的过渡规则，或保持现有可用规则并单独复查导出目录。
4. 上传改到云函数之后，再改为仅管理端可读写。
5. 用一次检查照片上传和一次导出下载确认。

管理端接口（先取桶名，再改规则；变更是异步的）：

```js
const { EnvInfo: { Storages } } = await manager.env.getEnvInfo()
const { Bucket } = Storages[0]
await manager.commonService().call({
  Action: 'ModifyStorageSafeRule',
  Param: { Bucket, AclTag: 'CUSTOM', EnvId, Rule: JSON.stringify(rule) }
})
await manager.commonService().call({
  Action: 'DescribeCDNChainTask',
  Param: { Bucket, EnvId }
})
```

查询现有规则用 `DescribeStorageSafeRule`。

## 真实环境依赖

演练和 `--demo` 不加载这些包。在单独的管理机安装，不要写进小程序的依赖：

```sh
npm install @cloudbase/manager-node @cloudbase/node-sdk
```

本工具核对并调用的接口：

- `CloudBase.init({ secretId, secretKey, envId })`
- `database.createCollectionIfNotExists(name)`，没有该方法时改用 `checkCollectionExists` 加 `createCollection`
- `database.checkIndexExists(collection, indexName)`
- `database.updateCollection(collection, { CreateIndexes })`，不传 `DropIndexes`
- `commonService().call({ Action: 'ModifySafeRule', ... })`
- `@cloudbase/node-sdk` 的 `init({ env, secretId, secretKey })`
- `db.collection(name).add(文档)`，文档直接传入，不使用小程序 SDK 的 `{ data }` 包裹
- `where().limit().get()`

密钥只放在环境变量里。`--env` 与 `--confirm` 必须是同一个环境 ID。

## 集合和索引

可执行清单在 `database/schema.js`。旧索引说明里仍然有效的用途保留在 `database/indexes-recommendation.md`，文末写了和云函数真实字段的差异。

动态集合名：

- `getAnalyticsData` 的 `collection`：`inspections`、`problems`、`dormitory_scores`、`user_activities`
- `semesterDataReset` 的 `name`：`inspections`、`rectifications`、`problems`、`inspection_stu`

`dormitory_scores` 在仓库里只有读取、没有写入，初始化仍会创建空集合。`auth_sessions` 和 `auth_attempts` 供会话和登录失败计数使用，初始化只建结构，不写入会话。

字段容易混用的地方：

- `users.teacherId` 在教师文档上是工号，在学生文档上经常是辅导员的 `_id`。
- `users.dormitoryId` 常被当作寝室文档 `_id`；`dormitories.dormitoryId` 却是业务编号。演示数据两个编号字段都写 `DEMO-1-101`，学生的 `dormitoryId` 写寝室文档 `_id`。
- 微信身份有 `openid`、`_openid`、`openId` 三种拼写，索引不能互相代替。
- 检查时间有 `inspectionTime`、`inspectionDate`、`createdAt`。
- 可用状态是 `正常` 或 `active`。本地演示账号使用 `正常`。
