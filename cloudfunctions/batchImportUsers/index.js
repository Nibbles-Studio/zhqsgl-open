'use strict';

const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const session = require('./_shared/session');

const NAME_ALIASES = ['name', '用户名', '真实姓名', '姓名（必填）'];
const PHONE_ALIASES = ['手机', '电话', 'mobile', 'phone', '联系电话'];
const ID_ALIASES = ['studentId', '工号', 'teacherId'];
const EMAIL_ALIASES = ['email'];
const COLLEGE_ALIASES = ['college', 'department'];
const ROLE_ALIASES = ['role', '用户角色'];
const GENDER_ALIASES = ['gender'];
const CLASS_ALIASES = ['className', 'class'];
const YEAR_ALIASES = ['enrollmentYear'];
const GRADE_ALIASES = ['年级', 'grade'];
const IDENTITY_ALIASES = ['identity'];
const PARTY_ALIASES = ['isPartyMember'];
const CADRE_ALIASES = ['isCadre'];
const LEADER_ALIASES = ['isLeader', 'isDormitoryLeader'];
const ROOM_ALIASES = ['寝室', 'dormitoryNumber'];
const COUNSELOR_ALIASES = ['辅导员ID', 'teacherId'];
const CLASSES_ALIASES = ['负责班级', 'classes'];
const TITLE_ALIASES = ['职称', 'title'];
const REMARK_ALIASES = ['备注', 'remark'];
const ROLE_LABELS = new Set(['学生', '辅导员', '教师', '老师', '管理员', 'student', 'teacher', 'admin', 'super_admin']);
const UNSAFE_HEADER = new Set(['__proto__', 'constructor', 'prototype']);

function failure(code, message) {
  return { success: false, code, message, error: message };
}

function adminGate(actor) {
  if (!actor || typeof actor._id !== 'string' || !actor._id) {
    return failure('UNAUTHENTICATED', '请先登录');
  }
  if (actor.mustChangePassword === true) {
    return failure('PASSWORD_CHANGE_REQUIRED', '请先修改密码后再继续');
  }
  if (!session.isActive(actor)) return failure('FORBIDDEN', '账号不可用');
  if (actor.role !== 'admin') return failure('FORBIDDEN', '需要管理员权限');
  return null;
}

function normString(value) {
  if (value === undefined || value === null) return '';
  return String(value).trim();
}

function firstText(row, keys) {
  if (!row || typeof row !== 'object') return '';
  for (const key of keys) {
    const text = normString(row[key]);
    if (text) return text;
  }
  return '';
}

function textOf(primary, row, keys) {
  const text = normString(primary);
  if (text) return text;
  return firstText(row, keys);
}

function isRoleLabel(value) {
  const text = normString(value).toLowerCase();
  return ROLE_LABELS.has(text);
}

function mapRoleToEn(roleRaw) {
  const role = normString(roleRaw);
  if (!role) return 'student';
  const lower = role.toLowerCase();
  if (lower === 'super_admin') return 'admin';
  if (lower === 'student' || lower === 'teacher' || lower === 'admin') return lower;
  const mapping = { '辅导员': 'teacher', '教师': 'teacher', '老师': 'teacher', '学生': 'student', '管理员': 'admin' };
  return mapping[role] || 'student';
}

function mapGender(genderRaw) {
  const gender = normString(genderRaw).toLowerCase();
  if (!gender) return '';
  if (['男', 'male', 'm', '男生'].includes(gender)) return '男';
  if (['女', 'female', 'f', '女生'].includes(gender)) return '女';
  return '';
}

function flagValue(value) {
  if (value === true) return true;
  if (value === false || value === undefined || value === null) return false;
  const text = String(value).trim().toLowerCase();
  return text === '是' || text === 'yes' || text === 'true' || text === '1' || text === 'y';
}

function flagOf(primary, row, keys) {
  if (!(primary === undefined || primary === null || (typeof primary === 'string' && primary.trim() === ''))) {
    return flagValue(primary);
  }
  if (!row || typeof row !== 'object') return false;
  for (const key of keys) {
    const value = row[key];
    if (value === undefined || value === null) continue;
    if (typeof value === 'string' && value.trim() === '') continue;
    return flagValue(value);
  }
  return false;
}

function previewRole(row) {
  const roleRaw = firstText(row, ['角色', 'role', '用户角色']);
  const identityRaw = firstText(row, ['身份', 'identity']);
  const chosen = roleRaw || (isRoleLabel(identityRaw) ? identityRaw : '');
  if (!chosen) return '学生';
  const mapped = mapRoleToEn(chosen);
  const labels = { student: '学生', teacher: '辅导员', admin: '管理员' };
  return labels[mapped] || chosen;
}

