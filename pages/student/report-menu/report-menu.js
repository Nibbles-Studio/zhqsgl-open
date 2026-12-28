// 学生上报菜单页面
const app = getApp();
const session = require('../../../utils/session');
const schoolConfig = require('../../../utils/school-config');
const { appName } = require('../../../config/app-info');

Page({
  data: {
    userInfo: {},
    hasInspectionTask: false,
    inspectionTasks: [],
    loading: true,
    wechatBindingStatus: null,
    subscriptionStatus: null,
    showSubscriptionModal: false,
    stepsCurrent: 0,
    bindingOk: false,
    subProblemAccepted: false,
    subTaskAccepted: false,
    subscriptionBothOk: false,
    showSubscribeRetryDialog: false,
    subscribeRetryTarget: '',
    schoolLabel: '',
    schoolConfigStatus: '',
    schoolConfigMode: '',
    taskTemplateId: '',
    problemTemplateId: '',
    taskSubscribeEnabled: false,
    problemSubscribeEnabled: false,
    taskSubscribeHint: '正在读取学校配置',
    problemSubscribeHint: '正在读取学校配置',
    subscribeStepContent: '完成已配置的消息订阅。未配置时不影响上报和查寝'
  },

  onLoad() {
    this._alive = true;
    this._skipShow = true;
    return this.bootstrap();
  },

  onShow() {
    if (this._skipShow) {
      this._skipShow = false;
      return;
    }
    return this.bootstrap();
  },

  onUnload() {
    this._alive = false;
    this._gen = (this._gen || 0) + 1;
  },

  onPullDownRefresh() {
    Promise.resolve(this.bootstrap()).finally(() => {
      wx.stopPullDownRefresh();
    });
  },

  bootstrap() {
    if (this._boot) return this._boot;
    const gen = (this._gen || 0) + 1;
    this._gen = gen;
    this._boot = this._loadScoped(gen).finally(() => {
      this._boot = null;
    });
    return this._boot;
  },

  displayUser(user) {
    const safe = session.toPublicUser(user) || {};
    delete safe._openid;
    delete safe.openid;
    return Object.assign({}, safe, {
      name: safe.name || safe.realName || '同学',
      studentId: safe.studentId || '学号未设置'
    });
  },

  async _loadScoped(gen) {
    const actor = await session.requireRole(app, 'student');
    if (this._alive === false || gen !== this._gen || !actor) return;
    const profile = await this.refreshUserInfo(actor, gen);
    if (this._alive === false || gen !== this._gen) return;
    this.applyBindingStatus(profile);
    await Promise.all([
      this.checkInspectionTask(gen),
      this.loadSchoolNotices(gen)
    ]);
    if (this._alive === false || gen !== this._gen) return;
    await this.checkSubscriptionStatus();
    if (this._alive === false || gen !== this._gen) return;
    this.updateSteps();
  },

  async loadSchoolNotices(gen) {
    try {
      const data = await schoolConfig.loadSchoolConfig({ role: 'student' });
      if (this._alive === false || gen !== this._gen) return;
      const view = schoolConfig.subscriptionView(data);
      this.setData(this.noticePatch(view, ''));
    } catch (error) {
      if (this._alive === false || gen !== this._gen) return;
      this.setData(this.noticePatch(null, (error && error.message) || '学校配置暂时无法读取，暂不能订阅'));
    }
  },

  noticePatch(view, failureMessage) {
    if (!view || view.mode !== 'ready') {
      const unavailable = !!failureMessage;
      return {
        schoolLabel: '',
        schoolConfigStatus: failureMessage || '学校尚未配置，暂不能订阅',
        schoolConfigMode: unavailable ? 'unavailable' : 'missing',
        taskTemplateId: '',
        problemTemplateId: '',
        taskSubscribeEnabled: false,
        problemSubscribeEnabled: false,
        taskSubscribeHint: unavailable ? '学校配置暂时无法读取，暂不能订阅' : '学校未配置该消息模板',
        problemSubscribeHint: unavailable ? '学校配置暂时无法读取，暂不能订阅' : '学校未配置该消息模板',
        subscribeStepContent: unavailable
          ? '学校配置暂时无法读取，暂不能订阅，不影响上报和查寝'
          : '学校未开启消息订阅，不影响上报和查寝'
      };
    }
    let subscribeStepContent = '学校未开启消息订阅，不影响上报和查寝';
    if (view.taskEnabled && view.problemEnabled) subscribeStepContent = '完成以下订阅以保证通知送达';
    else if (view.taskEnabled || view.problemEnabled) subscribeStepContent = '只需订阅已配置的一项，不影响上报和查寝';
    return {
      schoolLabel: view.schoolLabel,
      schoolConfigStatus: '',
      schoolConfigMode: 'ready',
      taskTemplateId: view.taskTemplateId,
      problemTemplateId: view.problemTemplateId,
      taskSubscribeEnabled: view.taskEnabled,
      problemSubscribeEnabled: view.problemEnabled,
      taskSubscribeHint: view.taskHint,
      problemSubscribeHint: view.problemHint,
      subscribeStepContent: subscribeStepContent
    };
  },

  async refreshUserInfo(actor, gen) {
    try {
      const result = await wx.cloud.callFunction({
        name: 'getUserInfo',
        data: { requiredRole: 'student' }
      });
      if (this._alive === false || gen !== this._gen) return null;
      if (result.result && result.result.success && result.result.data) {
        const freshUserInfo = this.displayUser(result.result.data);
        this.setData({ userInfo: freshUserInfo });
        if (typeof app.setUserInfo === 'function') app.setUserInfo(freshUserInfo);
        return result.result.data;
      }
    } catch (error) {
      if (this._alive === false || gen !== this._gen) return null;
      void error;
    }
    const fallback = this.displayUser(actor);
    this.setData({ userInfo: fallback });
    if (typeof app.setUserInfo === 'function') app.setUserInfo(fallback);
    wx.showToast({ title: '网络错误', icon: 'none' });
    return null;
  },

  applyBindingStatus(raw) {
    if (!raw) {
      this.setData({ wechatBindingStatus: 'error', bindingOk: false });
      return;
    }
    const bound = !!(raw._openid || raw.openid);
    this.setData({
      wechatBindingStatus: bound ? 'bound' : 'unbound',
      bindingOk: bound
    });
  },

  async checkInspectionTask(gen) {
    this.setData({ loading: true });
    try {
      const res = await wx.cloud.callFunction({
        name: 'getStudentInspectionTasks',
        data: {}
      });
      if (this._alive === false || gen !== this._gen) return;
      if (res.result && res.result.success) {
        const tasks = Array.isArray(res.result.data) ? res.result.data : [];
        this.setData({
          hasInspectionTask: tasks.length > 0,
          inspectionTasks: tasks
        });
      }
    } catch (error) {
      void error;
    } finally {
      if (this._alive !== false && gen === this._gen) this.setData({ loading: false });
    }
  },

  navigateToInspection() {
    if (!this.data.hasInspectionTask) {
      wx.showToast({
        title: '暂无查寝任务',
        icon: 'none'
      });
      return;
    }

    const tasks = this.data.inspectionTasks || [];
    const userInfo = this.data.userInfo || {};
    const dormitoryNumbers = tasks.map((task) => task.dormitoryNumber).filter(Boolean);
    const teacherUserId = userInfo.teacherUserId || userInfo.teacherId || '';
    const studentId = userInfo._id || userInfo.id || userInfo.userId || '';
    if (!studentId || !dormitoryNumbers.length) {
      wx.showToast({
        title: '暂无查寝任务',
        icon: 'none'
      });
      return;
    }

    if (dormitoryNumbers.length === 1) {
      wx.navigateTo({
        url: `/pages/teacher/inspection-execute/inspection-execute?type=routine&scope=single&dormitoryNumber=${dormitoryNumbers[0]}&isStudentInspector=true&studentId=${studentId}&teacherId=${teacherUserId}`
      });
      return;
    }
    wx.navigateTo({
      url: `/pages/teacher/inspection-execute/inspection-execute?type=routine&scope=selected&selectedDormitories=${encodeURIComponent(JSON.stringify(dormitoryNumbers))}&isStudentInspector=true&studentId=${studentId}&teacherId=${teacherUserId}`
    });
  },

  // 检查订阅状态。只认当前学校配置里的模板。
  async checkSubscriptionStatus() {
    const problemId = this.data.problemSubscribeEnabled ? this.data.problemTemplateId : '';
    const taskId = this.data.taskSubscribeEnabled ? this.data.taskTemplateId : '';
    if (!problemId && !taskId) {
      this.setData({
        subProblemAccepted: false,
        subTaskAccepted: false,
        subscriptionBothOk: false,
        subscriptionStatus: 'disabled'
      });
      this.updateSteps();
      return;
    }
    try {
      const setting = await wx.getSetting({ withSubscriptions: true });
      const subs = setting.subscriptionsSetting || {};
      const item = subs.itemSettings || {};
      const ok = (id) => !!(id && (item[id] === 'accept' || item[id] === true));
      const subProblemAccepted = ok(problemId);
      const subTaskAccepted = ok(taskId);
      const needed = [];
      if (problemId) needed.push(subProblemAccepted);
      if (taskId) needed.push(subTaskAccepted);
      const subscriptionBothOk = needed.length > 0 && needed.every(Boolean);
      const anyAccepted = subProblemAccepted || subTaskAccepted;
      this.setData({
        subProblemAccepted,
        subTaskAccepted,
        subscriptionBothOk,
        subscriptionStatus: anyAccepted ? 'subscribed' : (subs.mainSwitch === false ? 'unsubscribed' : 'unknown')
      });
      this.updateSteps();
    } catch (error) {
      void error;
      this.setData({ subscriptionStatus: 'unsubscribed', subProblemAccepted: false, subTaskAccepted: false, subscriptionBothOk: false });
    }
  },

  updateSteps() {
    const bindingOk = this.data.bindingOk;
    const mode = this.data.schoolConfigMode;
    const needProblem = this.data.problemSubscribeEnabled;
    const needTask = this.data.taskSubscribeEnabled;
    let current = 0;
    if (bindingOk) current = 1;
    const subscriptionReady = mode === 'ready'
      && (!needProblem || this.data.subProblemAccepted)
      && (!needTask || this.data.subTaskAccepted);
    if (bindingOk && subscriptionReady) current = 2;
    this.setData({ stepsCurrent: current });
  },

  maybeOpenBindDialog() {
    if (!this.data.bindingOk) {
      this.setData({ showBindDialog: true });
    }
  },

  onConfirmBind() {
    this.setData({ showBindDialog: false });
    this.bindWechatAccount();
  },

  onCancelBind() {
    this.setData({ showBindDialog: false });
  },

  // 检测订阅消息是否过期并重新唤起订阅
  async checkAndRenewSubscription() {
    // 被动检测：通过 getSetting 的 subscriptionsSetting 判断当前（不主动弹订阅框）
    await this.checkSubscriptionStatus();
  },

  async bindWechatAccount() {
    if (this.data.wechatBindingStatus === 'bound') {
      wx.showToast({
        title: '微信账号已绑定',
        icon: 'success'
      });
      return;
    }
    const actor = await session.requireRole(app, 'student');
    if (this._alive === false || !actor) {
      wx.showToast({ title: '网络错误', icon: 'none' });
      return;
    }
    this.setData({ wechatBindingStatus: 'binding' });
    try {
      await wx.login();
      const result = await wx.cloud.callFunction({
        name: 'bindWechatAccount',
        data: {}
      });
      if (this._alive === false) return;
      if (result.result && result.result.success) {
        this.setData({ wechatBindingStatus: 'bound', bindingOk: true });
        this.updateSteps();
        wx.showModal({
          title: '绑定成功',
          content: '微信账号绑定成功！\n\n为了及时接收任务通知，建议您开启消息订阅',
          confirmText: '立即订阅',
          cancelText: '稍后再说',
          success: (res) => {
            if (res.confirm) this.requestNativeSubscription();
          }
        });
      } else if (result.result && result.result.data && result.result.data.alreadyBound) {
        this.setData({ wechatBindingStatus: 'bound', bindingOk: true });
        wx.showToast({
          title: '微信账号已绑定',
          icon: 'success',
          duration: 2000
        });
        this.updateSteps();
      } else {
        this.setData({ wechatBindingStatus: 'error', bindingOk: false });
        const errorMessage = (result.result && result.result.message) || '绑定失败';
        if (errorMessage.includes('已绑定其他账号')) {
          wx.showModal({
            title: '绑定失败',
            content: '该微信号已绑定其他账号，请使用其他微信或联系管理员解绑',
            showCancel: false,
            confirmText: '知道了'
          });
        } else {
          wx.showToast({
            title: errorMessage,
            icon: 'error',
            duration: 2000
          });
        }
      }
    } catch (error) {
      void error;
      if (this._alive === false) return;
      this.setData({ wechatBindingStatus: 'error', bindingOk: false });
      wx.showToast({
        title: '绑定失败，请重试',
        icon: 'error'
      });
    }
  },

  // 显示订阅提示弹窗
  showSubscriptionModal() {
    if (!this.data.taskSubscribeEnabled && !this.data.problemSubscribeEnabled) {
      wx.showToast({
        title: this.data.schoolConfigStatus || '暂不能订阅',
        icon: 'none'
      });
      return;
    }
    // 使用微信原生弹窗
    if (this.data.subscriptionStatus === 'subscribed' && this.data.subscriptionBothOk) {
      wx.showModal({
        title: '已开启订阅',
        content: '您已订阅已配置的通知，无需重复操作',
        showCancel: false,
        confirmText: '知道'
      });
      return;
    }

    wx.showModal({
      title: '开启消息订阅',
      content: '为了及时接收已配置的通知，建议您开启消息订阅。未配置的一项无需开启，不影响上报和查寝',
      confirmText: '立即订阅',
      cancelText: '稍后再说',
      success: (res) => {
        if (res.confirm) {
          this.requestSubscriptionMessage();
        } else {
          this.hideSubscriptionModal();
        }
      }
    });
  },

  // 隐藏订阅提示弹窗
  hideSubscriptionModal() {
    this.setData({ showSubscriptionModal: false });
  },


  requestSubscriptionMessage() {
    return this.requestNativeSubscription();
  },

  enabledTemplateIds() {
    const ids = [];
    if (this.data.taskSubscribeEnabled && this.data.taskTemplateId) ids.push(this.data.taskTemplateId);
    if (this.data.problemSubscribeEnabled && this.data.problemTemplateId) ids.push(this.data.problemTemplateId);
    return ids;
  },

  // 调用原生订阅接口。没有可用模板时不发起订阅，也不标成功。
  async requestNativeSubscription() {
    const ids = this.enabledTemplateIds();
    if (!ids.length) {
      wx.showToast({
        title: this.data.schoolConfigStatus || '暂不能订阅',
        icon: 'none'
      });
      return;
    }
    try {
      const result = await wx.requestSubscribeMessage({ tmplIds: ids });
      const taskId = this.data.taskTemplateId;
      const problemId = this.data.problemTemplateId;
      const taskAccepted = !!(taskId && ids.indexOf(taskId) >= 0 && result && result[taskId] === 'accept');
      const problemAccepted = !!(problemId && ids.indexOf(problemId) >= 0 && result && result[problemId] === 'accept');
      if (taskAccepted || problemAccepted) {
        this.setData({
          subTaskAccepted: taskAccepted || this.data.subTaskAccepted,
          subProblemAccepted: problemAccepted || this.data.subProblemAccepted,
          subscriptionStatus: 'subscribed'
        });
        this.updateSteps();
        wx.showToast({ title: '订阅成功', icon: 'success', duration: 2000 });
        return;
      }
      this.setData({ subscriptionStatus: 'unsubscribed' });
      wx.showToast({ title: '未完成订阅', icon: 'none' });
    } catch (error) {
      void error;
      this.setData({ showSubscribeRetryDialog: true, subscribeRetryTarget: '' });
    }
  },

  async subscribeOne(kind) {
    const tmplId = kind === 'task' ? this.data.taskTemplateId : this.data.problemTemplateId;
    const enabled = kind === 'task' ? this.data.taskSubscribeEnabled : this.data.problemSubscribeEnabled;
    const hint = kind === 'task' ? this.data.taskSubscribeHint : this.data.problemSubscribeHint;
    if (!enabled || !tmplId) {
      wx.showToast({ title: hint || this.data.schoolConfigStatus || '暂不能订阅', icon: 'none' });
      return;
    }
    try {
      const res = await wx.requestSubscribeMessage({ tmplIds: [tmplId] });
      if (res && res[tmplId] === 'accept') {
        const patch = kind === 'task' ? { subTaskAccepted: true } : { subProblemAccepted: true };
        patch.subscriptionStatus = 'subscribed';
        this.setData(patch);
        this.updateSteps();
        wx.showToast({ title: '订阅成功', icon: 'success' });
        return;
      }
      this.setData({ showSubscribeRetryDialog: true, subscribeRetryTarget: tmplId });
    } catch (error) {
      void error;
      this.setData({ showSubscribeRetryDialog: true, subscribeRetryTarget: tmplId });
    }
  },

  onSubscribeProblem() {
    return this.subscribeOne('problem');
  },

  onSubscribeTask() {
    return this.subscribeOne('task');
  },

  // 仅重新检测当前订阅状态（不弹出订阅框）
  async onRecheckProblem() {
    if (!this.data.problemSubscribeEnabled) {
      wx.showToast({ title: this.data.problemSubscribeHint || '暂不能订阅', icon: 'none' });
      return;
    }
    await this.checkSubscriptionStatus();
    this.updateSteps();
    wx.showToast({ title: '已更新', icon: 'none' });
  },

  async onRecheckTask() {
    if (!this.data.taskSubscribeEnabled) {
      wx.showToast({ title: this.data.taskSubscribeHint || '暂不能订阅', icon: 'none' });
      return;
    }
    await this.checkSubscriptionStatus();
    this.updateSteps();
    wx.showToast({ title: '已更新', icon: 'none' });
  },

  onRetrySubscribe() {
    this.setData({ showSubscribeRetryDialog: false });
    // 由用户再次点击两张卡片的按钮触发
  },

  onCancelRetrySubscribe() {
    this.setData({ showSubscribeRetryDialog: false });
  },

  // 分享
  onShareAppMessage() {
    return {
      title: `学生上报 - ${appName}`,
      path: '/pages/login/login'
    };
  }
});