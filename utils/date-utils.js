// 时间处理工具函数

/**
 * 格式化时间为 YYYY/MM/DD HH:mm 格式4小时制，UTC+8时区
 * @param {string|Date} time - 时间字符串或Date对象
 * @returns {string} 格式化后的时间字符串
 */
function formatTimeForDisplay(time) {
  if (!time) return '暂无';
  
  try {
    let date;
    if (typeof time === 'string') {
      // 处理ISO格式时间字符串
      date = new Date(time);
    } else if (time instanceof Date) {
      date = time;
    } else {
      return '时间格式错误';
    }
    
    // 检查日期是否有误
    if (isNaN(date.getTime())) {
      return '时间格式错误';
    }
    
    // 转换为UTC+8时区（北京时间）
    const utc8Date = new Date(date.getTime() + (8 * 60 * 60 * 1000));
    
    // 获取UTC+8时间
    const year = utc8Date.getUTCFullYear();
    const month = String(utc8Date.getUTCMonth() + 1).padStart(2, '0');
    const day = String(utc8Date.getUTCDate()).padStart(2, '0');
    const hours = String(utc8Date.getUTCHours()).padStart(2, '0');
    const minutes = String(utc8Date.getUTCMinutes()).padStart(2, '0');
    
    return `${year}/${month}/${day}`;
  } catch (error) {
    console.error('时间格式化失败', error);
    return '时间格式错误';
  }
}

/**
 * 格式化时间为 YYYY-MM-DD HH:mm:ss 格式
 * @param {string|Date} time - 时间字符串或Date对象
 * @returns {string} 格式化后的时间字符串
 */
function formatTimeForDatabase(time) {
  if (!time) return null;
  
  try {
    let date;
    if (typeof time === 'string') {
      date = new Date(time);
    } else if (time instanceof Date) {
      date = time;
    } else {
      return null;
    }
    
    if (isNaN(date.getTime())) {
      return null;
    }
    
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    const seconds = String(date.getSeconds()).padStart(2, '0');
    
    return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
  } catch (error) {
    console.error('数据库时间格式化失败:', error);
    return null;
  }
}

/**
 * 获取当前时间的ISO字符串（用于数据库存储）
 * @returns {string} ISO格式的时间字符串
 */
function getCurrentTimeISO() {
  return new Date().toISOString();
}

/**
 * 获取当前时间的本地字符串
 * @returns {string} 本地时间字符串
 */
function getCurrentTimeLocal() {
  return formatTimeForDisplay(new Date());
}

/**
 * 解析时间字符串为Date对象
 * @param {string} timeStr - 时间字符串
 * @returns {Date|null} Date对象或null
 */
function parseTimeString(timeStr) {
  if (!timeStr) return null;
  
  try {
    const date = new Date(timeStr);
    if (isNaN(date.getTime())) {
      return null;
    }
    return date;
  } catch (error) {
    console.error('时间解析失败:', error);
    return null;
  }
}

/**
* 计算两个时间之间的差值（分钟）
 * @param {string|Date} time1 - 时间1
 * @param {string|Date} time2 - 时间2
 * @returns {number} 差值（分钟）
 */
function getTimeDifference(time1, time2) {
  try {
    const date1 = parseTimeString(time1);
    const date2 = parseTimeString(time2);
    
    if (!date1 || !date2) {
      return 0;
    }
    
    const diffMs = Math.abs(date2.getTime() - date1.getTime());
    return Math.floor(diffMs / (1000 * 60)); // 转换为分钟
  } catch (error) {
    console.error('时间差值计算失败', error);
    return 0;
  }
}

/**
 * 格式化相对时间（如：刚刚、分钟前、小时前等）
 * @param {string|Date} time - 时间
 * @returns {string} 相对时间字符串
 */
function formatRelativeTime(time) {
  if (!time) return '未知时间';
  
  try {
    const date = parseTimeString(time);
    if (!date) return '时间格式错误';
    
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffMinutes = Math.floor(diffMs / (1000 * 60));
    const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
    
    if (diffMinutes < 1) {
      return '刚刚';
    } else if (diffMinutes < 60) {
      return `${diffMinutes}分钟前`;
    } else if (diffHours < 24) {
      return `${diffHours}小时前`;
    } else if (diffDays < 7) {
      return `${diffDays}天前`;
    } else {
      return formatTimeForDisplay(date);
    }
  } catch (error) {
    console.error('相对时间格式化失败', error);
    return '时间格式错误';
  }
}

module.exports = {
  formatTimeForDisplay,
  formatTimeForDatabase,
  getCurrentTimeISO,
  getCurrentTimeLocal,
  parseTimeString,
  getTimeDifference,
  formatRelativeTime
}; 