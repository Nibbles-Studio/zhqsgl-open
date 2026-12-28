'use strict';

// 集合、字段和索引的单一事实来源。索引用途沿用 database/indexes-recommendation.md
// 里仍然成立的说明；与云函数真实查询不一致的地方写在 note / difference。

const ENV_VARS = {
  adminName: 'STURGEON_ADMIN_NAME',
  adminPhone: 'STURGEON_ADMIN_PHONE',
  adminPassword: 'STURGEON_ADMIN_PASSWORD',
  secretId: 'TENCENTCLOUD_SECRETID',
  secretKey: 'TENCENTCLOUD_SECRETKEY',
  envId: 'TCB_ENV_ID',
  envIdAlias: 'CLOUDBASE_ENV_ID',
  demoSeed: 'STURGEON_ENABLE_DEMO_SEED',
  envKind: 'STURGEON_ENV_KIND',
  demoPassword: 'STURGEON_DEMO_PASSWORD',
};

const ADMIN_ACL = 'ADMINONLY';

const DYNAMIC_COLLECTIONS = [
  {
    source: 'cloudfunctions/getAnalyticsData/index.js',
    variable: 'collection',
    values: ['inspections', 'problems', 'dormitory_scores', 'user_activities'],
    note: '按统计类型切换集合名。dormitory_scores 只在这里被读，仓库里没有写入。',
  },
  {
    source: 'cloudfunctions/semesterDataReset/index.js',
    variable: 'name',
    values: ['inspections', 'rectifications', 'problems', 'inspection_stu'],
    note: '清理学期数据时按名单取集合，集合不存在时该函数自己忽略。',
  },
];

