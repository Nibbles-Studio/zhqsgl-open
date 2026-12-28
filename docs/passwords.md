# 账号口令

云函数只保存口令哈希。小程序不保存密码，也不保存会话令牌；身份由微信 `OPENID` 上的有期限会话关联。基础组把 `server/shared/password.js` 复制到各云函数的 `_shared/password.js`。首位管理员的离线初始化必须 `require` 同一份文件。

## 哈希

`hashPassword(plain)` 使用 Node 内置 `crypto.scrypt`，参数固定为 `N=32768`、`r=8`、`p=3`、输出 32 字节、独立 16 字节随机盐。存储格式：

```text
scrypt$32768$8$3$32$<salt_base64url>$<key_base64url>
```

`verifyPassword` 只接受这一组参数，并用 `timingSafeEqual` 比较结果。参数被改过、明文口令或空值都视为不匹配。新口令长度是 10 到 128 个字符。系统不设置统一密码。

## users 字段

可登录账号只使用这些口令字段：

- `passwordHash`：上面的自描述哈希。
- `authVersion`：数字，新建为 `0`。改密或管理员重置时加 1，用来让旧会话失效。
- `mustChangePassword`：临时口令登录后为 `true`。改密成功后为 `false`。
- `temporaryPasswordExpiresAt`：临时口令到期的毫秒时间戳，有效期 24 小时。正式口令不写这个字段。

旧的 `password` 明文不能登录。管理员重置或用户改密成功时删除该字段。

可用状态是 `active` 和 `正常`。角色只保留 `admin`、`teacher`、`student`。

## 登录

唯一登录入口是 `userLogin`，不需要会话。入参是标量 `phone` 或标量 `studentId`，再加 `password`。二者只能填一个。对象、数组不能当作查询条件。

学工号按角色精确匹配：学生只匹配自己的 `studentId`；辅导员和管理员匹配自己的 `teacherId` 或 `studentId`。学生文档上的 `teacherId` 是辅导员引用，不会用来登录，因此辅导员工号不会登进其学生账号。命中不止一个账号时拒绝。

成功时调用 `issueSession(cloud, user)`，在当前 `cloud.getWXContext().OPENID` 下建立会话，并返回：

```json
{ "success": true, "data": "<publicUser>", "mustChangePassword": false }
```

`data` 由 `session.publicUser` 生成，不包含 `password` 或 `passwordHash`。

账号不存在、口令错误、没有哈希、以及旧明文口令，都返回同一句「账号或密码错误」。连续 5 次失败后锁定 15 分钟，计数窗口也是 15 分钟，到期自动恢复，不会永久锁死。失败记录写在 `auth_attempts`，只含 `keyHash`、`failCount`、`windowStart`、`lockedUntil`、`updatedAt`，不保留手机号、学工号或口令。`keyHash` 建议建索引。

临时口令过期返回 `TEMPORARY_PASSWORD_EXPIRED`。状态不是 `active` 或 `正常` 时，在口令正确之后返回 `FORBIDDEN`。

## 改密、发放和导入

`changeUserPassword` 只修改当前会话用户，入参 `{ currentPassword, newPassword }`。不读取 `event.userId` 或 `event.actor`。新口令不能与当前口令相同。成功后删除明文和临时到期时间，`mustChangePassword` 变为 `false`，`authVersion` 加 1，并 `endSession`。用户必须重新 `userLogin`。

`addUser` 和 `resetUserPassword` 仅管理员可用。成功时只在 `data.temporaryPassword` 返回一次临时口令，调用方单独告知用户。重置入参是 `{ userId }`。`resetType`、`customPassword` 和默认口令会被忽略。只有明确待激活的 `未激活` 和 `pending` 会在重置后变为 `active`。`inactive`、空状态、`禁用` 和 `锁定` 都保持原状，重置不能解禁。重置使目标用户的 `authVersion` 加 1，从而让该用户的旧会话失效，不会注销管理员自己的会话。

`batchImportUsers` 不写口令，状态固定为 `未激活`，`authVersion` 为 `0`，`mustChangePassword` 为 `true`。表格里的密码列和「正常」状态都不会让用户直接登录。管理员对每人调用 `resetUserPassword` 后才能登录。学院留空，不写入学校默认名称。`dryRun` 和 `parseOnly` 同样要求管理员。

强制改密完成前，业务函数应拒绝并返回：

```json
{ "success": false, "code": "PASSWORD_CHANGE_REQUIRED", "message": "请先修改密码后再继续" }
```

未登录使用 `UNAUTHENTICATED`，权限不足使用 `FORBIDDEN`。改密前仍允许 `getSession`、`changeUserPassword`、`logout` 和再次 `userLogin`，这由保护层按函数名放行。

## 已关闭的入口

以下函数保留明确失败，不再建号、不再改密、不再发验证码：

- `userRegister`：自助注册和自选角色。
- `login`：按微信身份建号或改角色。
- `resetStudentPassword`：旧的学生重置入口。
- `generateVerificationCode` 和 `verifyCode`：无会话的共享核验码。

## 首位管理员

由可信的离线过程自行选择口令并写入，不要把口令提交进仓库：

```javascript
const { hashPassword } = require('./server/shared/password');

async function initialAdmin(chosenPassword) {
  return {
    role: 'admin',
    status: 'active',
    name: '管理员',
    phone: '管理员手机号',
    passwordHash: await hashPassword(chosenPassword),
    authVersion: 0,
    mustChangePassword: false
  };
}
```

不要写 `password`，也不要写 `temporaryPasswordExpiresAt`。

## 保护层

函数形态保持为 `exports.main = async (event, context, actor) => ...`。`actor` 只能使用保护层传入的第三参，不能改读 `event.actor`。这些云函数末尾保留基础组追加的保护行：

```javascript
exports.main = require('./_shared/guard').protect('实际函数名', cloud, exports.main);
```

`userLogin` 是公开入口。`changeUserPassword` 属于会话入口，强制改密期间仍可调用。`addUser`、`resetUserPassword` 和 `batchImportUsers` 由保护层限定管理员，并要等 `scope.scopeEvent` 返回事件对象后才进入函数；函数内部会再次拒绝非管理员。已关闭入口在保护层会直接返回「该入口已停用」。没有 `actor` 时，改密、添加、重置和导入返回「请先登录」。
