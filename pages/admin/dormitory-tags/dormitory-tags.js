// 管理端-寝室标记管理页面
const app = getApp();

Page({
  data: {
    tags: [],
    loading: false,
    loadingMore: false,
    hasMore: false,
    currentPage: 1,
    pageSize: 20,
    totalCount: 0,
    
    // 搜索和筛选
    searchKeyword: '',
    currentFilter: 'all',
    
    // 统计信息
    statistics: {
      totalTags: 0,
      warningTags: 0,
      partyTags: 0,
      cadreTags: 0
    },
    
    // 弹窗
    showDetailDialog: false,
    selectedTag: null
  },

  onLoad(options) {
    console.log('寝室标记管理页面加载');
    this.loadTags();
  },

  // 返回上一页
  goBack() {
    wx.navigateBack();
  },

  // 加载标记数据
  async loadTags(reset = true) {
    if (reset) {
      this.setData({
        loading: true,
        currentPage: 1,
        tags: []
      });
    } else {
      this.setData({ loadingMore: true });
    }

    try {
      const { currentPage, pageSize, currentFilter, searchKeyword } = this.data;
      
      const result = await wx.cloud.callFunction({
        name: 'getAllDormitoryTags',
        data: {
          page: currentPage,
          pageSize: pageSize,
          filter: currentFilter,
          keyword: searchKeyword
        }
      });

      console.log('获取标记数据结果:', result);

      if (result.result && result.result.success) {
        const { tags, statistics, totalCount, hasMore } = result.result.data;
        
        // 格式化时间
        const formattedTags = tags.map(tag => ({
          ...tag,
          createTime: tag.createTime ? this.formatTime(tag.createTime) : '',
          updateTime: tag.updateTime ? this.formatTime(tag.updateTime) : ''
        }));

        this.setData({
          tags: reset ? formattedTags : [...this.data.tags, ...formattedTags],
          statistics: statistics || this.data.statistics,
          totalCount: totalCount || 0,
          hasMore: hasMore || false,
          loading: false,
          loadingMore: false
        });
      } else {
        throw new Error(result.result?.message || '加载失败');
      }
    } catch (error) {
      console.error('加载标记数据失败:', error);
      this.setData({
        loading: false,
        loadingMore: false
      });
      wx.showToast({
        title: '加载失败',
        icon: 'error'
      });
    }
  },

  // 加载更多
  loadMoreTags() {
    if (this.data.loadingMore || !this.data.hasMore) return;
    
    this.setData({
      currentPage: this.data.currentPage + 1
    });
    this.loadTags(false);
  },

  // 搜索相关
  onSearchChange(e) {
    this.setData({
      searchKeyword: e.detail.value
    });
  },

  onSearch() {
    this.loadTags(true);
  },

  onSearchClear() {
    this.setData({
      searchKeyword: ''
    });
    this.loadTags(true);
  },

  // 切换筛选（TDesign tabs 组件）
  onTabChange(e) {
    const filter = e.detail.value;
    if (filter === this.data.currentFilter) return;
    
    this.setData({
      currentFilter: filter
    });
    this.loadTags(true);
  },

  // 查看详情
  viewTagDetail(e) {
    const tag = e.currentTarget.dataset.tag;
    this.setData({
      selectedTag: tag,
      showDetailDialog: true
    });
  },

  // 关闭详情弹窗
  closeDetailDialog() {
    this.setData({
      showDetailDialog: false
    });
  },

  onDetailDialogChange(e) {
    if (!e.detail.visible) {
      this.closeDetailDialog();
    }
  },

  // 删除标记
  deleteTag() {
    const { selectedTag } = this.data;
    if (!selectedTag) return;

    wx.showModal({
      title: '确认删除',
      content: `确定要删除寝室 ${selectedTag.dormitoryNumber} 的标记吗？`,
      success: async (res) => {
        if (res.confirm) {
          try {
            wx.showLoading({ title: '删除中...' });
            
            const result = await wx.cloud.callFunction({
              name: 'deleteDormitoryTag',
              data: {
                tagId: selectedTag.id
              }
            });

            wx.hideLoading();

            if (result.result && result.result.success) {
              wx.showToast({
                title: '删除成功',
                icon: 'success'
              });
              
              this.setData({
                showDetailDialog: false,
                selectedTag: null
              });
              
              // 重新加载数据
              this.loadTags(true);
            } else {
              throw new Error(result.result?.message || '删除失败');
            }
          } catch (error) {
            wx.hideLoading();
            console.error('删除标记失败:', error);
            wx.showToast({
              title: error.message || '删除失败',
              icon: 'error'
            });
          }
        }
      }
    });
  },

  // 格式化时间
  formatTime(time) {
    if (!time) return '';
    
    const date = typeof time === 'string' ? new Date(time) : time;
    if (!(date instanceof Date) || isNaN(date.getTime())) {
      return '';
    }
    
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const hour = String(date.getHours()).padStart(2, '0');
    const minute = String(date.getMinutes()).padStart(2, '0');
    
    return `${year}-${month}-${day} ${hour}:${minute}`;
  }
});

