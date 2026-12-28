# 云数据库索引优化建议

可执行清单以 `database/schema.js` 为准，由 `node database/init.js` 创建。下面保留原先的控制台步骤，以及和当前查询仍然对应的索引用途。和云函数真实字段不一致的地方见文末。

为了提高查询性能，建议在微信开发者工具的云数据库控制台中创建以下索引：

## 1. users 集合

### 索引1：教师ID和角色组合索引
```json
{
  "teacherId": 1,
  "role": 1
}
```
**用途**：快速查询某个教师负责的所有学生
**影响的查询**：
- `getTeacherStatistics` 云函数
- 学生列表查询

### 索引2：角色和ID组合索引
```json
{
  "role": 1,
  "_id": 1
}
```
**用途**：优化按角色筛选的查询

### 索引3：手机号索引（唯一）
```json
{
  "phone": 1
}
```
**用途**：登录验证、用户查询
**设置为唯一索引**

---

## 2. dormitories 集合

### 索引1：教师ID索引（重要！）
```json
{
  "teachers.teacherId": 1
}
```
**用途**：快速查询某个教师负责的所有寝室
**影响的查询**：
- `getDormitoryList` 云函数
- `getTeacherStatistics` 云函数
- 寝室列表页面

### 索引2：寝室号索引（唯一）
```json
{
  "dormitoryNumber": 1
}
```
**用途**：通过寝室号快速查询寝室信息
**设置为唯一索引**

### 索引3：楼栋和楼层组合索引
```json
{
  "building": 1,
  "floor": 1
}
```
**用途**：优化按楼栋和楼层筛选的查询

---

## 3. inspections 集合

### 索引1：寝室号和检查时间组合索引（重要！）
```json
{
  "dormitoryNumber": 1,
  "inspectionTime": -1
}
```
**用途**：快速查询某个寝室的检查记录，按时间倒序排列
**影响的查询**：
- `getTeacherStatistics` 云函数
- 寝室详情页面
- 检查记录查询

### 索引2：检查时间索引
```json
{
  "inspectionTime": -1
}
```
**用途**：按时间范围查询检查记录

### 索引3：检查人ID和时间组合索引
```json
{
  "inspectorId": 1,
  "inspectionTime": -1
}
```
**用途**：查询某个检查人的所有检查记录

---

## 4. rectifications 集合

### 索引1：检查记录ID索引
```json
{
  "inspectionId": 1
}
```
**用途**：通过检查记录ID快速查询整改记录
**影响的查询**：
- `getTeacherStatistics` 云函数
- 整改状态查询

### 索引2：状态和提交时间组合索引
```json
{
  "status": 1,
  "submitTime": -1
}
```
**用途**：查询待审核的整改记录

---

## 5. inspection_stu 集合（学生查寝任务）

### 索引1：学生ID和状态组合索引
```json
{
  "studentId": 1,
  "status": 1
}
```
**用途**：查询某个学生的查寝任务

### 索引2：分配者和创建时间组合索引
```json
{
  "assignedBy": 1,
  "createTime": -1
}
```
**用途**：查询某个教师分配的所有任务

---

## 6. dormitory_tag_records 集合

### 索引1：寝室号索引
```json
{
  "dormitoryNumber": 1
}
```
**用途**：快速查询某个寝室的标签

### 索引2：教师ID索引
```json
{
  "teacherId": 1
}
```
**用途**：查询某个教师管理的所有标签记录

---

## 如何创建索引

### 方法1：在微信开发者工具中创建

1. 打开微信开发者工具
2. 点击左侧"云开发"图标
3. 进入"数据库"标签
4. 选择对应的集合（如 `dormitories`）
5. 点击"索引管理"标签
6. 点击"添加索引"
7. 输入索引字段和排序方式
8. 根据需要勾选"唯一索引"
9. 点击"确定"创建

### 方法2：使用云开发控制台创建

1. 登录微信云开发控制台
2. 选择对应的环境
3. 进入"数据库" → "集合管理"
4. 选择集合后点击"索引管理"
5. 添加索引配置