function isTemplateSample(row) {
  const name = firstText(row, ['姓名', 'name', '用户名', '真实姓名', '姓名（必填）']);
  const email = firstText(row, ['邮箱', 'email']).toLowerCase();
  return name.startsWith('示例') && email === 'user@example.com';
}

const MAX_IMPORT_ROWS = 20000;
const MAX_IMPORT_COLS = 64;

function zeroPaddedDigits(cell, numeric) {
  if (!Number.isSafeInteger(numeric) || typeof cell.w !== 'string') return '';
  const text = cell.w.trim();
  if (!/^0\d+$/.test(text)) return '';
  const stripped = text.replace(/^0+/, '') || '0';
  return stripped === String(numeric) ? text : '';
}

function cellText(cell) {
  if (!cell) return '';
  if (cell.t === 's' || cell.t === 'str' || cell.t === 'inlineStr') {
    return normString(cell.v == null ? '' : cell.v);
  }
  if (cell.t === 'b') return cell.v ? 'true' : 'false';
  if (cell.t === 'n' && typeof cell.v === 'number' && Number.isFinite(cell.v)) {
    const padded = zeroPaddedDigits(cell, cell.v);
    if (padded) return padded;
    if (Number.isSafeInteger(cell.v)) return String(cell.v);
    if (typeof cell.w === 'string' && cell.w.trim() && !/[eE][+-]?\d/.test(cell.w)) return cell.w.trim();
    return String(cell.v);
  }
  if (typeof cell.w === 'string' && cell.w.trim()) return cell.w.trim();
  if (cell.v == null) return '';
  return normString(cell.v);
}

function rangeRefusal(rowCount, colCount) {
  const error = new Error('导入范围过大');
  error.importRange = true;
  error.rowCount = rowCount;
  error.colCount = colCount;
  return error;
}

function rangeRefusalMessage(error) {
  const rows = error && error.rowCount;
  const cols = error && error.colCount;
  if (Number.isSafeInteger(rows) && Number.isSafeInteger(cols)) {
    return `工作表范围过大（${rows} 行 × ${cols} 列），超过 ${MAX_IMPORT_ROWS} 行或 ${MAX_IMPORT_COLS} 列，已拒绝导入`;
  }
  return `工作表范围无法确认或超过 ${MAX_IMPORT_ROWS} 行、${MAX_IMPORT_COLS} 列，已拒绝导入`;
}

function rowsFromCells(XLSX, worksheet) {
  const range = XLSX.utils.decode_range(worksheet['!ref']);
  const rowCount = range.e.r - range.s.r + 1;
  const colCount = range.e.c - range.s.c + 1;
  if (!Number.isSafeInteger(rowCount) || !Number.isSafeInteger(colCount) || rowCount < 1 || colCount < 1 || rowCount > MAX_IMPORT_ROWS || colCount > MAX_IMPORT_COLS) {
    throw rangeRefusal(rowCount, colCount);
  }
  const headers = [];
  for (let column = range.s.c; column <= range.e.c; column += 1) {
    const header = cellText(worksheet[XLSX.utils.encode_cell({ r: range.s.r, c: column })]);
    headers.push(UNSAFE_HEADER.has(header) ? '' : header);
  }
  const records = [];
  for (let rowIndex = range.s.r + 1; rowIndex <= range.e.r; rowIndex += 1) {
    const record = Object.create(null);
    let any = false;
    for (let column = range.s.c; column <= range.e.c; column += 1) {
      const key = headers[column - range.s.c];
      if (!key || Object.prototype.hasOwnProperty.call(record, key)) continue;
      const value = cellText(worksheet[XLSX.utils.encode_cell({ r: rowIndex, c: column })]);
      if (value !== '') any = true;
      record[key] = value;
    }
    if (any) records.push(record);
  }
  return records;
}

function readRows(XLSX, worksheet) {
  if (worksheet && worksheet['!ref'] && XLSX.utils && typeof XLSX.utils.decode_range === 'function') {
    return rowsFromCells(XLSX, worksheet);
  }
  const rows = XLSX.utils.sheet_to_json(worksheet || {});
  return Array.isArray(rows) ? rows : [];
}