const COLLECTIONS = [
  {
    name: 'users',
    purpose: '师生和管理员账号。登录、权限、寝室归属都读这张表。',
    fields: [
      ['_id', '文档 ID。部分云函数另查 id、userId，初始化不复制这两个别名。'],
      ['name', '姓名。userRegister 同时写 realName。'],
      ['realName', '与 name 同义，旧注册接口会写。'],
      ['phone', '手机号。userLogin 与 addUser 用它查重。'],
      ['studentId', '学号。学工号登录会查 studentId 或 teacherId。'],
      ['teacherId', '教师文档上是工号；学生文档上多是辅导员的用户 _id。两种用法并存。'],
      ['role', 'admin、teacher、student。导入逻辑还出现过 super_admin。'],
      ['roleId', 'roles 集合文档 _id。getUserPermissions、batchOperateUsers 用它取权限。'],
      ['status', '可用值是 正常 或 active。禁用见 inactive。本地演示账号在调用方传入密码后写 正常。'],
      ['gender', '男 / 女。'],
      ['department', '学院或部门。batchImportUsers 把学院写入此字段。'],
      ['class', '学生班级。另有查询使用 students.class（在寝室文档上）。'],
      ['dormitoryNumber', '寝室业务编号。'],
      ['dormitoryId', '在 users 上常被当作寝室文档 _id（getDormitoryInfo 用 doc()）；在 dormitories 上却是业务编号。'],
      ['openid', '微信 openid。bindWechatAccount、userRegister 使用。'],
      ['_openid', '云数据库自动开放者字段。getTeacherStats 单独查询。'],
      ['openId', 'getTeacherStats 的第三种拼写，与 openid 不是同一字段。'],
      ['passwordHash', '新口令只存哈希。由 server/shared/password.hashPassword 生成。'],
      ['authVersion', '数字，初始 0。改密或重置后递增，会话回读时核对。'],
      ['mustChangePassword', '布尔。首位管理员初始为 false。临时口令登录后为 true。'],
      ['temporaryPasswordExpiresAt', '毫秒时间戳。只有临时口令才写，初始化管理员不写。'],
      ['password', '旧明文。初始化禁止写入。只允许受控迁移或重置删除。'],
      ['createTime', '创建时间。旧数据有 Date 和 serverDate 两种。'],
      ['updateTime', '更新时间。'],
      ['lastLoginTime', 'userLogin 写入。另有 lastLogin。'],
    ],
  },
  {
    name: 'roles',
    purpose: '角色权限。按用户上的 roleId 取文档，不是按角色名。',
    fields: [
      ['_id', '用户文档 roleId 指向这里。'],
      ['code', 'admin / teacher / student。给初始化做幂等查找，旧数据可能没有。'],
      ['name', '管理员、辅导员、学生。'],
      ['role', '与 code 相同，方便和 users.role 对照。'],
      ['permissions', '字符串数组。batchOperateUsers 检查 user:update、user:delete。'],
    ],
  },
  {
    name: 'auth_sessions',
    purpose: '服务端会话。按云函数 getWXContext().OPENID 查找，客户端不保存令牌。',
    fields: [
      ['openid', '微信 OPENID。'],
      ['userId', 'users._id。'],
      ['expiresAt', '过期时间，毫秒时间戳。'],
      ['createdAt', '签发时间，毫秒时间戳。'],
      ['revokedAt', '注销时间。未注销为空。'],
      ['authVersion', '签发时的用户 authVersion。解析会话时仍回读 users。'],
    ],
  },
  {
    name: 'auth_attempts',
    purpose: '登录失败计数。由账号云函数写入，初始化只建空集合。',
    fields: [
      ['keyHash', 'userLogin 写入的尝试键哈希，不是明文手机号或学工号。'],
      ['failCount', '当前窗口内失败次数。'],
      ['windowStart', '窗口起点，毫秒时间戳。'],
      ['updatedAt', '最近一次失败，毫秒时间戳。'],
      ['lockedUntil', '锁定截止，毫秒时间戳。未锁定为 0。'],
    ],
  },
  {
    name: 'dormitories',
    purpose: '寝室。列表按 teachers.teacherId 过滤，teacherId 的值是教师用户 _id。',
    fields: [
      ['dormitoryNumber', '多数查询使用的寝室号。'],
      ['dormitoryId', 'addDormitory 把业务编号写在这个字段，不是文档 _id。'],
      ['roomNumber', '部分统计查询使用，与寝室号重复。'],
      ['building', '楼栋。'],
      ['floor', '楼层。写入有数字也有字符串。'],
      ['capacity', '床位数，addDormitory 限制 4 到 6。'],
      ['teachers', '数组。元素 teacherId 是教师 users._id。'],
      ['teacherId', '部分函数直接写在寝室根上，与 teachers.teacherId 并存。'],
      ['students', '嵌套学生摘要。getDormitoryList 会查 students.class。'],
      ['status', 'addDormitory 写 active。'],
      ['occupiedCount', '已住人数。'],
    ],
  },
  {
    name: 'inspections',
    purpose: '检查记录。时间字段同时存在 inspectionTime、inspectionDate、createdAt。',
    fields: [
      ['dormitoryNumber', '寝室号。'],
      ['dormitoryId', '寝室文档 ID 或业务编号，调用方不一致。'],
      ['building', '楼栋。另有 buildingName。'],
      ['inspectionTime', '检查时间。旧索引按它倒序。'],
      ['inspectionDate', '另一套日期字段，分页和统计也会用。'],
      ['inspectorId', '检查人 users._id。另有 inspector 姓名和 teacherId。'],
      ['status', '检查状态。'],
      ['score', '得分。'],
      ['createdAt', '部分查询按它倒序。'],
    ],
  },
  {
    name: 'rectifications',
    purpose: '整改。按 inspectionId 回查检查记录。',
    fields: [
      ['inspectionId', 'inspections._id。'],
      ['dormitoryNumber', '寝室号。'],
      ['status', '整改状态。'],
      ['submitTime', '旧索引使用的提交时间。'],
      ['createdAt', '另一部分查询按它倒序。'],
      ['inspectorId', '检查人。'],
    ],
  },
  {
    name: 'inspection_stu',
    purpose: '学生查寝任务。semesterDataReset 会按变量名清理它。',
    fields: [
      ['studentId', '学生 users._id 或学号，调用方不一致。'],
      ['status', '任务状态。'],
      ['assignedBy', '分配人。'],
      ['teacherId', '辅导员。'],
      ['batchId', '批次。getBatchList 依赖它。'],
      ['batchCreateTime', '批次时间。'],
      ['isBatchHeader', '是否批次头记录。'],
      ['dormitoryNumber', '寝室号。'],
      ['inspectionId', '完成后回填。'],
      ['createTime', '创建时间。'],
    ],
  },
  {
    name: 'dormitory_tag_records',
    purpose: '寝室标签。小程序页面也会直接读这张表。',
    fields: [
      ['dormitoryNumber', '寝室号。'],
      ['teacherId', '维护标签的教师。'],
      ['tagType', '标签类型，如党员寝室、学生干部寝室。'],
    ],
  },
  {
    name: 'inspection_reports',
    purpose: '检查报告正文。getInspectionDetail 在 inspections 找不到时会来这里找。',
    fields: [
      ['dormitoryNumber', '寝室号。'],
      ['inspectionTime', '报告时间。'],
    ],
  },
  {
    name: 'problems',
    purpose: '问题单。getAnalyticsData 会按变量名读取。',
    fields: [
      ['status', '处理状态。'],
      ['priority', '优先级。另有 urgent 布尔查询。'],
      ['dormitoryNumber', '寝室号。'],
      ['studentId', '相关学生。'],
      ['createTime', '创建时间。'],
      ['updateTime', '更新时间。'],
      ['completedTime', '完成时间。'],
    ],
  },
  {
    name: 'warnings',
    purpose: 'getRealtimeData 读取的预警。仓库里没有看到写入。',
    fields: [
      ['level', '预警级别。'],
      ['status', '预警状态。'],
    ],
  },
  {
    name: 'buildings',
    purpose: '楼栋计数。getSystemStats、getAdminStats 只做 count 和 limit，没有看到字段写入。',
    fields: [
      ['_id', '文档 ID。业务字段未在云函数里固定。'],
    ],
  },
  {
    name: 'user_settings',
    purpose: '用户设置。按 userId 一条记录。',
    fields: [
      ['userId', 'users._id。'],
    ],
  },
  {
    name: 'user_activities',
    purpose: '行为日志。exportAnalysisReport 按 activityTime 读取；分析接口也会动态点到这张表。',
    fields: [
      ['activityTime', '行为时间。'],
    ],
  },
  {
    name: 'dormitory_scores',
    purpose: '动态集合。只有 getAnalyticsData 在某个类型下读取，仓库中没有写入。',
    dynamicOnly: true,
    fields: [
      ['_id', '结构未固定。初始化只建空集合，避免动态读取报集合不存在。'],
    ],
  },
  {
    name: 'verification_codes',
    purpose: '验证码。generateVerificationCode 写入，verifyCode 按 code 与 isActive 查。',
    fields: [
      ['code', '验证码。'],
      ['isActive', '是否仍可用。'],
    ],
  },
  {
    name: 'operation_logs',
    purpose: 'batchOperateUsers 的操作审计。',
    fields: [
      ['operationType', '如 deleteUser、updateUserRole。'],
      ['operatorId', '操作者 users._id。'],
      ['targetId', '被操作的用户。'],
      ['operationTime', '操作时间。'],
      ['details', '说明文字。'],
    ],
  },
  {
    name: 'export_logs',
    purpose: '导出记录。导出云函数上传文件后写一条日志。',
    fields: [
      ['fileUrl', '云存储 fileID，具体字段名以各导出函数为准。'],
    ],
  },
  {
    name: 'problem_records',
    purpose: 'getAdminStats 按 createTime 倒序读取。',
    fields: [
      ['problemId', 'problems._id。'],
      ['createTime', '记录时间。'],
    ],
  },
  {
    name: 'school_config',
    purpose: '当前环境的学校配置。只有固定主键 school 这一条。重复初始化只确保集合和仅管理端权限，不写入、不覆盖配置。',
    fields: [
      ['_id', '固定为 school。云函数只读写这一条，不接受客户端指定集合或文档。'],
      ['version', '正整数。无记录时读取为 0；首次保存成功后为 1。再次保存按该值做条件更新。'],
      ['config', '白名单内容：校名、学院、楼栋、检查标签和订阅模板 ID。不含密钥、角色或权限。'],
      ['updatedAt', '服务端写入的毫秒时间戳。客户端不能指定。'],
    ],
  },
  {
    name: 'init_meta',
    purpose: '初始化自身的标记，业务云函数不读。不存放口令。',
    fields: [
      ['key', '固定为 bootstrap。'],
      ['schemaVersion', '结构版本，当前为 1。'],
      ['adminBootstrapped', '是否已经有过管理员引导。'],
      ['createdAt', '首次写入时间，毫秒时间戳。'],
    ],
  },
];

