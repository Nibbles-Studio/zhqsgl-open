// 检查执行页面
const app = getApp();
const { appName } = require('../../../config/app-info');

const ISSUE_ID = /^[a-z][a-z0-9_]{0,39}$/;
const ISSUE_CATEGORIES = new Set(['hygiene', 'safety', 'discipline', 'other']);
const ISSUE_SEVERITIES = new Set(['warning', 'danger']);

function builtinIssueTypes() {
  return [
    { id: 'hygiene_poor', name: '寝室内卫生较差', category: 'hygiene', severity: 'warning', deduction: 0 },
    { id: 'smoking', name: '寝室有烟头', category: 'safety', severity: 'danger', deduction: 0 },
    { id: 'balcony_clutter', name: '阳台有杂物堆积', category: 'hygiene', severity: 'warning', deduction: 0 },
    { id: 'electrical_hazard', name: '私拉电线', category: 'safety', severity: 'warning', deduction: 0 },
    { id: 'fire_hazard', name: '有违规电器', category: 'safety', severity: 'danger', deduction: 0 },
    { id: 'weapon', name: '有违规藏匿管制刀具', category: 'safety', severity: 'danger', deduction: 0 },
    { id: 'pet', name: '擅自饲养宠物', category: 'discipline', severity: 'danger', deduction: 0 }
  ];
}

function readSchoolConfigModule() {
  try {
    return require('../../../utils/school-config');
  } catch (error) {
    return null;
  }
}

function copyIssueType(type) {
  return {
    id: type.id,
    name: type.name,
    category: type.category,
    severity: type.severity,
    deduction: type.deduction
  };
}

function displayTypes(defaults) {
  const list = defaults && defaults.inspection && Array.isArray(defaults.inspection.issueTypes)
    ? defaults.inspection.issueTypes
    : null;
  if (!list || !list.length) return builtinIssueTypes();
  return list.map((type) => copyIssueType(type));
}

function catalogError(text, defaults, code) {
  return {
    status: 'error',
    code: code || 'CONFIG_READ_FAILED',
    text,
    scoringEnabled: false,
    version: null,
    sendVersion: false,
    allowSubmit: true,
    types: displayTypes(defaults)
  };
}

function validateIssueCatalog(types) {
  if (!Array.isArray(types) || types.length < 1 || types.length > 50) return null;
  const seen = new Set();
  const normalized = [];
  for (const type of types) {
    if (!type || typeof type !== 'object') return null;
    if (typeof type.id !== 'string' || !ISSUE_ID.test(type.id) || seen.has(type.id)) return null;
    if (typeof type.name !== 'string' || type.name.length < 1 || type.name.length > 40) return null;
    if (!ISSUE_CATEGORIES.has(type.category) || !ISSUE_SEVERITIES.has(type.severity)) return null;
    if (!Number.isInteger(type.deduction) || type.deduction < 0 || type.deduction > 100) return null;
    seen.add(type.id);
    normalized.push(copyIssueType(type));
  }
  return normalized;
}

function interpretSchoolConfig(data, error, defaults) {
  if (error || !data || typeof data.configured !== 'boolean' || !Number.isInteger(data.version)) {
    return catalogError('学校配置读取失败，暂按原有问题标签检查，不计分', defaults, (error && error.code) || 'CONFIG_READ_FAILED');
  }
  if (data.configured === false) {
    if (data.version !== 0 || data.config !== null) {
      return catalogError('学校配置读取失败，暂按原有问题标签检查，不计分', defaults, 'CONFIG_READ_FAILED');
    }
    return {
      status: 'unconfigured',
      code: 'NOT_CONFIGURED',
      text: '学校尚未配置，沿用原有问题标签，不计分',
      scoringEnabled: false,
      version: 0,
      sendVersion: true,
      allowSubmit: true,
      types: displayTypes(defaults)
    };
  }
  const inspection = data.config && data.config.inspection;
  if (!inspection || typeof inspection.scoringEnabled !== 'boolean' || !Array.isArray(inspection.issueTypes)) {
    return {
      status: 'error',
      code: 'RULE_INVALID',
      text: '学校问题标签规则无效，已停止计分',
      scoringEnabled: false,
      version: data.version,
      sendVersion: true,
      allowSubmit: false,
      types: displayTypes(defaults)
    };
  }
  if (inspection.scoringEnabled === true) {
    const types = validateIssueCatalog(inspection.issueTypes);
    if (!types) {
      return {
        status: 'error',
        code: 'RULE_INVALID',
        text: '学校问题标签规则无效，已停止计分',
        scoringEnabled: false,
        version: data.version,
        sendVersion: true,
        allowSubmit: false,
        types: displayTypes(defaults)
      };
    }
    return {
      status: 'ready',
      code: '',
      text: '已开启按项扣分，满分100，同一标签只扣一次',
      scoringEnabled: true,
      version: data.version,
      sendVersion: true,
      allowSubmit: true,
      types
    };
  }
  const named = inspection.issueTypes.filter((type) => type && typeof type.id === 'string' && typeof type.name === 'string');
  return {
    status: 'ready',
    code: '',
    text: '学校已关闭按项扣分',
    scoringEnabled: false,
    version: data.version,
    sendVersion: true,
    allowSubmit: true,
    types: named.length ? named.map((type) => copyIssueType(type)) : displayTypes(defaults)
  };
}

function previewInspectionScore(rule, issues) {
  const fullScore = 100;
  if (!rule || rule.allowSubmit === false) {
    return {
      blocked: true,
      totalScore: null,
      deduction: 0,
      fullScore,
      message: (rule && rule.text) || '无法计分',
      code: (rule && rule.code) || 'RULE_INVALID'
    };
  }
  if (!rule.scoringEnabled) {
    return {
      blocked: false,
      totalScore: null,
      deduction: 0,
      fullScore,
      message: rule.text || '',
      code: rule.code || ''
    };
  }
  const types = validateIssueCatalog(rule.types);
  if (!types) {
    return { blocked: true, totalScore: null, deduction: 0, fullScore, message: '学校问题标签规则无效，已停止计分', code: 'RULE_INVALID' };
  }
  const byId = new Map(types.map((type) => [type.id, type]));
  const list = Array.isArray(issues) ? issues : [];
  const seen = new Set();
  let deduction = 0;
  for (const issue of list) {
    if (issue && Number.isInteger(issue.ruleVersion) && issue.ruleVersion !== rule.version) {
      return { blocked: true, totalScore: null, deduction: 0, fullScore, message: '查寝规则已更新，请重新确认后再提交', code: 'RULE_EXPIRED' };
    }
    const id = issue && typeof issue.id === 'string' ? issue.id : '';
    if (!id) {
      return { blocked: true, totalScore: null, deduction: 0, fullScore, message: '存在无法识别的问题标签，已停止计分', code: 'UNKNOWN_ISSUE' };
    }
    if (seen.has(id)) continue;
    seen.add(id);
    const known = byId.get(id);
    if (!known) {
      return { blocked: true, totalScore: null, deduction: 0, fullScore, message: '存在未配置的问题标签，已停止计分', code: 'UNKNOWN_ISSUE' };
    }
    deduction += known.deduction;
  }
  return {
    blocked: false,
    totalScore: Math.max(0, fullScore - deduction),
    deduction,
    fullScore,
    message: '',
    code: ''
  };
}

