# 本地小程序联调

本次只在临时目录和本机回环地址上验证已有功能，使用启动时随机生成的虚构账号。没有连接正式微信云，没有改安全规则。口令、本地密钥和口令哈希不写入本文。

用例通过 `process.execPath` 启动，不写死私有 Node 路径。本机 PATH 里没有 `node` 时，用任意 Node.js 18 或更高版本的可执行文件运行下面的命令即可。

```sh
node --test --test-timeout=180000 tests/local-e2e.test.js
```

`npm test` 会带上 `tests/*.test.js`，因此下面的联调用例也在全量测试里。全量数量见 [verification.md](verification.md)。不要为了变绿而放宽鉴权。

## 本机准备

- 运行用例的 Node 版本不低于 18。`启动本地小程序.command` 可执行，`bash -n` 通过。`local/start.js --help` 仍写明客户端认识的地址是 `127.0.0.1:37891`。
- 联调服务由 `local/start.js start --port 0 --local-root <临时目录> --no-miniapp --no-open --no-prepare` 启动。端口从「本地服务已启动」这一行读出，重启同一临时库时沿用该端口。进程命令行包含这次的 `process.execPath` 和 `local/start.js`。
- 监听地址只有 `127.0.0.1` 上的那个临时端口。缺本地密钥时 `/health` 返回 401，错误 Host `api.weixin.qq.com` 返回 403。已建立连接的对端只有 `127.0.0.1`。
- 用例不读取、不删除仓库 `.local` 和 `.local-wechat`，也不断言这两个目录不存在。临时库和临时前端副本都在系统临时目录里，结束后删除。
- 默认不调用微信开发者工具。需要官方界面时才设置 `STURGEON_E2E_DEVTOOLS=1`。未设置时不会执行 `islogin` 或 `open`，也不会下载安装包、扫码或修改「设置 -> 安全设置」。

官方界面要人自己做完这些步骤后才能编译：

1. 从 https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html 下载稳定版并安装。
2. 打开后用微信扫码登录。
3. 若要用命令行打开项目，自行到「设置 -> 安全设置」开启服务端口。
4. 先确认本机服务已在 `127.0.0.1:37891`，再导入 `.local-wechat`。AppID 保持 `touristappid`，不要填真实小程序，不要上传。
5. 导入后点击编译。

这里的页面驱动是 Node 里的最小宿主加上真实本地适配器。它会发 HTTP、跑页面脚本和云函数，不能代替微信开发者工具里的界面编译。

## 已通过

独立前端副本写在临时目录。副本把 `wx.cloud` 换成 `__localCloud`，`project.config.json` 的 AppID 是 `touristappid`，没有 `cloudfunctionRoot`。仓库里的 `app.js` 仍是 `wx.cloud.init`。适配器接受 `http://127.0.0.1:37891`，也接受本次临时端口；拒绝 `https://api.weixin.qq.com` 和 `http://10.0.0.1:37891`。

以下都走登录页、`utils/session.js` 和真实云函数，没有跳过 guard：

- 管理员、教师、学生用手机号分别进入 `pages/admin/dashboard/dashboard`、`pages/teacher/home/home`、`pages/student/home/home`。演示学工号 `T-DEMO-0001` 和学号 `S-DEMO-0001` 也能进入各自首页。
- 清掉小程序内存后，登录页能从服务端会话回到学生首页。退出后再打开登录页留在登录表单，`getSession` 返回 `UNAUTHENTICATED`。
- 学生首页等到 `dormitoryInfo.number` 为 `DEMO-1-101` 且检查列表至少一条，没有被退回登录页。整改用的检查编号来自该页数据。
- 整改只由 `pages/student/inspection/inspection.js` 的表单提交一次，照片使用已有 `cloud://` 文件标识。教师审核页接着审核这次返回的整改编号。没有先直接调用 `submitRectification` 再从页面提交同一条。
- 学生伪造管理员身份后，`getSession` 仍是学生。`addUser` 和 `getAdminStats` 返回 `FORBIDDEN`。学生打开管理员首页会被送回登录页。
- `getTeacherTasks` 和 `getTeacherAssignedTasks` 在 `server/shared/roles.js` 里是停用入口，调用返回 `FORBIDDEN`。
- 教师打开任务页后，`getBatchList` 成功且批次列表非空。`local/bootstrap.js` 的虚构 `inspection_stu` 带有 `batchId`。列表为空时用例失败。
- 管理员在用户页新建虚构学生后必须先改临时密码，旧临时密码不能再登录。重置后再次强制改密。停止并重新启动同一临时库后，新密码仍可登录，数据库文件不保存明文密码，原管理员口令文件未变。

## 授权抽样

只覆盖页面在用、且调用时不传 actor 的 `getStudentInspections`。策略在 `server/shared/roles.js` 里限定学生，范围是 `server/shared/scope.js` 的 `scopeOwnStudentRead`。结果经过 HTTP 和 guard，不拿单元测试里改写后的 event 代替。拒绝时比较 `users`、`dormitories`、`inspections`、`rectifications`、`inspection_stu` 的文档顺序，顺序不变。不据此推断其他函数。

| 调用 | 结果 |
| --- | --- |
| 学生会话，空参数 `{}`（与检查页一致） | 成功。返回记录的寝室都是 `DEMO-1-101`，且包含该寝室。 |
| 学生会话，`dormitoryNumber` 为虚构的 `DEMO-9-909` | `FORBIDDEN`。种子数据只有 `DEMO-1-101`，这是不匹配的寝室范围，业务顺序不变。 |
| 学生会话，`studentId` 为 `S-NOT-SELF` 且寝室为 `DEMO-1-101` | `FORBIDDEN`。这是 `foreignIdentity` 的身份字段校验，业务顺序不变。 |
| 教师会话，空参数 `{}` | `FORBIDDEN`。角色白名单在进入 scope 之前拒绝，业务顺序不变。 |

## 限制

`本地服务日志不写出用户文档中的口令哈希` 要求本地服务标准输出和云函数响应都不含口令哈希。本轮只覆盖已测业务路径。正式开源前仍需复核其他事件、检查记录和姓名日志。调整日志时不要把用户文档抄进测试输出或说明。

这些用例使用 Node、本地服务和页面适配。它们不代替微信开发者工具里的编译，也不连接微信云。数据放在临时目录，不读取或重置仓库里的 `.local`。
