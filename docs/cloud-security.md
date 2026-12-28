# 云函数登录态与访问边界

小程序不保存密码，也不保存会话令牌。身份来自微信云函数的 `getWXContext().OPENID`，由 `auth_sessions` 里的一条当前会话关联到 `users` 文档。客户端传入的 `actor`、角色、操作者或 openid 不作为登录身份。

## 部署

1. 在项目根目录执行 `npm run prepare:cloud`。
2. 脚本把 `server/shared/*.js` 复制到每个 `cloudfunctions/<函数名>/_shared/`。这是复制，不是符号链接，微信开发者工具可以按函数目录单独上传。
3. 脚本只在每份 `index.js` 末尾追加一行保护入口。已有该行时保留原文件，包括原有的 CRLF。
4. 上传全部云函数。根目录的 `server`、`scripts`、`tests`、`database`、`docs`，以及 `local`、`.local`、`.local-wechat`、`.local-data`、`local/node_modules`，已写入 `project.config.json` 的 `packOptions.ignore`，不打进小程序客户端包。`.env`、`.db`、`.sqlite`、`.pem`、`.key` 同样排除。
5. 可用 `node scripts/prepare-cloud.js --check` 检查保护行。缺行、重复或函数名不一致时退出码为 1，并且不会改文件。
6. 共享源码缺少 `guard.js`、`session.js` 或 `roles.js` 时，打包直接失败，不给云函数接上无效入口。

`_shared` 由脚本生成，已加入 `.gitignore`。修改 `server/shared` 后要重新执行 `npm run prepare:cloud` 再上传。

本地检查使用 `npm test`。测试会先准备副本，再用 Node 自带测试运行 `tests`，不访问真实云环境。当前结果见 [verification.md](verification.md)：195 项全部通过，失败 0，跳过 0，退出码为 0。这不等于微信开发者工具或真实微信云已经验收。

`npm run dev:local` 的命令是 `node local/start.js`。`local/` 里已有启动程序、本地 SDK、模拟服务和页面适配，运行方式见 [local-development.md](local-development.md)。`.local/`、`.local-wechat/`、`.local-data/`、`local/node_modules/` 以及本地配置、口令和数据库不进入版本库。正式小程序包也不包含 `local/`。

## 会话

`server/shared/session.js` 提供 `issueSession`、`resolveActor`、`endSession`、`isActive`、`publicUser`。

- 同一个微信用户、同一个账号同时只保留一条会话。新登录会清掉该 openid 和该用户的旧会话。
- 普通会话 12 小时后失效。
- `mustChangePassword` 为真时发临时会话，最长 15 分钟，并且不会超过 `temporaryPasswordExpiresAt`。临时凭据已经过期时不发会话。
- 每次访问都回读 `users`。`authVersion` 不一致、状态不是 `active` 或 `正常`、角色不是 `admin`/`teacher`/`student`、用户已删除时，会话立即失效。
- 会话文档只存 openid、用户 id、`authVersion` 和到期时间，不存密码。
- `resolveActor` 返回去掉密码字段的用户文档。`publicUser` 只给前端最小资料，并同时提供 `_id`、`id`、`userId`。

改密或重置成功后必须把该用户的 `authVersion` 加 1，并清除明文 `password`。这样旧会话会立即失效。禁用、锁定、删除则把 `status` 改成 `active`/`正常` 以外的值。

## 入口

| 函数 | 会话 | 说明 |
| --- | --- | --- |
| `userLogin` | 不需要 | 唯一公开登录入口，参数是手机号或学工号加密码 |
| `getSession` | 需要 | 返回当前用户和 `mustChangePassword` |
| `logout` | 需要 | 注销当前 openid 的会话 |
| `changeUserPassword` | 需要 | 只改本人，成功后必须重新登录 |
| `sendSubscriptionMessage` | 不按客户端会话 | 调用来源必须包含 `scf`，客户端直接调用会被拒绝 |
| `login`、`userRegister`、`resetStudentPassword`、`generateVerificationCode`、`verifyCode` | 停用 | 一律拒绝 |

`userLogin` 和 `getSession` 成功时返回 `{ success: true, data, mustChangePassword }`。拒绝统一为 `{ success: false, code, message }`，`code` 只使用 `UNAUTHENTICATED`、`FORBIDDEN`、`PASSWORD_CHANGE_REQUIRED`。

临时密码登录后，改密完成前只能调用 `getSession`、`changeUserPassword`、`logout`，或者重新 `userLogin`。其他业务返回 `PASSWORD_CHANGE_REQUIRED`。

通过角色检查的业务函数会调用 `server/shared/scope.js` 的 `scopeEvent(name, event, actor, cloud)`。返回对象才继续，返回 `null` 或其他非对象就拒绝。`userLogin`、`getSession`、`logout`、`changeUserPassword` 和内部发信不调用它。`scope.js` 尚未提供时，受管业务全部拒绝。

保护层会递归去掉返回值里的密码和令牌字段。唯一保留的明文口令位置是 `data.temporaryPassword`，供管理员重置后当次展示。

## 角色

完整名单在 `server/shared/roles.js`，按现有页面里的云函数引用整理。未列出的函数默认拒绝，包括只存在目录、没有页面引用的维护函数。

- 管理员敏感操作只允许 `admin`，其中包括 `addUser`、`updateUser`、`resetUserPassword`、批量导入、删除用户和学期重置。
- 教师页面使用的查寝、寝室标签和学生名单只允许 `teacher`。
- 学生页面使用的寝室、整改和个人设置只允许 `student`。
- 管理端和教师端都会调用的分配、批次和导出，允许 `admin` 与 `teacher`。
- 教师端和学生端都会调用的检查详情、提交整改和保存结果，允许 `teacher` 与 `student`。
- `getUserInfo` 三个角色都可调用。
- 预留的 `getPageData` 三个角色都可进入，具体对象权限仍由函数内部和 `scopeEvent` 再校验。
- `getAllDormitories` 写在教师目录页面里，但只有管理员分支会调用，因此只允许 `admin`。

业务函数拿到的操作者只能是保护层传入的第三个参数 `actor`。微信调用的是包装后的 `exports.main(event, context)`。包装函数不使用调用方另外传入的第三个参数，也不读取 `event.actor`。`protect(name, cloud, handler)` 只有这三个参数，不提供可由生产调用的依赖注入。

## 账号初始化

首位管理员由可信的离线过程写入 `users`：自行选择至少 10 位的专属密码，用 `server/shared/password.js` 的 `hashPassword` 生成 `passwordHash`，`authVersion` 为 0，`mustChangePassword` 为 `false`，`status` 为 `正常`，`role` 为 `admin`。会话把 `正常` 和 `active` 都视为可用状态。不要写入明文 `password`。

批量导入的用户保持未激活，不设置通用密码。管理员对每个人调用 `resetUserPassword`（只接受 `{ userId }`）后，当次响应里的 `data.temporaryPassword` 才能用于登录，登录后必须改密。

建议为 `auth_sessions` 的 `openid` 和 `userId` 建索引。