function withSelection(types, issues) {
  const selected = new Set((issues || []).map((issue) => issue && issue.id));
  return (types || []).map((type) => ({ ...type, selected: selected.has(type.id) }));
}

Page({
  data: {
    // 检查基本信息
    inspectionInfo: {
      type: '',
      typeText: '',
      scope: '',
      dormitoryNumber: '',
      floor: '',
      building: '',
      description: ''
    },
    
    cacheKey: '',  // 缓存key，在页面加载时生成，整个任务过程中复用
    
    // 当前检查的寝室列表
    dormitoryList: [],
    currentIndex: 0,
    currentDormitory: null,
    
    // 检查表单
    inspectionForm: {
      dormitoryNumber: '',
      studentNames: [],
      totalScore: 0,
      overallNotes: '',
      photos: [],
      issues: [],
      inspectionTime: '',
      inspector: '',
      deadline: '' // 整改截止日期
    },
    
    // 问题类型
    issueTypes: [
      { id: 'hygiene_poor', name: '寝室内卫生较差', category: 'hygiene', severity: 'warning' },
      { id: 'smoking', name: '寝室有烟头', category: 'safety', severity: 'danger' },
      { id: 'balcony_clutter', name: '阳台有杂物堆积', category: 'hygiene', severity: 'warning' },
      { id: 'electrical_hazard', name: '私拉电线', category: 'safety', severity: 'warning' },
      { id: 'fire_hazard', name: '有违规电器', category: 'safety', severity: 'danger' },
      { id: 'weapon', name: '有违规藏匿管制刀具', category: 'safety', severity: 'danger' },
      { id: 'pet', name: '擅自饲养宠物', category: 'discipline', severity: 'danger' }
    ],
    issueRule: {
      status: 'loading',
      code: '',
      text: '正在读取学校配置',
      scoringEnabled: false,
      version: null,
      sendVersion: false,
      allowSubmit: true,
      types: []
    },
    scoringEnabled: false,
    scorePreview: {
      blocked: false,
      totalScore: null,
      deduction: 0,
      fullScore: 100,
      message: '',
      code: ''
    },
    
    // 问题标签到预警标记的映射
    issueToTagMap: {
      'smoking': '存在吸烟行为',
      'fire_hazard': '存在用电隐患', 
      'electrical_hazard': '存在消防隐患'
    },
    
    // 日期选择器范围
    minDate: '', // 今天
    maxDate: '', // 30天后
    
    // 界面状态
    loading: false,
    showScoreDetail: false,
    showIssueDialog: false,
    showPhotoPreview: false,
    previewIndex: 0,
    // 问题模式选择：none(没有问题) | found(发现问题)
    problemMode: 'none',
    
    // 添加标记相关
    showTagSuggestionDialog: false,
    suggestedTags: [],
    
    // 检查进度
    progress: 0,
    isCompleted: false,
    
    // 本地缓存的检查记录
    cachedInspections: [],
    
    // 抽屉状态
    showDormitoryDrawer: false,
    
  // TDesign Upload组件配置
  uploadFiles: [],
  gridConfig: {
    column: 4,
    width: 160,
    height: 160
  },
  uploadConfig: {
    // 使用组件内置的选择功能
    count: 9,
    mediaType: ['image'],
    sourceType: ['album', 'camera']
  },
  isUploading: false // 上传状态标志
  },

  async onLoad(options) {
    // 初始化日期范围
    const today = new Date();
    const maxDate = new Date();
    maxDate.setDate(today.getDate() + 30); // 30天后
    
    this.setData({
      minDate: this.formatDate(today),
      maxDate: this.formatDate(maxDate)
    });
    
    // 获取检查参数
    const inspectionInfo = {
      type: options.type || 'routine',
      scope: options.scope || 'single',
      dormitoryNumber: options.dormitoryNumber || '',
      floor: options.floor || '',
      building: options.building || '',
      description: options.description || '',
      onlyResponsible: options.onlyResponsible === 'true',
      selectedDormitories: options.selectedDormitories ? JSON.parse(decodeURIComponent(options.selectedDormitories)) : [],
      // 新增学生检查相关参数
      isStudentInspector: options.isStudentInspector === 'true',
      studentId: options.studentId || '',
      teacherId: options.teacherId || ''
    };
    
    // 如果有 dormitoryNumbers 参数（来自批量选择页面），转换为 selectedDormitories
    if (options.dormitoryNumbers) {
      inspectionInfo.selectedDormitories = decodeURIComponent(options.dormitoryNumbers).split(',');
      inspectionInfo.scope = 'selected';
    }
    
    // 设置类型文本
    const typeTexts = {
      routine: '常规检查',
      special: '专项检查',
      random: '随机抽查'
    };
    inspectionInfo.typeText = typeTexts[inspectionInfo.type];
    
    // 生成缓存key（使用固定格式，不包含时间戳，以便恢复未完成任务的缓存）
    let cacheKey;
    if (inspectionInfo.isStudentInspector && inspectionInfo.studentId) {
      // 学生检查：包含学生ID，但不包含时间戳，以便恢复未完成任务的缓存
      cacheKey = `inspection_cache_${inspectionInfo.type}_${inspectionInfo.scope}_${inspectionInfo.studentId}`;
    } else {
      // 教师检查：使用固定格式
      cacheKey = `inspection_cache_${inspectionInfo.type}_${inspectionInfo.scope}`;
    }
    
    this.setData({ 
      inspectionInfo,
      cacheKey  // 保存缓存key，整个任务过程中复用
    });
    
    await this.loadIssueRules();
    // 初始化检查数据
    this.initInspectionData();
    
    // 恢复本地缓存的检查记录（但只恢复未完成任务的记录）
    this.restoreCachedInspections();
  },

  // 获取缓存key
  getCacheKey() {
    if (this.data.cacheKey) {
      return this.data.cacheKey;
    }
    
    // 如果data中没有，生成新的
    const { inspectionInfo } = this.data;
    if (inspectionInfo.isStudentInspector && inspectionInfo.studentId) {
      return `inspection_cache_${inspectionInfo.type}_${inspectionInfo.scope}_${inspectionInfo.studentId}`;
    }
    return `inspection_cache_${inspectionInfo.type}_${inspectionInfo.scope}`;
  },

  // 恢复本地缓存的检查记录（只恢复未完成任务的记录）
  async restoreCachedInspections() {
    try {
      const cacheKey = this.getCacheKey();
      const cachedInspections = wx.getStorageSync(cacheKey) || [];
      
      if (cachedInspections.length === 0) {
        console.log('📝 没有找到本地缓存的检查记录');
        return;
      }
      
      // 如果是学生检查，需要验证缓存中的记录对应的任务是否已完成
      if (this.data.inspectionInfo.isStudentInspector && this.data.inspectionInfo.studentId) {
        // 检查缓存中的寝室号对应的任务是否已完成
        const dormitoryNumbers = cachedInspections.map(item => item.dormitoryNumber).filter(Boolean);
        
        if (dormitoryNumbers.length > 0) {
          try {
            // 查询这些寝室的任务状态
            const userInfo = app.globalData.userInfo || wx.getStorageSync('userInfo');
            const studentId = userInfo?.id || userInfo?._id || userInfo?.userId;
            
            if (studentId) {
              const { callPageData } = require('../../../utils/page-data');
              const tasks = [];
              for (let offset = 0; offset < dormitoryNumbers.length; offset += 50) {
                const taskData = await callPageData('studentTaskStatus', {
                  dormitoryNumbers: dormitoryNumbers.slice(offset, offset + 50)
                });
                tasks.push.apply(tasks, taskData.tasks || []);
              }
              
              if (tasks.length === 0) {
                // 没有找到任务，可能是旧缓存，不恢复
                console.log('📝 没有找到对应的任务，不恢复缓存');
                wx.removeStorageSync(cacheKey);
                const listCacheKey = cacheKey.replace('inspection_cache', 'dormitory_list');
                wx.removeStorageSync(listCacheKey);
                return;
              }
              
              // 检查是否有未完成的任务
              const hasUncompletedTasks = tasks.some(task => 
                task.status === 'assigned' || task.status === 'overdue'
              );
              
              if (!hasUncompletedTasks) {
                // 所有任务都已完成，不恢复缓存
                console.log('📝 所有任务都已完成，不恢复缓存');
                // 清理已完成的缓存
                wx.removeStorageSync(cacheKey);
                const listCacheKey = cacheKey.replace('inspection_cache', 'dormitory_list');
                wx.removeStorageSync(listCacheKey);
                return;
              }
              
              // 有未完成的任务，只恢复未完成任务的缓存记录
              const uncompletedDormNumbers = tasks
                .filter(task => task.status === 'assigned' || task.status === 'overdue')
                .map(task => task.dormitoryNumber);
              
              const validCachedInspections = cachedInspections.filter(item => 
                uncompletedDormNumbers.includes(item.dormitoryNumber)
              );
              
              if (validCachedInspections.length > 0) {
                console.log('🔄 恢复未完成任务的缓存记录:', validCachedInspections.length, '条');
                this.setData({
                  cachedInspections: validCachedInspections
                });
                
                wx.showToast({
                  title: `已恢复 ${validCachedInspections.length} 条记录`,
                  icon: 'success',
                  duration: 2000
                });
              } else {
                console.log('📝 没有未完成任务的缓存记录');
              }
              return;
            }
          } catch (error) {
            console.error('❌ 检查任务状态失败:', error);
            // 如果检查失败，为了安全起见，不恢复缓存
            return;
          }
        }
      }
      
      // 教师检查或检查失败时，直接恢复缓存（教师检查通常不需要验证任务状态）
      console.log('🔄 恢复本地缓存的检查记录:', cachedInspections.length, '条');
      this.setData({
        cachedInspections: cachedInspections
      });
      
      wx.showToast({
        title: `已恢复 ${cachedInspections.length} 条记录`,
        icon: 'success',
        duration: 2000
      });
    } catch (error) {
      console.error('❌ 恢复本地缓存失败:', error);
    }
  },

  // 初始化检查数据
  async initInspectionData() {
    try {
      this.setData({ loading: true });
      
      // 根据检查范围获取寝室列表
      const dormitoryList = await this.getDormitoryList();
      
      if (dormitoryList.length > 0) {
        // 如果有指定的寝室号，尝试找到匹配的寝室
        let targetDormitory = dormitoryList[0];
        let targetIndex = 0;
        
        if (this.data.inspectionInfo.dormitoryNumber) {
          const targetNumber = this.data.inspectionInfo.dormitoryNumber;
          const matchedIndex = dormitoryList.findIndex(dorm => 
            dorm.dormitoryNumber === targetNumber
          );
          
          if (matchedIndex !== -1) {
            targetDormitory = dormitoryList[matchedIndex];
            targetIndex = matchedIndex;
            console.log('🎯 找到匹配的寝室:', targetNumber, '索引:', matchedIndex);
          } else {
            console.log('⚠️ 未找到匹配的寝室:', targetNumber, '使用第一个寝室');
          }
        }
        
        this.setData({
          dormitoryList,
          currentDormitory: targetDormitory,
          currentIndex: targetIndex
        });
        
        // 加载当前寝室信息
        this.loadCurrentDormitory();
      }
      
      this.setData({ loading: false });
    } catch (error) {
      console.error('初始化检查数据失败:', error);
      this.setData({ loading: false });
      wx.showToast({
        title: '初始化失败',
        icon: 'error'
      });
    }
  },

  // 获取寝室列表
  async getDormitoryList() {
    const { scope, dormitoryNumber, floor, building, onlyResponsible, selectedDormitories, isStudentInspector, studentId, teacherId } = this.data.inspectionInfo;
    
    // 获取当前用户信息
    const userInfo = app.globalData.userInfo || wx.getStorageSync('userInfo');
    if (!userInfo) {
      wx.showToast({
        title: '请先登录',
        icon: 'error'
      });
      return [];
    }
    
    // 如果是学生检查，使用传入的teacherId，否则使用当前用户的ID
    let currentTeacherId;
    if (isStudentInspector) {
      currentTeacherId = teacherId;
    } else {
      // 优先使用 userId 或 _id，避免使用十位纯数字的teacherId
      currentTeacherId = userInfo.userId || userInfo._id || userInfo.id;
    }
    
    if (!currentTeacherId) {
      wx.showToast({
        title: '获取教师信息失败',
        icon: 'error'
      });
      return [];
    }
    
    try {
      const result = await wx.cloud.callFunction({
        name: 'getDormitoryList',
        data: {
          counselorId: currentTeacherId, // 使用正确的教师ID
          scope,
          dormitoryNumber,
          floor,
          building,
          onlyResponsible,
          selectedDormitories,
          isStudentInspector,
          studentId
        }
      });
      
      if (result.result && result.result.success) {
        const dormitories = result.result.data.dormitories || [];
        // 转换数据格式以适配检查页面的需求
        const formattedDormitories = dormitories.map(dorm => {
          // 提取学生姓名数组
          let studentNames = [];
          if (dorm.studentsDetail && Array.isArray(dorm.studentsDetail)) {
            studentNames = dorm.studentsDetail.map(student => student.name).filter(name => name);
          } else if (dorm.students && typeof dorm.students === 'string') {
            // 如果students是字符串，分割成数组
            studentNames = dorm.students.split('、').filter(name => name && name !== '暂无学生');
          }
          
          return {
            ...dorm,
            dormitoryNumber: dorm.number || dorm.dormitoryNumber,
            studentNames: studentNames,
            studentCount: studentNames.length,
            building: dorm.building || '未知楼栋',
            floor: dorm.floor || '未知楼层',
            tags: dorm.tags || [] // 确保标签数据正确传递
          };
        });
        
        return formattedDormitories;
      } else {
        wx.showToast({
          title: '获取寝室列表失败',
          icon: 'error'
        });
        return [];
      }
    } catch (error) {
      console.error('获取寝室列表失败:', error);
      wx.showToast({
        title: '获取寝室列表失败',
        icon: 'error'
      });
      return [];
    }
  },

  // 加载寝室标签信息
  async loadDormitoryTags(dormitoryNumber) {
    try {
      console.log('🔍 开始加载寝室标签信息，dormitoryNumber:', dormitoryNumber);
      
      const result = await wx.cloud.callFunction({
        name: 'getDormitoryTags',
        data: {
          dormitoryNumbers: [dormitoryNumber]
        }
      });
      
      if (result.result && result.result.success) {
        const dormitoryTagsMap = result.result.data;
        const dormitoryTags = dormitoryTagsMap[dormitoryNumber] || [];
        
        console.log('✅ 寝室标签获取成功:', dormitoryTags);
        
        // 去重处理：根据标签名称去重
        const uniqueTags = [];
        const tagNames = new Set();
        dormitoryTags.forEach(tag => {
          if (tag && tag.name && !tagNames.has(tag.name)) {
            tagNames.add(tag.name);
            uniqueTags.push(tag);
          }
        });
        
        console.log('✅ 去重后的标签:', uniqueTags);
        
        // 更新当前寝室数据中的标签信息
        this.setData({
          'currentDormitory.dormitoryTags': uniqueTags
        });
      } else {
        console.error('❌ 寝室标签获取失败:', result.result);
      }
    } catch (error) {
      console.error('❌ 寝室标签云函数调用失败:', error);
    }
  },

  // 加载当前寝室信息
  async loadCurrentDormitory() {
    const currentDormitory = this.data.currentDormitory;
    if (!currentDormitory) return;
    
    // 加载寝室标签信息
    await this.loadDormitoryTags(currentDormitory.dormitoryNumber);
    
    // 获取检查员信息
    const userInfo = app.globalData.userInfo || wx.getStorageSync('userInfo');
    let inspectorName = '老师';
    
    if (this.data.inspectionInfo.isStudentInspector) {
      // 学生检查模式，使用学生姓名
      inspectorName = userInfo.name || userInfo.realName || '学生';
    } else {
      // 教师检查模式，使用教师姓名
      inspectorName = userInfo.realName || userInfo.name || '老师';
    }
    
    // 检查是否有缓存的检查记录
    const cachedInspections = this.data.cachedInspections;
    const cachedInspection = cachedInspections.find(cached => 
      cached.dormitoryNumber === currentDormitory.dormitoryNumber
    );
    
    let inspectionForm;
    
    if (cachedInspection) {
      // 如果有缓存记录，使用缓存的数据
      console.log('🔄 恢复缓存的检查记录:', currentDormitory.dormitoryNumber);
      inspectionForm = {
        dormitoryNumber: currentDormitory.dormitoryNumber,
        studentNames: currentDormitory.studentNames,
        totalScore: 0,
        overallNotes: cachedInspection.overallNotes || '',
        photos: cachedInspection.photos || [],
        issues: cachedInspection.issues || [],
        inspectionTime: cachedInspection.inspectionTime || new Date().toISOString(),
        inspector: inspectorName,
        deadline: cachedInspection.deadline || ''
      };
    } else {
      // 没有缓存记录，使用默认表单
      console.log('📝 使用默认表单:', currentDormitory.dormitoryNumber);
      inspectionForm = {
        dormitoryNumber: currentDormitory.dormitoryNumber,
        studentNames: currentDormitory.studentNames,
        totalScore: 0,
        overallNotes: '',
        photos: [],
        issues: [],
        inspectionTime: new Date().toISOString(),
        inspector: inspectorName,
        deadline: ''
      };
    }
    
    this.setData({ 
      inspectionForm,
      problemMode: (inspectionForm.issues && inspectionForm.issues.length > 0) ? 'found' : 'none',
      progress: Math.round((this.data.currentIndex / this.data.dormitoryList.length) * 100)
    });
    this.updateScorePreview();
    
    // 同步更新uploadFiles
    this.syncUploadFiles();
  },

  // 评分相关逻辑已移除：不再响应评分变化


  // 总体备注
  onOverallNotesChange(e) {
    this.setData({
      'inspectionForm.overallNotes': e.detail.value
    });
  },

  // 整改截止日期变化
  onDeadlineChange(e) {
    const selectedDate = e.detail.value;
    this.setData({
      'inspectionForm.deadline': selectedDate
    });
    console.log('选择的整改截止日期:', selectedDate);
  },

  // 格式化日期为 YYYY-MM-DD 格式
  formatDate(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  },

  async loadIssueRules() {
    const mod = readSchoolConfigModule();
    if (!mod || typeof mod.loadSchoolConfig !== 'function') {
      this.useIssueRules(interpretSchoolConfig(null, { code: 'CONFIG_READ_FAILED' }, null));
      return;
    }
    let defaults = null;
    try {
      defaults = typeof mod.defaultConfig === 'function' ? mod.defaultConfig() : null;
    } catch (error) {
      defaults = null;
    }
    try {
      const data = await mod.loadSchoolConfig();
      this.useIssueRules(interpretSchoolConfig(data, null, defaults));
    } catch (error) {
      this.useIssueRules(interpretSchoolConfig(null, error || { code: 'CONFIG_READ_FAILED' }, defaults));
    }
  },

  useIssueRules(rule) {
    this._issueCatalog = rule.types || [];
    const issues = (this.data.inspectionForm && this.data.inspectionForm.issues) || [];
    const stored = {
      status: rule.status,
      code: rule.code,
      text: rule.text,
      scoringEnabled: rule.scoringEnabled === true,
      version: rule.version,
      sendVersion: rule.sendVersion === true,
      allowSubmit: rule.allowSubmit !== false,
      types: this._issueCatalog
    };
    this.setData({
      issueRule: stored,
      issueTypes: withSelection(this._issueCatalog, issues),
      scoringEnabled: stored.scoringEnabled,
      scorePreview: previewInspectionScore(stored, issues)
    });
  },

  updateScorePreview() {
    const rule = this.data.issueRule || {};
    const types = this._issueCatalog || rule.types || [];
    const issues = (this.data.inspectionForm && this.data.inspectionForm.issues) || [];
    this.setData({
      issueTypes: withSelection(types, issues),
      scoringEnabled: rule.scoringEnabled === true,
      scorePreview: previewInspectionScore({ ...rule, types }, issues)
    });
  },

  // 切换问题模式（没有问题 / 发现问题）
  onProblemModeChange(e) {
    const mode = e.detail.value;
    if (mode === 'none') {
      this.setData({
        problemMode: 'none',
        'inspectionForm.issues': []
      });
    } else {
      this.setData({ problemMode: 'found' });
    }
    this.updateScorePreview();
  },

  // 添加问题
  addIssue(e) {
    const issueType = e.currentTarget.dataset.issue;
    if (!issueType || !issueType.id) return;
    const issues = [...this.data.inspectionForm.issues];
    if (!issues.find(issue => issue.id === issueType.id)) {
      const next = {
        id: issueType.id,
        name: issueType.name,
        category: issueType.category,
        severity: issueType.severity,
        description: ''
      };
      if (this.data.issueRule && this.data.issueRule.sendVersion && Number.isInteger(this.data.issueRule.version)) {
        next.ruleVersion = this.data.issueRule.version;
      }
      issues.push(next);
      this.setData({
        'inspectionForm.issues': issues,
        problemMode: 'found'
      });
      this.updateScorePreview();
      this.checkAndSuggestTags(issues);
    }
  },

  // 检查并建议添加预警标记
  checkAndSuggestTags(issues) {
    const suggestedTags = [];
    const currentTags = this.data.currentDormitory && this.data.currentDormitory.dormitoryTags;
    
    issues.forEach(issue => {
      const tagName = this.data.issueToTagMap[issue.id];
      if (!tagName) return;
      const hasTag = Array.isArray(currentTags) && currentTags.some(tag => tag.name === tagName);
      if (!hasTag) {
        suggestedTags.push({
          issueId: issue.id,
          issueName: issue.name,
          tagName: tagName
        });
      }
    });
    
    if (suggestedTags.length > 0) {
      this.setData({
        suggestedTags: suggestedTags,
        showTagSuggestionDialog: true
      });
    }
  },

  // 确认添加标记
  confirmAddTags() {
    const suggestedTags = this.data.suggestedTags;
    if (suggestedTags.length === 0) return;
    
    // 调用云函数添加标记
    this.addDormitoryTags(suggestedTags);
  },

  // 取消添加标记
  cancelAddTags() {
    this.setData({
      showTagSuggestionDialog: false,
      suggestedTags: []
    });
  },

  // 添加寝室标记
  async addDormitoryTags(suggestedTags) {
    try {
      wx.showLoading({ title: '正在添加标记...' });
      
      const dormitoryNumber = this.data.currentDormitory.dormitoryNumber;
      const tags = suggestedTags.map(item => ({
        name: item.tagName,
        type: 'warning',
        description: `基于检查问题"${item.issueName}"自动添加`
      }));
      
      // 获取当前用户信息
      const userInfo = app.globalData.userInfo || wx.getStorageSync('userInfo');
      let teacherId;
      
      if (this.data.inspectionInfo.isStudentInspector) {
        teacherId = this.data.inspectionInfo.teacherId;
      } else {
        teacherId = userInfo.userId || userInfo.id || userInfo._id;
      }
      
      const result = await wx.cloud.callFunction({
        name: 'addDormitoryTag',
        data: {
          dormitoryNumber: dormitoryNumber,
          selectedTags: tags,
          description: `基于检查问题自动添加的预警标记`,
          teacherId: teacherId
        }
      });
      
      wx.hideLoading();
      
      if (result.result && result.result.success) {
        wx.showToast({
          title: '标记添加成功',
          icon: 'success'
        });
        
        // 更新当前寝室的标签信息
        await this.loadDormitoryTags(dormitoryNumber);
      } else {
        wx.showToast({
          title: result.result.message || '添加标记失败',
          icon: 'error'
        });
      }
    } catch (error) {
      wx.hideLoading();
      console.error('添加寝室标记失败:', error);
      wx.showToast({
        title: '添加标记失败',
        icon: 'error'
      });
    } finally {
      this.setData({
        showTagSuggestionDialog: false,
        suggestedTags: []
      });
    }
  },

  // 标记建议弹窗可见性变化
  onTagSuggestionDialogChange(e) {
    if (!e.detail.visible) {
      this.setData({
        showTagSuggestionDialog: false,
        suggestedTags: []
      });
    }
  },


  // 移除问题
  removeIssue(e) {
    const issueId = e.currentTarget.dataset.issueId;
    const issues = this.data.inspectionForm.issues.filter(issue => issue.id !== issueId);
    const newMode = issues.length > 0 ? 'found' : 'none';
    this.setData({
      'inspectionForm.issues': issues,
      problemMode: newMode
    });
    this.updateScorePreview();
  },

  // 拍照功能（已废弃，现在使用 TDesign Upload 组件的内置功能）
  // takePhoto() 方法已移除，照片选择和上传逻辑已整合到 handleUploadAdd 中

  // 删除照片
  deletePhoto(e) {
    const index = e.currentTarget.dataset.index;
    const photos = [...this.data.inspectionForm.photos];
    photos.splice(index, 1);
    this.setData({
      'inspectionForm.photos': photos
    });
    // 同步更新uploadFiles
    this.syncUploadFiles();
  },

  // TDesign Upload组件事件处理
  async handleUploadAdd(e) {
    // 防止重复触发
    if (this.data.isUploading) {
      console.log('⚠️ handleUploadAdd: 正在上传中，忽略');
      return;
    }
    
    const files = e.detail.files;
    if (!files || files.length === 0) {
      console.log('⚠️ 没有选择文件');
      return;
    }
    
    this.setData({ isUploading: true });
    wx.showLoading({ title: '上传中...' });
    
    try {
      // 上传照片到云存储
      const uploadPromises = files.map((file, index) => {
        return new Promise((resolve, reject) => {
          const cloudPath = `inspection-photos/${Date.now()}-${Math.floor(Math.random() * 1000000)}-${index}.jpg`;
          
          wx.cloud.uploadFile({
            cloudPath,
            filePath: file.url, // TDesign 组件返回的临时路径
            success: uploadResult => {
              // 获取永久访问链接
              wx.cloud.getTempFileURL({
                fileList: [uploadResult.fileID],
                success: urlResult => {
                  const fileURL = urlResult.fileList[0].tempFileURL || uploadResult.fileID;
                  resolve({
                    url: fileURL,
                    fileID: uploadResult.fileID,
                    tempFilePath: file.url,
                    size: file.size || 0,
                    description: '检查照片'
                  });
                },
                fail: urlError => {
                  console.error('获取文件URL失败:', urlError);
                  resolve({
                    url: uploadResult.fileID,
                    fileID: uploadResult.fileID,
                    tempFilePath: file.url,
                    size: file.size || 0,
                    description: '检查照片'
                  });
                }
              });
            },
            fail: uploadError => {
              console.error('上传照片失败:', uploadError);
              reject(uploadError);
            }
          });
        });
      });

      const uploadedPhotos = await Promise.all(uploadPromises);
      const photos = [...this.data.inspectionForm.photos, ...uploadedPhotos];
      
      this.setData({
        'inspectionForm.photos': photos
      }, () => {
        this.syncUploadFiles();
        this.setData({ isUploading: false });
      });
      
      wx.hideLoading();
    } catch (err) {
      wx.hideLoading();
      this.setData({ isUploading: false });
      console.error('📷 上传照片失败:', err);
      wx.showToast({
        title: '上传失败',
        icon: 'error'
      });
    }
  },

  handleUploadRemove(e) {
    const { index } = e.detail;
    const photos = [...this.data.inspectionForm.photos];
    photos.splice(index, 1);
    this.setData({
      'inspectionForm.photos': photos
    });
    this.syncUploadFiles();
  },

  handleUploadClick(e) {
    const { index } = e.detail;
    this.previewPhoto({ currentTarget: { dataset: { index } } });
  },

  // 同步inspectionForm.photos到uploadFiles
  syncUploadFiles() {
    const uploadFiles = this.data.inspectionForm.photos.map((photo, index) => ({
      url: photo.url,
      name: `照片${index + 1}`,
      type: 'image'
    }));
    this.setData({ uploadFiles });
  },

  // 预览照片
  previewPhoto(e) {
    const index = e.currentTarget.dataset.index;
    const photos = this.data.inspectionForm.photos;
    
    
    // 检查数据有效性
    if (!photos || photos.length === 0) {
      wx.showToast({
        title: '暂无照片可预览',
        icon: 'none'
      });
      return;
    }
    
    // 构造URL数组，处理可能的无效数据
    const urls = photos.map(photo => {
      if (typeof photo === 'string') {
        // 如果photo本身就是URL字符串
        return photo;
      } else if (photo && photo.url) {
        // 如果photo是对象且有url属性
        return photo.url;
      } else if (photo && photo.fileID) {
        // 如果photo是对象且有fileID属性（云存储文件ID）
        return photo.fileID;
      }
      return null;
    }).filter(url => url); // 过滤掉null值
    
    
    if (urls.length === 0) {
      wx.showToast({
        title: '暂无有效照片',
        icon: 'none'
      });
      return;
    }
    
    // 确保索引有效
    const validIndex = Math.max(0, Math.min(index, urls.length - 1));
    const currentUrl = urls[validIndex];
    
    
    wx.previewImage({
      current: currentUrl,
      urls: urls,
      success: () => {
        console.log('图片预览成功');
      },
      fail: (err) => {
        console.error('图片预览失败', err);
        wx.showToast({
          title: '图片预览失败',
          icon: 'none'
        });
      }
    });
  },

  // 图片加载错误处理
  onImageError(e) {
    console.error('图片加载失败', e);
    const index = e.currentTarget.dataset.index;
    wx.showToast({
      title: `第${index + 1}张图片加载失败`,
      icon: 'none'
    });
  },

  // 评分详情展示已移除

  // 下一个寝室
  nextDormitory() {
    if (this.data.currentIndex < this.data.dormitoryList.length - 1) {
      const nextIndex = this.data.currentIndex + 1;
      this.setData({
        currentIndex: nextIndex,
        currentDormitory: this.data.dormitoryList[nextIndex]
      });
      this.loadCurrentDormitory();
    }
  },

  // 上一个寝室
  prevDormitory() {
    if (this.data.currentIndex > 0) {
      const prevIndex = this.data.currentIndex - 1;
      this.setData({
        currentIndex: prevIndex,
        currentDormitory: this.data.dormitoryList[prevIndex]
      });
      this.loadCurrentDormitory();
    }
  },

  // 保存当前寝室检查结果到本地缓存
  async saveCurrentInspection() {
    const form = this.data.inspectionForm;
    
    // 表单验证：不再要求评分，若存在问题标签或备注/照片即可保存

    try {
      const rule = this.data.issueRule || {};
      const catalog = this._issueCatalog || rule.types || [];
      const preview = previewInspectionScore({ ...rule, types: catalog }, form.issues);
      if (rule.allowSubmit === false || preview.blocked) {
        wx.showToast({
          title: preview.message || rule.text || '当前不能提交',
          icon: 'none'
        });
        return false;
      }
      const currentUserId = app.globalData.userInfo?.id || app.globalData.userInfo?._id || app.globalData.userInfo?.userId;
      const checkItems = Array.isArray(form.checkItems)
        ? form.checkItems.filter((item) => !item || item.id !== '__rule_version__')
        : [];
      const issues = (form.issues || []).map((issue) => ({
        id: issue.id,
        name: issue.name,
        category: issue.category,
        severity: issue.severity,
        description: issue.description || ''
      }));
      const inspectionData = {
        checkItems,
        issues,
        photos: form.photos || [],
        overallNotes: form.overallNotes || '',
        status: form.status || 'completed',
        buildingName: this.data.currentDormitory.buildingName || this.data.currentDormitory.building,
        dormitoryNumber: this.data.currentDormitory.dormitoryNumber,
        studentNames: this.data.currentDormitory.studentNames || [],
        totalScore: rule.scoringEnabled ? preview.totalScore : (form.totalScore || 0),
        ruleVersion: rule.sendVersion && Number.isSafeInteger(rule.version) && rule.version >= 0 ? rule.version : undefined,
        // 添加整改截止时间
        deadline: form.deadline || null,
        // 添加检查员信息 - 统一使用用户ID
        teacherId: this.data.inspectionInfo.isStudentInspector ? this.data.inspectionInfo.teacherId : currentUserId,
        employeeId: this.data.inspectionInfo.isStudentInspector ? this.data.inspectionInfo.teacherId : currentUserId,
        inspectorId: this.data.inspectionInfo.isStudentInspector ? this.data.inspectionInfo.studentId : currentUserId,
        inspector: app.globalData.userInfo?.name || app.globalData.userInfo?.realName || '系统',
        inspectorPhone: app.globalData.userInfo?.phone || '',
        isStudentInspector: this.data.inspectionInfo.isStudentInspector,
        studentInspectorId: this.data.inspectionInfo.isStudentInspector ? this.data.inspectionInfo.studentId : null,
        // 添加时间戳
        cachedAt: new Date().toISOString()
      };
      
      // 获取当前缓存的检查记录
      const cachedInspections = [...this.data.cachedInspections];
      
      // 检查是否已经存在该寝室的缓存记录，如果存在则更新，否则添加
      const existingIndex = cachedInspections.findIndex(cached => 
        cached.dormitoryNumber === inspectionData.dormitoryNumber
      );
      
      if (existingIndex >= 0) {
        // 更新现有记录
        cachedInspections[existingIndex] = inspectionData;
        console.log('🔄 更新现有缓存记录:', inspectionData.dormitoryNumber);
      } else {
        // 添加新记录
        cachedInspections.push(inspectionData);
        console.log('➕ 添加新缓存记录:', inspectionData.dormitoryNumber);
      }
      
      // 更新页面数据
      this.setData({
        cachedInspections: cachedInspections
      });
      
      // 保存到本地存储（使用唯一的缓存key）
      const cacheKey = this.getCacheKey();
      wx.setStorageSync(cacheKey, cachedInspections);
      
      // 保存缓存key到data中，供后续使用
      if (!this.data.cacheKey) {
        this.setData({ cacheKey });
      }
      
      console.log('✅ 检查记录已保存到本地缓存，当前缓存数量:', cachedInspections.length);
      return true;
      
    } catch (error) {
      console.error('❌ 保存检查结果到缓存失败:', error);
      wx.showToast({
        title: '保存失败',
        icon: 'error'
      });
      return false;
    }
  },

  // 完成检查 - 批量提交所有缓存的检查记录
  async completeInspection(alreadySaved = false) {
    console.log('🎯 开始完成检查流程...');
    
    // 如果还没有保存，则保存当前寝室检查结果到缓存
    if (!alreadySaved) {
      console.log('📝 需要先保存当前检查记录到缓存...');
      const saved = await this.saveCurrentInspection();
      if (!saved) {
        console.log('❌ 缓存保存失败，无法完成检查');
        return;
      }
      console.log('✅ 当前检查记录已缓存');
    } else {
      console.log('✅ 当前检查记录已缓存，直接进入完成流程');
    }
    
    // 🔥 多寝室模式：跳转到结果页面
    if (this.data.dormitoryList.length > 1) {
      console.log('🎯 多寝室模式，跳转到结果页面');
      this.goToResultPage();
      return;
    }
    
    // 检查是否有缓存的检查记录
    const cachedInspections = this.data.cachedInspections;
    if (cachedInspections.length === 0) {
      wx.showToast({
        title: '没有检查记录',
        icon: 'error'
      });
      return;
    }
    
    // 照片必填整体校验：所有缓存记录都需至少1张照片
    const noPhotoDorms = cachedInspections
      .filter(item => !item.photos || item.photos.length === 0)
      .map(item => item.dormitoryNumber);
    if (noPhotoDorms.length > 0) {
      wx.showModal({
        title: '缺少检查照片',
        content: `以下寝室未上传检查照片：${noPhotoDorms.join('、')}`,
        showCancel: false
      });
      return;
    }
    
    // 显示完成检查的模态框
    wx.showModal({
      title: '完成检查',
      content: `已完成 ${cachedInspections.length} 个寝室的检查，是否提交所有检查记录？`,
      success: async (res) => {
        if (res.confirm) {
          try {
            wx.showLoading({ title: '提交中...' });
            
            // 批量提交所有缓存的检查记录
            const submitPromises = cachedInspections.map(async (inspectionData, index) => {
              console.log(`📤 提交第 ${index + 1} 个检查记录:`, inspectionData.dormitoryNumber);
              
              // 获取用户ID - 优先使用id和_id，避免使用十位纯数字的teacherId
              const currentUserId = app.globalData.userInfo?.id || app.globalData.userInfo?._id || app.globalData.userInfo?.userId;
              
              // 直接使用inspectionData中的ID，如果为空则使用当前用户ID
              const finalTeacherId = inspectionData.teacherId || currentUserId;
              const finalEmployeeId = inspectionData.employeeId || currentUserId;
              const finalInspectorId = inspectionData.inspectorId || currentUserId;
              
              const result = await wx.cloud.callFunction({
                name: 'saveInspectionResult',
                data: {
                  inspectionData: inspectionData,
                  // 统一传递用户ID作为教师标识
                  teacherId: finalTeacherId,
                  employeeId: finalEmployeeId,
                  inspectorId: finalInspectorId,
                  isStudentInspector: inspectionData.isStudentInspector
                }
              });
              
              if (result.result && result.result.success) {
                console.log(`✅ 第 ${index + 1} 个检查记录提交成功:`, inspectionData.dormitoryNumber);
                return { success: true, dormitoryNumber: inspectionData.dormitoryNumber };
              } else {
                console.error(`❌ 第 ${index + 1} 个检查记录提交失败:`, inspectionData.dormitoryNumber, result.result);
                return { success: false, dormitoryNumber: inspectionData.dormitoryNumber, error: result.result?.message };
              }
            });
            
            // 等待所有提交完成
            const results = await Promise.all(submitPromises);
            
            // 统计提交结果
            const successCount = results.filter(r => r.success).length;
            const failCount = results.filter(r => !r.success).length;
            
            console.log('📊 批量提交结果:', { successCount, failCount });
            
            if (failCount > 0) {
              // 有失败的记录
              const failedDormitories = results.filter(r => !r.success).map(r => r.dormitoryNumber);
              console.error('❌ 部分检查记录提交失败:', failedDormitories);
              
              wx.hideLoading();
              wx.showModal({
                title: '提交结果',
                content: `成功提交 ${successCount} 个，失败 ${failCount} 个。失败的寝室：${failedDormitories.join('、')}`,
                showCancel: false,
                success: () => {
                  // 即使部分失败，也清理缓存并跳转
                  this.clearCacheAndNavigate();
                }
              });
            } else {
              // 全部成功
              console.log('✅ 所有检查记录提交成功');
              
              wx.hideLoading();
              
              // 根据用户角色显示不同提示
              const toastTitle = this.data.inspectionInfo.isStudentInspector ? '你已完成查寝任务' : '检查完成';
              wx.showToast({
                title: toastTitle,
                icon: 'success',
                duration: 1500
              });
              
              // 清理缓存并跳转
              setTimeout(() => {
                this.clearCacheAndNavigate();
              }, 1500);
            }
            
          } catch (error) {
            wx.hideLoading();
            console.error('❌ 批量提交检查记录失败:', error);
            wx.showToast({
              title: '提交失败',
              icon: 'error'
            });
          }
        }
      }
    });
  },

  // 清理缓存并跳转页面
  clearCacheAndNavigate() {
    try {
      // 清理本地缓存
      const cacheKey = this.data.cacheKey || this.getCacheKey();
      if (cacheKey) {
        wx.removeStorageSync(cacheKey);
        const listCacheKey = cacheKey.replace('inspection_cache', 'dormitory_list');
        wx.removeStorageSync(listCacheKey);
        console.log('🗑️ 已清理本地缓存:', cacheKey);
      }
      
      // 跳转页面
      if (this.data.inspectionInfo.isStudentInspector) {
        // 学生检查完成后跳转到学生上报页面（刷新页面）
        wx.reLaunch({
          url: '/pages/student/report-menu/report-menu'
        });
      } else {
        // 教师检查完成后跳转到教师检查页面
        wx.reLaunch({
          url: '/pages/teacher/inspection/inspection'
        });
      }
    } catch (error) {
      console.error('❌ 清理缓存失败:', error);
      // 即使清理失败也跳转
      if (this.data.inspectionInfo.isStudentInspector) {
        wx.reLaunch({
          url: '/pages/student/report-menu/report-menu'
        });
      } else {
        wx.reLaunch({
          url: '/pages/teacher/inspection/inspection'
        });
      }
    }
  },

  // 继续下一个寝室
  async continueNext() {
    console.log('🚀 开始保存当前寝室检查结果到本地缓存...');
    // 保存当前寝室检查结果到本地缓存
    // 提交校验：必须选择"没有问题"或在"发现问题"模式下选择了至少一个问题标签
    const { problemMode, inspectionForm } = this.data;
    if (!(problemMode === 'none' || (problemMode === 'found' && (inspectionForm.issues || []).length > 0))) {
      wx.showToast({
        title: '请选择"没有问题"或添加问题标签',
        icon: 'none'
      });
      return;
    }
    
    // 💡 移除照片必填校验，允许先保存后补充

    const saved = await this.saveCurrentInspection();
    console.log('💾 缓存保存结果:', saved);
    
    if (!saved) {
      console.log('❌ 缓存保存失败，停止继续操作');
      return;
    }
    
    console.log('✅ 缓存保存成功，继续后续操作');

    if (this.data.inspectionInfo.scope !== 'single' && this.data.currentIndex < this.data.dormitoryList.length - 1) {
      wx.showToast({
        title: '已暂存',
        icon: 'success'
      });
      this.nextDormitory();
    } else {
      // 最后一个寝室，完成检查（已经缓存过了）
      if (this.data.inspectionInfo.scope === 'single') {
        // 单个查寝：直接提交并跳转到详情页
        this.completeSingleInspection();
      } else {
        // 批量查寝：完成检查
        this.completeInspection(true);
      }
    }
  },

  // 完成单个查寝 - 直接提交并跳转到详情页
  async completeSingleInspection() {
    console.log('🎯 开始完成单个查寝流程...');
    
    const cachedInspections = this.data.cachedInspections;
    if (cachedInspections.length === 0) {
      wx.showToast({
        title: '没有检查记录',
        icon: 'error'
      });
      return;
    }
    
    try {
      wx.showLoading({ title: '提交中...' });
      
      // 提交单个检查记录
      const inspectionData = cachedInspections[0];
      // 单个记录照片必填校验
      if (!inspectionData.photos || inspectionData.photos.length === 0) {
        wx.hideLoading();
        wx.showToast({
          title: '请至少上传1张检查照片',
          icon: 'none'
        });
        return;
      }
      
      // 获取用户ID
      const currentUserId = app.globalData.userInfo?.id || app.globalData.userInfo?._id || app.globalData.userInfo?.userId;
      
      const finalTeacherId = inspectionData.teacherId || currentUserId;
      const finalEmployeeId = inspectionData.employeeId || currentUserId;
      const finalInspectorId = inspectionData.inspectorId || currentUserId;
      
      const result = await wx.cloud.callFunction({
        name: 'saveInspectionResult',
        data: {
          inspectionData: inspectionData,
          teacherId: finalTeacherId,
          employeeId: finalEmployeeId,
          inspectorId: finalInspectorId,
          isStudentInspector: inspectionData.isStudentInspector
        }
      });
      
      wx.hideLoading();
      
      if (result.result && result.result.success) {
        console.log('✅ 单个检查记录提交成功:', inspectionData.dormitoryNumber);
        
        // 清理缓存
        this.clearCache();
        
        // 跳转到检查详情页面
        const inspectionId = result.result.data?.inspectionId || result.result.data?._id;
        if (inspectionId) {
          // 判断是学生还是教师
          if (this.data.inspectionInfo.isStudentInspector) {
            // 学生辅助查寝完成：显示提示并跳转到学生上报页面
            wx.showToast({
              title: '你已完成查寝任务',
              icon: 'success',
              duration: 1500
            });
            
            setTimeout(() => {
              // 跳转到学生上报页面（使用 reLaunch 刷新页面）
              wx.reLaunch({
                url: '/pages/student/report-menu/report-menu'
              });
            }, 1500);
          } else {
            // 教师检查：显示检查记录详情
            wx.showToast({
              title: '检查完成',
              icon: 'success',
              duration: 1000
            });
            
            setTimeout(() => {
              wx.navigateTo({
                url: `/pages/teacher/inspection-detail/inspection-detail?id=${inspectionId}`
              });
            }, 1000);
          }
        } else {
          console.error('❌ 未获取到检查记录ID');
          wx.showToast({
            title: '提交成功，但无法跳转详情',
            icon: 'none'
          });
          // 跳转回检查页面
          setTimeout(() => {
            wx.navigateBack();
          }, 1500);
        }
      } else {
        console.error('❌ 单个检查记录提交失败:', result.result);
        wx.showToast({
          title: result.result?.message || '提交失败',
          icon: 'error'
        });
      }
      
    } catch (error) {
      wx.hideLoading();
      console.error('❌ 提交单个检查记录失败:', error);
      wx.showToast({
        title: '提交失败',
        icon: 'error'
      });
    }
  },

  // 清理缓存
  clearCache() {
    try {
      const cacheKey = this.data.cacheKey || this.getCacheKey();
      if (cacheKey) {
        wx.removeStorageSync(cacheKey);
        const listCacheKey = cacheKey.replace('inspection_cache', 'dormitory_list');
        wx.removeStorageSync(listCacheKey);
        console.log('🗑️ 已清理本地缓存:', cacheKey);
      }
    } catch (error) {
      console.error('❌ 清理缓存失败:', error);
    }
  },

  // 重置当前寝室
  resetCurrent() {
    wx.showModal({
      title: '重置检查',
      content: '确定要重置当前寝室的检查表单吗？所有已填写的内容将被清空。',
      success: (res) => {
        if (res.confirm) {
          this.resetInspectionForm();
        }
      }
    });
  },

  // 重置检查表单
  resetInspectionForm() {
    const currentDormitory = this.data.dormitoryList[this.data.currentIndex];
    
    // 安全检查
    if (!currentDormitory) {
      wx.showToast({
        title: '寝室信息不存在',
        icon: 'error',
        duration: 1500
      });
      return;
    }

    // 清除当前寝室的缓存记录
    const cachedInspections = this.data.cachedInspections.filter(
      inspection => inspection.dormitoryNumber !== currentDormitory.dormitoryNumber
    );
    this.setData({
      cachedInspections: cachedInspections
    });

    // 更新本地存储
    const cacheKey = `inspection_cache_${this.data.inspectorId}_${this.data.inspectionId}`;
    wx.setStorageSync(cacheKey, cachedInspections);

    // 重新加载当前寝室数据（这会重新初始化表单）
    this.loadCurrentDormitory();

    wx.showToast({
      title: '已重置',
      icon: 'success',
      duration: 1500
    });
  },

  // 退出检查
  exitInspection() {
    wx.showModal({
      title: '退出检查',
      content: '退出后当前进度将丢失，确定要退出吗？',
      success: (res) => {
        if (res.confirm) {
          wx.navigateBack();
        }
      }
    });
  },

  // 显示寝室抽屉
  showDormitoryDrawerHandler() {
    this.updateDormitoryCheckStatus();
    this.setData({ 
      showDormitoryDrawer: true 
    });
  },

  // 抽屉可见性变化
  onDrawerChange(e) {
    this.setData({ 
      showDormitoryDrawer: e.detail.visible 
    });
  },

  // 更新寝室检查状态
  updateDormitoryCheckStatus() {
    const { dormitoryList, cachedInspections } = this.data;
    
    // 创建寝室号到检查记录的映射
    const inspectionMap = {};
    cachedInspections.forEach(item => {
      inspectionMap[item.dormitoryNumber] = item;
    });
    
    // 判断是否已填写：必须至少上传了一张图片
    const updatedList = dormitoryList.map(dorm => {
      const inspection = inspectionMap[dorm.dormitoryNumber];
      const hasPhotos = inspection && inspection.photos && inspection.photos.length > 0;
      
      return {
        ...dorm,
        checked: hasPhotos
      };
    });
    
    this.setData({ 
      dormitoryList: updatedList 
    });
  },

  // 跳转到结果页
  goToResultPage() {
    const { inspectionInfo } = this.data;
    
    // 获取或生成缓存key
    let cacheKey = this.data.cacheKey;
    if (!cacheKey) {
      cacheKey = this.getCacheKey();
      this.setData({ cacheKey });
    }
    
    // 保存寝室列表到缓存，供结果页使用
    const listCacheKey = cacheKey.replace('inspection_cache', 'dormitory_list');
    wx.setStorageSync(listCacheKey, this.data.dormitoryList);
    
    // 关闭抽屉
    this.setData({ 
      showDormitoryDrawer: false 
    });
    
    // 跳转到结果页
    wx.navigateTo({
      url: `/pages/student/inspection-result/inspection-result?cacheKey=${cacheKey}`
    });
  },

  // 从抽屉跳转到指定寝室
  jumpToDormitoryFromDrawer(e) {
    const index = e.currentTarget.dataset.index;
    
    // 先保存当前寝室的检查结果
    this.saveCurrentInspection();
    
    // 关闭抽屉
    this.setData({ 
      showDormitoryDrawer: false 
    });
    
    // 跳转到指定寝室
    this.setData({
      currentIndex: index,
      currentDormitory: this.data.dormitoryList[index]
    });
    
    // 加载该寝室数据
    this.loadCurrentDormitory();
  },

  // 分享
  onShareAppMessage() {
    return {
      title: `寝室检查执行 - ${appName}`,
      path: '/pages/login/login'
    };
  }
});

if (typeof module === 'object' && module.exports) {
  module.exports = {
    builtinIssueTypes,
    interpretSchoolConfig,
    previewInspectionScore
  };
}