function index(collection, name, keys, extra) {
  return {
    collection,
    name,
    keys,
    unique: Boolean(extra && extra.unique),
    priority: (extra && extra.priority) || 'medium',
    fromLegacy: Boolean(extra && extra.fromLegacy),
    note: (extra && extra.note) || '',
  };
}

const INDEXES = [
  index('users', 'idx_users_phone', [{ field: 'phone', direction: 1 }], {
    unique: true,
    priority: 'high',
    fromLegacy: true,
    note: '旧建议：登录和手机号查重，唯一。差异：空字符串也会占唯一键，历史空手机号会导致创建失败；没有该字段的文档可以有多条。',
  }),
  index('users', 'idx_users_student_id', [{ field: 'studentId', direction: 1 }], {
    priority: 'high',
    note: '学工号登录实际查询 studentId。旧文档没有这条。不做唯一索引，避免教师文档上的空学号互相冲突。',
  }),
  index('users', 'idx_users_teacher_role', [
    { field: 'teacherId', direction: 1 },
    { field: 'role', direction: 1 },
  ], {
    priority: 'high',
    fromLegacy: true,
    note: '旧建议：查询某教师名下学生。仍然有效。teacherId 在学生文档上经常是辅导员 _id，不是工号。',
  }),
  index('users', 'idx_users_role', [{ field: 'role', direction: 1 }], {
    priority: 'medium',
    note: '旧建议是 role + _id。_id 已是主键，单独的 role 前缀就能服务按角色筛选，因此不再把 _id 放进组合索引。',
  }),
  index('users', 'idx_users_openid', [{ field: 'openid', direction: 1 }], {
    priority: 'high',
    note: '绑定微信和注册使用 openid。不能覆盖 _openid 或 openId。',
  }),
  index('users', 'idx_users_wx_openid', [{ field: '_openid', direction: 1 }], {
    priority: 'medium',
    note: 'getTeacherStats 会查 _openid。与 openid、openId 是三个字段。',
  }),
  index('users', 'idx_users_dormitory_number', [{ field: 'dormitoryNumber', direction: 1 }], {
    priority: 'medium',
    note: '按寝室号找成员。users.dormitoryId 是另一字段，不在这条索引里。',
  }),

  index('roles', 'idx_roles_code', [{ field: 'code', direction: 1 }], {
    priority: 'medium',
    note: '初始化按 code 做幂等。旧角色文档可能没有 code，所以不设唯一索引，避免多条缺字段记录在云开发里冲突。',
  }),

  index('auth_sessions', 'idx_auth_sessions_openid', [{ field: 'openid', direction: 1 }], {
    priority: 'high',
    note: '按 OPENID 取当前会话。',
  }),
  index('auth_sessions', 'idx_auth_sessions_user', [{ field: 'userId', direction: 1 }], {
    priority: 'medium',
    note: '注销某个用户的全部会话。',
  }),
  index('auth_sessions', 'idx_auth_sessions_expires', [{ field: 'expiresAt', direction: 1 }], {
    priority: 'low',
    note: '清理过期会话。',
  }),

  index('auth_attempts', 'idx_auth_attempts_key', [{ field: 'keyHash', direction: 1 }], {
    unique: true,
    priority: 'high',
    note: 'userLogin 按 keyHash 读写失败计数。不索引明文账号。',
  }),

  index('dormitories', 'idx_dorm_teachers_teacher_id', [{ field: 'teachers.teacherId', direction: 1 }], {
    priority: 'high',
    fromLegacy: true,
    note: '旧建议里优先级最高的索引。getDormitoryList 写入的值是教师 users._id。根字段 teacherId 是另一条查询路径。',
  }),
  index('dormitories', 'idx_dorm_teacher_id', [{ field: 'teacherId', direction: 1 }], {
    priority: 'medium',
    note: '部分云函数直接按根字段 teacherId 过滤，旧文档只写了 teachers.teacherId。',
  }),
  index('dormitories', 'idx_dorm_number', [{ field: 'dormitoryNumber', direction: 1 }], {
    unique: true,
    priority: 'high',
    fromLegacy: true,
    note: '旧建议：寝室号唯一。差异：addDormitory 查重用的是 dormitoryId，不是 dormitoryNumber。已有重复寝室号时这条唯一索引会失败，初始化不会假装成功。',
  }),
  index('dormitories', 'idx_dorm_business_id', [{ field: 'dormitoryId', direction: 1 }], {
    priority: 'high',
    note: '补上 addDormitory 实际查重的 dormitoryId。它是业务编号，不是文档 _id。不设唯一，因为旧数据可能把两种含义混在这个字段里。',
  }),
  index('dormitories', 'idx_dorm_building_floor', [
    { field: 'building', direction: 1 },
    { field: 'floor', direction: 1 },
  ], {
    priority: 'medium',
    fromLegacy: true,
    note: '旧建议：按楼栋和楼层筛选。楼层在库里可能是数字或字符串，类型不一致时索引仍可建，但查不到另一种类型。',
  }),

  index('inspections', 'idx_insp_dorm_time', [
    { field: 'dormitoryNumber', direction: 1 },
    { field: 'inspectionTime', direction: -1 },
  ], {
    priority: 'high',
    fromLegacy: true,
    note: '旧建议：某寝室的检查记录按时间倒序。仍然是高优先级。',
  }),
  index('inspections', 'idx_insp_time', [{ field: 'inspectionTime', direction: -1 }], {
    priority: 'medium',
    fromLegacy: true,
    note: '旧建议：按时间范围查检查记录。',
  }),
  index('inspections', 'idx_insp_inspector', [
    { field: 'inspectorId', direction: 1 },
    { field: 'inspectionTime', direction: -1 },
  ], {
    priority: 'medium',
    fromLegacy: true,
    note: '旧建议：某检查人的记录。实际查询还会用 teacherId 和 inspector，这两列不在本索引里。',
  }),
  index('inspections', 'idx_insp_date', [{ field: 'inspectionDate', direction: -1 }], {
    priority: 'medium',
    note: '分页和统计使用 inspectionDate，与 inspectionTime 不是同一字段。',
  }),
  index('inspections', 'idx_insp_status_time', [
    { field: 'status', direction: 1 },
    { field: 'inspectionTime', direction: -1 },
  ], {
    priority: 'low',
    note: '按状态过滤检查记录。',
  }),

  index('rectifications', 'idx_rect_inspection', [{ field: 'inspectionId', direction: 1 }], {
    priority: 'high',
    fromLegacy: true,
    note: '旧建议：由检查记录找整改。高优先级仍然成立。',
  }),
  index('rectifications', 'idx_rect_status_submit', [
    { field: 'status', direction: 1 },
    { field: 'submitTime', direction: -1 },
  ], {
    priority: 'medium',
    fromLegacy: true,
    note: '旧建议：待审核整改。另有查询按 createdAt 倒序，见下一条。',
  }),
  index('rectifications', 'idx_rect_created', [{ field: 'createdAt', direction: -1 }], {
    priority: 'low',
    note: '补旧文档未写的 createdAt 排序。',
  }),
  index('rectifications', 'idx_rect_dorm', [{ field: 'dormitoryNumber', direction: 1 }], {
    priority: 'medium',
    note: '按寝室号查整改。',
  }),

  index('inspection_stu', 'idx_istu_student_status', [
    { field: 'studentId', direction: 1 },
    { field: 'status', direction: 1 },
  ], {
    priority: 'high',
    fromLegacy: true,
    note: '旧建议：某学生的查寝任务。',
  }),
  index('inspection_stu', 'idx_istu_assigned', [
    { field: 'assignedBy', direction: 1 },
    { field: 'createTime', direction: -1 },
  ], {
    priority: 'medium',
    fromLegacy: true,
    note: '旧建议：某教师分配的任务。',
  }),
  index('inspection_stu', 'idx_istu_batch', [{ field: 'batchId', direction: 1 }], {
    priority: 'high',
    note: '批次列表实际按 batchId 聚合，旧文档没有这条。',
  }),
  index('inspection_stu', 'idx_istu_dorm_status', [
    { field: 'dormitoryNumber', direction: 1 },
    { field: 'status', direction: 1 },
  ], {
    priority: 'medium',
    note: '按寝室号撤回任务。',
  }),

  index('dormitory_tag_records', 'idx_tag_dorm', [{ field: 'dormitoryNumber', direction: 1 }], {
    priority: 'high',
    fromLegacy: true,
    note: '旧建议：某寝室的标签。',
  }),
  index('dormitory_tag_records', 'idx_tag_teacher', [{ field: 'teacherId', direction: 1 }], {
    priority: 'medium',
    fromLegacy: true,
    note: '旧建议：某教师维护的标签。',
  }),
  index('dormitory_tag_records', 'idx_tag_type_dorm', [
    { field: 'tagType', direction: 1 },
    { field: 'dormitoryNumber', direction: 1 },
  ], {
    priority: 'medium',
    note: '按标签类型加寝室号过滤，旧文档只写了单列。',
  }),

  index('inspection_reports', 'idx_report_dorm_time', [
    { field: 'dormitoryNumber', direction: 1 },
    { field: 'inspectionTime', direction: -1 },
  ], {
    priority: 'low',
    note: '报告详情的备用查询。',
  }),

  index('problems', 'idx_problems_status_time', [
    { field: 'status', direction: 1 },
    { field: 'createTime', direction: -1 },
  ], {
    priority: 'medium',
    note: '首页和实时统计按状态、时间过滤。',
  }),
  index('problems', 'idx_problems_dorm', [{ field: 'dormitoryNumber', direction: 1 }], {
    priority: 'medium',
    note: '按寝室查问题。',
  }),
  index('problems', 'idx_problems_student', [{ field: 'studentId', direction: 1 }], {
    priority: 'low',
    note: '按学生查问题。',
  }),

  index('warnings', 'idx_warnings_status_level', [
    { field: 'status', direction: 1 },
    { field: 'level', direction: 1 },
  ], {
    priority: 'low',
    note: 'getRealtimeData 的过滤字段。',
  }),

  index('user_settings', 'idx_user_settings_user', [{ field: 'userId', direction: 1 }], {
    unique: true,
    priority: 'medium',
    note: '每个用户一条设置。已有重复 userId 时创建会失败。',
  }),
  index('user_activities', 'idx_user_activities_time', [{ field: 'activityTime', direction: -1 }], {
    priority: 'low',
    note: '导出分析按时间读取。',
  }),
  index('verification_codes', 'idx_verify_code_active', [
    { field: 'code', direction: 1 },
    { field: 'isActive', direction: 1 },
  ], {
    priority: 'medium',
    note: '校验验证码。code 不设唯一，避免历史重复码挡住初始化。',
  }),
  index('operation_logs', 'idx_operation_logs_time', [{ field: 'operationTime', direction: -1 }], {
    priority: 'low',
    note: '审计按时间查看。',
  }),
  index('problem_records', 'idx_problem_records_time', [{ field: 'createTime', direction: -1 }], {
    priority: 'low',
    note: '管理统计按 createTime 倒序。',
  }),
  index('init_meta', 'idx_init_meta_key', [{ field: 'key', direction: 1 }], {
    unique: true,
    priority: 'high',
    note: '保证引导标记只有一行。',
  }),
];

