# getPageData

七个原先直接调用 `wx.cloud.database` 的页面，改为调用这个云函数。函数只接受固定业务动作，不接受集合名、条件对象或文档 ID 之外的通用查询。

身份只用保护层传入的第三个参数 `actor`。请求里的 `actor`、`teacherId`、`role`、`openid` 不会被当作登录身份。保护层还会去掉这些字段。`mustChangePassword` 为真时直接拒绝。

`server/shared/roles.js` 已允许三个角色进入 `getPageData`。对象范围在本函数内再次判断。这里没有新增放行规则，也没有通用数据库代理。

保护层在业务函数之前还会调用 `scopeEvent`。`scope.js` 未提供时，保护层会拒绝调用。本函数自己的单测直接调用 `logic.js`，用内存数据库验证动作权限。

## 动作

| 动作 | 角色 | 范围 | 单次上限 |
| --- | --- | --- | --- |
| `studentTaskStatus` | 学生 | 只返回本人 `inspection_stu` 的寝室号和状态 | 50 个寝室号 |
| `studentInspectionRectification` | 学生 | 检查记录的寝室号必须等于本人寝室 | 1 条整改 |
| `teacherDormitoryTags` | 教师 | 只返回本人写入、且属于本次寝室号的标签 | 50 个寝室号 |
| `teacherInspectionRectifications` | 教师 | 检查记录必须由本人执行、本人负责，或属于所管寝室 | 20 个检查 ID |
| `teacherTagCheck` | 教师 | 只扫描所管寝室，每页最多 20 条待补标签 | 单次最多读 100 条寝室 |
| `teacherDormitoryMembers` | 教师 | 只能查看所管寝室的成员摘要 | 20 人 |
| `teacherDormitoryInspections` | 教师 | 只能查看所管寝室，并只保留现住学生姓名有交集的记录 | 50 条 |
| `adminResolveStudents` | 管理员 | 按学号解析学生 `_id` 和姓名 | 50 个学号 |

超出上限返回 `{ success: false, code: 'FORBIDDEN', message: '查询范围不正确' }`。角色不符或对象不在范围内返回 `没有权限执行此操作`。未登录返回 `UNAUTHENTICATED`。需要改密返回 `PASSWORD_CHANGE_REQUIRED`。

返回资料只保留页面现有展示需要的字段。不返回密码、密码哈希、会话、openid，也不返回无关手机号。标签自检不返回学生名单，只返回寝室号和是否仍需“党员寝室”“学生干部寝室”标签。

`teacherTagCheck` 用 `skip` 或 `page` 续页，响应里的 `nextSkip` 和 `hasMore` 给页面的“加载更多”。一次调用不会把整个寝室集合读完。

## 页面

- `pages/teacher/inspection-execute`：`studentTaskStatus`
- `pages/teacher/inspection-batch-select`：`teacherDormitoryTags`
- `pages/teacher/inspection`：`teacherInspectionRectifications`
- `pages/teacher/dormitory-tags`：`teacherTagCheck`、`teacherDormitoryMembers`
- `pages/teacher/dormitory-detail`：`teacherDormitoryInspections`
- `pages/student/inspection-detail`：`studentInspectionRectification`
- `pages/admin/assign-inspection`：`adminResolveStudents`

客户端封装在 `utils/page-data.js`。调用失败时沿用各页面原来的错误提示。

## 验证

`tests/page-data.test.js` 使用 Node 自带测试和内存数据库，不连接微信云。测试覆盖角色隔离、范围限制、字段裁剪，以及客户端 JavaScript 不再出现 `wx.cloud.database`。另有一项在临时目录运行 `prepare-cloud`：脚本补上保护行后，包装入口只把会话里的第三个参数 `actor` 传给函数，请求里的身份字段无效。

未在微信开发者工具或真实云环境执行这些页面。上传前仍需在项目根目录运行 `npm run prepare:cloud`，由基础组脚本把 `server/shared` 复制到本函数的 `_shared/`。生产调用还要等 `scope.js` 的 `scopeEvent` 返回对象，否则保护层会拒绝进入函数。