---

## 注意事项

1. **创建索引需要时间**：对于数据量大的集合，创建索引可能需要几分钟到几十分钟
2. **索引会占用存储空间**：每个索引都会增加一定的存储开销
3. **建议优先创建**：
   - `dormitories.teachers.teacherId`（最重要）
   - `inspections.dormitoryNumber` 和 `inspections.inspectionTime`
   - `users.teacherId` 和 `users.role`
4. **验证索引效果**：创建索引后，可以在云函数日志中查看查询时间是否明显缩短

---

## 索引创建优先级

### 🔴 高优先级（必须创建）
1. `dormitories` 集合：`teachers.teacherId` 索引
2. `inspections` 集合：`dormitoryNumber` 和 `inspectionTime` 组合索引
3. `rectifications` 集合：`inspectionId` 索引

### 🟡 中优先级（建议创建）
4. `users` 集合：`teacherId` 和 `role` 组合索引
5. `dormitories` 集合：`dormitoryNumber` 唯一索引
6. `users` 集合：`phone` 唯一索引

### 🟢 低优先级（可选）
7. 其他组合索引，根据实际查询需求创建

---

## 性能提升预期

创建索引后，预期性能提升：

- **查询时间**：从几秒缩短到几十毫秒
- **首页加载**：从 3-5 秒缩短到 0.5-1 秒
- **寝室列表**：从 2-3 秒缩短到 0.3-0.5 秒
- **统计数据**：从 5-10 秒缩短到 1-2 秒

---

## 与实际字段的差异

旧建议里这些用途仍然成立，初始化会继续创建：

- `users.teacherId + role`：查询某教师名下学生。
- `users.phone` 唯一：登录和查重。
- `dormitories.teachers.teacherId`：寝室列表按辅导员过滤。值是教师用户 `_id`。
- `dormitories.dormitoryNumber` 唯一、`building + floor`。
- `inspections.dormitoryNumber + inspectionTime`、单独的 `inspectionTime`、`inspectorId + inspectionTime`。
- `rectifications.inspectionId`、`status + submitTime`。
- `inspection_stu.studentId + status`、`assignedBy + createTime`。
- `dormitory_tag_records.dormitoryNumber`、`teacherId`。

需要另建或改理解的地方：

1. `users.role + _id` 不再单独创建。`_id` 已是主键，按角色筛选使用 `role` 即可。
2. 学工号登录查询的是 `studentId` 和 `teacherId`。旧文档没有 `studentId` 索引。`studentId` 不设唯一，避免空学号冲突。
3. 微信身份在代码里有 `openid`、`_openid`、`openId` 三种拼写，索引互不覆盖。
4. `addDormitory` 用 `dormitoryId` 做业务编号查重，不是 `dormitoryNumber`。两个字段都要索引。唯一约束只放在 `dormitoryNumber`；已有重复值时创建失败，命令不会报成功。
5. 检查记录同时使用 `inspectionTime`、`inspectionDate` 和 `createdAt`。整改除了 `submitTime` 还有 `createdAt`。
6. 寝室上除了 `teachers.teacherId`，还有根字段 `teacherId`。学生文档的 `teacherId` 多是辅导员 `_id`，教师文档的 `teacherId` 多是工号。
7. `inspection_stu` 的批次查询使用 `batchId`，旧文档没有这条。
8. `users.phone` 唯一索引会把重复的空字符串当成冲突。没有该字段的文档可以有多条。
9. 新增集合 `auth_sessions`（按 `openid`）、`auth_attempts`（按 `keyHash`，与 userLogin 一致，不存明文账号）、`roles`（按 `code`，不设唯一，兼容没有 `code` 的旧角色）。
10. `getAnalyticsData` 和 `semesterDataReset` 使用变量作集合名。涉及 `inspections`、`problems`、`dormitory_scores`、`user_activities`、`rectifications`、`inspection_stu`。`dormitory_scores` 目前只有读取。