const ROLE_TEMPLATES = [
  {
    code: 'admin',
    name: '管理员',
    role: 'admin',
    permissions: [
      'user:create',
      'user:update',
      'user:delete',
      'user:reset-password',
      'dormitory:manage',
      'inspection:manage',
      'export:create',
      'semester:reset',
    ],
  },
  {
    code: 'teacher',
    name: '辅导员',
    role: 'teacher',
    permissions: ['student:read', 'dormitory:read', 'inspection:write', 'rectification:review'],
  },
  {
    code: 'student',
    name: '学生',
    role: 'student',
    permissions: ['inspection:read', 'rectification:submit', 'profile:read'],
  },
];

const DEMO_SEED = {
  admin: {
    name: '沈示范',
    phone: '19900000001',
  },
  teacher: {
    name: '林示范',
    phone: '19900001001',
    staffId: 'T-DEMO-0001',
    department: '示范学院',
  },
  students: [
    {
      name: '陈示例',
      phone: '19900002001',
      studentId: 'S-DEMO-0001',
      gender: '女',
      className: '示范班',
    },
    {
      name: '周示例',
      phone: '19900002002',
      studentId: 'S-DEMO-0002',
      gender: '男',
      className: '示范班',
    },
  ],
  dormitory: {
    dormitoryNumber: 'DEMO-1-101',
    building: '示范楼',
    floor: 1,
    capacity: 4,
  },
};