exports.main = async (event, context, actor) => {
  const denied = adminGate(actor);
  if (denied) return denied;

  try {
    const source = event && typeof event === 'object' ? event : {};
    const fileData = source.fileData;
    if (typeof fileData !== 'string' || !fileData) {
      return failure('', '文件数据为空');
    }

    let XLSX;
    try {
      XLSX = require('xlsx');
    } catch (error) {
      console.error('读取表格组件失败');
      return failure('', '无法解析导入文件');
    }

    const buffer = Buffer.from(fileData, 'base64');
    let workbook;
    try {
      workbook = XLSX.read(buffer, { type: 'buffer', cellDates: false });
    } catch (error) {
      console.error('解析导入文件失败');
      return failure('', '无法解析导入文件');
    }

    const sheetNames = workbook && Array.isArray(workbook.SheetNames) ? workbook.SheetNames : [];
    const firstSheetName = sheetNames[0];
    const worksheet = firstSheetName && workbook.Sheets ? workbook.Sheets[firstSheetName] : null;
    if (!worksheet) return failure('', '无法解析导入文件');

    let jsonData;
    try {
      jsonData = readRows(XLSX, worksheet).filter((row) => row && typeof row === 'object' && !isTemplateSample(row));
    } catch (error) {
      if (error && error.importRange === true) {
        console.error('导入范围过大');
        return failure('', rangeRefusalMessage(error));
      }
      console.error('解析导入文件失败');
      return failure('', '无法解析导入文件');
    }

    if (source.dryRun) {
      return {
        success: true,
        total: jsonData.length
      };
    }

    if (source.parseOnly) {
      const maxPreviewRows = 1000;
      const previewData = jsonData.slice(0, maxPreviewRows).map((row) => ({
        name: firstText(row, ['姓名'].concat(NAME_ALIASES)),
        phone: firstText(row, ['手机号'].concat(PHONE_ALIASES)),
        role: previewRole(row)
      }));
      return {
        success: true,
        data: previewData,
        total: jsonData.length,
        isPreview: jsonData.length > maxPreviewRows,
        previewCount: maxPreviewRows
      };
    }

    if (!jsonData || jsonData.length === 0) {
      return failure('', '文件中没有数据');
    }

    const db = cloud.database();
    const usersCollection = db.collection('users');
    const command = db.command;
    const offset = Math.max(0, Number(source.offset) || 0);
    const limit = Math.max(1, Math.min(Number(source.limit) || 20, 20));
    const end = Math.min(offset + limit, jsonData.length);
    const slice = jsonData.slice(offset, end);
    const results = [];
    const errors = [];

    const rows = slice.map((rowData, localIdx) => {
      const idx = offset + localIdx;
      const identityRaw = textOf(rowData['身份'], rowData, IDENTITY_ALIASES);
      const roleRaw = textOf(rowData['角色'], rowData, ROLE_ALIASES);
      const enrollmentRaw = textOf(rowData['入学年份'], rowData, YEAR_ALIASES);
      const gradeRaw = firstText(rowData, GRADE_ALIASES);
      let enrollmentYear = enrollmentRaw;
      const grade = gradeRaw || enrollmentRaw;
      if (!enrollmentYear) {
        const matched = /^(\d{4})/.exec(gradeRaw);
        if (matched) enrollmentYear = matched[1];
      }
      return {
        idx: idx + 2,
        name: textOf(rowData['姓名'], rowData, NAME_ALIASES),
        phone: textOf(rowData['手机号'], rowData, PHONE_ALIASES),
        studentId: textOf(rowData['学号'], rowData, ID_ALIASES),
        email: textOf(rowData['邮箱'], rowData, EMAIL_ALIASES),
        department: textOf(rowData['学院'], rowData, COLLEGE_ALIASES),
        role: mapRoleToEn(roleRaw || (isRoleLabel(identityRaw) ? identityRaw : '')),
        gender: mapGender(textOf(rowData['性别'], rowData, GENDER_ALIASES)),
        className: textOf(rowData['班级'], rowData, CLASS_ALIASES),
        enrollmentYear,
        grade,
        identity: isRoleLabel(identityRaw) ? '' : identityRaw,
        isPartyMember: flagOf(rowData['是否党员'], rowData, PARTY_ALIASES),
        isCadre: flagOf(rowData['是否学生干部'], rowData, CADRE_ALIASES),
        isLeader: flagOf(rowData['是否寝室长'], rowData, LEADER_ALIASES),
        dormitory: textOf(rowData['寝室号'], rowData, ROOM_ALIASES),
        teacherId: firstText(rowData, COUNSELOR_ALIASES),
        classes: firstText(rowData, CLASSES_ALIASES),
        title: firstText(rowData, TITLE_ALIASES),
        remark: firstText(rowData, REMARK_ALIASES)
      };
    });

    const validRows = [];
    for (const row of rows) {
      if (!row.name || !row.phone) errors.push({ row: row.idx, error: '姓名和手机号为必填字段' });
      else validRows.push(row);
    }

    const uniq = (arr) => Array.from(new Set(arr));
    const chunk = (arr, size) => {
      const groups = [];
      for (let i = 0; i < arr.length; i += size) groups.push(arr.slice(i, i + size));
      return groups;
    };

    const phones = uniq(validRows.map((row) => row.phone).filter(Boolean));
    const phoneExistingSet = new Set();
    for (const group of chunk(phones, 20)) {
      const snap = await usersCollection.where({ phone: command.in(group) }).field({ phone: true }).get();
      for (const doc of (snap.data || [])) phoneExistingSet.add(doc.phone);
    }

    const studentIdsByRole = {
      student: uniq(validRows.filter((row) => row.role === 'student' && row.studentId).map((row) => row.studentId)),
      teacher: uniq(validRows.filter((row) => row.role === 'teacher' && row.studentId).map((row) => row.studentId))
    };
    const studentIdExisting = { student: new Set(), teacher: new Set() };
    for (const role of Object.keys(studentIdsByRole)) {
      const ids = studentIdsByRole[role];
      for (const group of chunk(ids, 20)) {
        if (group.length === 0) continue;
        const snap = await usersCollection.where({ studentId: command.in(group), role }).field({ studentId: true }).get();
        for (const doc of (snap.data || [])) studentIdExisting[role].add(doc.studentId);
      }
    }

    const filePhoneSet = new Set();
    const fileStudentIdSetByRole = { student: new Set(), teacher: new Set() };
    const docsToInsert = [];
    for (const user of validRows) {
      if (phoneExistingSet.has(user.phone) || filePhoneSet.has(user.phone)) {
        errors.push({ row: user.idx, error: '该手机号已被使用' });
        continue;
      }
      if (user.studentId) {
        const roleKey = user.role === 'teacher' ? 'teacher' : 'student';
        const existed = studentIdExisting[roleKey].has(user.studentId) || fileStudentIdSetByRole[roleKey].has(user.studentId);
        if (existed) {
          errors.push({ row: user.idx, error: `${roleKey === 'student' ? '学号' : '工号'}已存在` });
          continue;
        }
      }

      const stamp = typeof db.serverDate === 'function' ? db.serverDate() : new Date();
      const newUser = {
        studentId: user.studentId,
        name: user.name,
        phone: user.phone,
        gender: user.gender || '',
        email: user.email || '',
        role: user.role,
        department: user.department || '',
        status: '未激活',
        authVersion: 0,
        mustChangePassword: true,
        createTime: stamp,
        updateTime: stamp,
        lastLogin: null
      };

      if (user.role === 'student') {
        newUser.dormitoryNumber = user.dormitory || '';
        newUser.class = user.className || '';
        if (user.enrollmentYear) newUser.enrollmentYear = user.enrollmentYear;
        if (user.grade) newUser.grade = user.grade;
        if (user.identity) newUser.identity = user.identity;
        newUser.isPartyMember = user.isPartyMember === true;
        newUser.isCadre = user.isCadre === true;
        newUser.isLeader = user.isLeader === true;
        newUser.isDormitoryLeader = user.isLeader === true;
        if (user.teacherId) newUser.teacherId = user.teacherId;
      } else if (user.role === 'teacher') {
        newUser.title = user.title || '';
        newUser.classes = user.classes || '';
        newUser.teacherId = user.teacherId || user.studentId;
      } else if (user.role === 'admin') {
        newUser.buildings = user.buildings || '';
        newUser.workTime = user.workTime || '';
      }
      if (user.remark) newUser.remark = user.remark;

      docsToInsert.push({ row: user.idx, data: newUser, name: user.name });
      filePhoneSet.add(user.phone);
      if (user.studentId) {
        const roleKey = user.role === 'teacher' ? 'teacher' : 'student';
        fileStudentIdSetByRole[roleKey].add(user.studentId);
      }
    }

    const writeChunks = chunk(docsToInsert, 5);
    for (const batch of writeChunks) {
      const groups = chunk(batch, 3);
      for (const group of groups) {
        await Promise.all(group.map(async (item) => {
          try {
            const ret = await usersCollection.add({ data: item.data });
            results.push({ row: item.row, userId: ret._id, name: item.name, success: true });
          } catch (error) {
            console.error('批量导入写入失败');
            errors.push({ row: item.row, error: '写入失败' });
          }
        }));
      }
    }

    return {
      success: true,
      message: `分片导入完成（${offset + 1}-${end}/${jsonData.length}）`,
      importedCount: results.length,
      errorCount: errors.length,
      results,
      errors,
      slice: { offset, limit, end, total: jsonData.length }
    };
  } catch (error) {
    console.error('批量导入用户失败');
    return failure('', '批量导入用户失败');
  }
};
exports.main = require('./_shared/guard').protect('batchImportUsers', cloud, exports.main);
