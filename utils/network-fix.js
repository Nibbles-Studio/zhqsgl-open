// 网络错误修复工具

/**
 * 处理字体加载失败
 */
function handleFontLoadError() {
  console.warn('TDesign字体加载失败，使用系统字体');
  
  // 添加字体加载失败的样式类
  const pages = getCurrentPages();
  if (pages.length > 0) {
    const currentPage = pages[pages.length - 1];
    if (currentPage.setData) {
      currentPage.setData({
        fontLoadError: true
      });
    }
  }
}

/**
 * 监听网络错误
 */
function setupNetworkErrorHandler() {
  // 监听网络状态变化
  wx.onNetworkStatusChange((res) => {
    if (!res.isConnected) {
      console.warn('网络连接断开');
      wx.showToast({
        title: '网络连接异常',
        icon: 'none',
        duration: 2000
      });
    }
  });
  
  // 处理字体加载错误
  wx.onError((error) => {
    if (error.includes('font') || error.includes('woff')) {
      handleFontLoadError();
    }
  });
}

/**
 * 重试网络请求
 */
function retryNetworkRequest(requestFn, maxRetries = 3) {
  return new Promise((resolve, reject) => {
    let retries = 0;
    
    function attempt() {
      requestFn()
        .then(resolve)
        .catch((error) => {
          retries++;
          if (retries < maxRetries) {
            console.log(`网络请求失败，第${retries}次重试`);
            setTimeout(attempt, 1000 * retries);
          } else {
            reject(error);
          }
        });
    }
    
    attempt();
  });
}

module.exports = {
  handleFontLoadError,
  setupNetworkErrorHandler,
  retryNetworkRequest
};