const STORAGE_GUIDANCE = {
  appliedByInit: false,
  reason: '现有小程序仍直接上传照片。初始化不改存储权限，避免拍照和整改上传失败。',
  clientUploadPrefixes: [
    'inspection-photos/',
    'inspection_photos/',
    'rectification_photos/',
    'rectifications/',
  ],
  functionUploadPrefixes: ['exports/', 'templates/'],
  targetAcl: 'ADMINONLY',
  interimRule: {
    read: 'auth.openid != null',
    write: 'auth.openid != null && resource.openid == auth.openid',
  },
  api: {
    bucket: 'manager.env.getEnvInfo() 的 EnvInfo.Storages[0].Bucket',
    set: "manager.commonService().call({ Action: 'ModifyStorageSafeRule', Param: { Bucket, AclTag, EnvId, Rule } })",
    read: "manager.commonService().call({ Action: 'DescribeStorageSafeRule', Param: { Bucket, EnvId } })",
    task: "manager.commonService().call({ Action: 'DescribeCDNChainTask', Param: { Bucket, EnvId } })",
  },
};

const CLIENT_DIRECT_COLLECTIONS = [
  'users',
  'dormitories',
  'inspections',
  'rectifications',
  'inspection_stu',
  'dormitory_tag_records',
];

const SCHEMA_VERSION = 1;

module.exports = {
  ENV_VARS,
  ADMIN_ACL,
  DYNAMIC_COLLECTIONS,
  COLLECTIONS,
  INDEXES,
  ROLE_TEMPLATES,
  DEMO_SEED,
  STORAGE_GUIDANCE,
  CLIENT_DIRECT_COLLECTIONS,
  SCHEMA_VERSION,
};
