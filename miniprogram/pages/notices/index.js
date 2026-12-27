const studentPage = require("../../utils/student-page");
const { updateNoticeBadge, refreshNoticeBadge } = require("../../utils/notice-badge");
const { request } = require("../../utils/request");
const { gradeLabel } = require("../../utils/grade");

const OFFICIAL_ACCOUNT_NAME = "星际线教育";
const OFFICIAL_ACCOUNT_QR_CODE = "/assets/official-account-qr.jpg";

studentPage({
  data: {
    loading: true,
    error: "",
    emptyMessage: "You will be notified when new course content is published.",
    activeFilter: "全部",
    readFilter: "全部",
    readFilters: ["全部", "未读", "已读"],
    readFilterLabels: ["All", "Unread", "Read"],
    unreadCount: 0,
    markingAll: false,
    filters: [
      { label: "全部", displayLabel: "All", className: "active" },
      { label: "课程", displayLabel: "Courses", className: "" },
      { label: "作业", displayLabel: "Homework", className: "" },
      { label: "系统", displayLabel: "System", className: "" }
    ],
    notices: [],
    visibleNotices: [],
    currentStudentName: "",
    currentStudentGrade: "",
    linkedStudentText: "",
    studentCount: 0,
    officialAccountName: OFFICIAL_ACCOUNT_NAME,
    officialAccountQrCode: OFFICIAL_ACCOUNT_QR_CODE,
    showNativeOfficialAccount: false,
    showOfficialAccountGuide: false
  },
  onLoad() {
    this._skipInitialShowRefresh = true;
    this.updateOfficialAccountEntry();
    this.loadNotices();
  },
  onShow() {
    this.updateOfficialAccountEntry();
    refreshNoticeBadge();
    if (this._skipInitialShowRefresh) {
      this._skipInitialShowRefresh = false;
      return;
    }
    this.loadNotices();
  },
  updateOfficialAccountEntry() {
    const entry = wx.getEnterOptionsSync ? wx.getEnterOptionsSync() : wx.getLaunchOptionsSync && wx.getLaunchOptionsSync();
    const scene = entry && entry.scene;
    if (this._officialAccountScene === scene) return;
    this._officialAccountScene = scene;
    const { miniProgram } = wx.getAccountInfoSync ? wx.getAccountInfoSync() : {};
    const version = miniProgram && miniProgram.envVersion;
    const nativeScene = [1047, 1124, 1089, 1038].includes(scene) ||
      version === "trial" || (version === "develop" && scene === 1011);
    const window = wx.getWindowInfo && wx.getWindowInfo();
    // WeChat decides whether a recent-use or return entry retains native component access.
    this.setData({
      showNativeOfficialAccount: !!(nativeScene &&
        (!window || window.windowWidth >= 300) &&
        (!wx.canIUse || wx.canIUse("official-account")))
    });
  },
  onOfficialAccountError() {
    this.setData({ showNativeOfficialAccount: false });
  },
  openOfficialAccountGuide() {
    this.setData({ showOfficialAccountGuide: true });
  },
  closeOfficialAccountGuide() {
    this.setData({ showOfficialAccountGuide: false });
  },
  previewOfficialAccountQrCode() {
    const url = this.data.officialAccountQrCode;
    if (!url) return;
    wx.previewImage({
      urls: [url],
      fail: () => wx.showToast({ title: "Could not open the QR code", icon: "none" })
    });
  },
  onOfficialAccountQrError() {
    this.setData({ officialAccountQrCode: "" });
  },
  copyOfficialAccountName() {
    wx.setClipboardData({
      data: this.data.officialAccountName,
      fail: () => wx.showToast({ title: "Could not copy the name", icon: "none" })
    });
  },
  loadNotices() {
    this.setData({ loading: true, error: "" });
    const token = noticeToken();
    const generation = this._generation = (this._generation || 0) + 1;
    return Promise.all([
      request("/student/notices"),
      request("/student/accounts", { silent: true }).catch(() => [])
    ])
      .then(([notices, accounts]) => {
        if (generation !== this._generation || token !== noticeToken()) return;
        const active = (accounts || []).find((item) => item.active) || {};
        this.setData({
          notices: decorateNotices(notices || [], active),
          currentStudentName: active.name || "",
          currentStudentGrade: active.grade || "",
          linkedStudentText: studentDisplay(active),
          studentCount: (accounts || []).length,
          loading: false
        }, () => this.applyFilters());
      })
      .catch((error) => {
        if (generation !== this._generation || token !== noticeToken()) return;
        this.setData({
          error: error.message || "Failed to load",
          emptyMessage: error.message || "You will be notified when new course content is published.",
          loading: false
        });
      });
  },
  onShareAppMessage() {
    return {
      title: "Starline Learning Updates",
      path: "/pages/notices/index"
    };
  },
  goStudy() {
    wx.switchTab({ url: "/pages/study/index" });
  },
  goMe() {
    wx.switchTab({ url: "/pages/me/index" });
  },
  goNotice(event) {
    const id = event.currentTarget.dataset.id || "";
    const notice = this.data.notices.find((item) => item.id === id);
    if (!notice) return;
    const path = notice.destinationPath;
    if (!path) {
      this.markNoticeRead(notice);
      wx.showToast({ title: "No details available for this message", icon: "none" });
      return;
    }
    wx.navigateTo({ url: path, success: () => this.markNoticeRead(notice) });
  },
  markNoticeRead(notice) {
    if (notice.isRead) return;
    const token = noticeToken();
    const generation = this._generation;
    return request(`/student/notices/${encodeURIComponent(notice.id)}/read`, { method: "POST", silent: true })
      .then(() => {
        if (generation !== this._generation || token !== noticeToken()) return;
        this.setData({
          notices: this.data.notices.map((item) => item.id === notice.id ? { ...item, isRead: true } : item)
        }, () => this.applyFilters());
      })
      // 请求工具已提示错误，保留未读状态，允许下次点击重试。
      .catch(() => {});
  },
  changeFilter(event) {
    const activeFilter = event.currentTarget.dataset.filter;
    this.setData({
      activeFilter,
      filters: this.data.filters.map((item) => ({ ...item, className: item.label === activeFilter ? "active" : "" }))
    }, () => this.applyFilters());
  },
  changeReadFilter(event) {
    this.setData({ readFilter: event.currentTarget.dataset.filter }, () => this.applyFilters());
  },
  markAllRead() {
    if (this.data.loading || this.data.error || this.data.markingAll || !this.data.unreadCount) return;
    const token = noticeToken();
    const generation = this._generation;
    this.setData({ markingAll: true });
    return request("/student/notices/read-all", { method: "POST", silent: true })
      .then((notices) => {
        if (generation !== this._generation || token !== noticeToken()) return;
        const student = { name: this.data.currentStudentName, grade: this.data.currentStudentGrade };
        this.setData({ notices: decorateNotices(notices || [], student) }, () => this.applyFilters());
      })
      .catch(() => {})
      .finally(() => this.setData({ markingAll: false }));
  },
  applyFilters() {
    const { activeFilter, readFilter, notices } = this.data;
    const visibleNotices = notices.filter((notice) =>
      (activeFilter === "全部" || notice.category === activeFilter) &&
      (readFilter === "全部" || notice.isRead === (readFilter === "已读"))
    );
    this.setData({ visibleNotices, unreadCount: notices.filter((notice) => !notice.isRead).length });
    updateNoticeBadge(notices);
  }
});

function decorateNotices(notices, student) {
  return notices.map((notice) => ({
    ...notice,
    isRead: notice.isRead === true,
    icon: ({ "课": "📚", "练": "✍️", "评": "💬", "新": "🔔" })[notice.type] || notice.type || "🔔",
    iconClass: notice.type === "评" ? "review" : "default",
    category: noticeCategory(notice),
    scopeText: noticeScopeText(notice),
    studentDisplay: studentDisplay(student),
    destinationPath: noticeDestination(notice)
  }));
}

function noticeDestination(notice) {
  const type = String(notice.relatedType || "").toLowerCase();
  const id = String(notice.relatedId || "").trim();
  if (type === "business" && id) return `/pages/notice-detail/index?id=${encodeURIComponent(id)}`;
  if (type === "schedule") return "/pages/schedule/index";
  if (!id) return "";
  if (type === "homework") return `/pages/answer/index?id=${encodeURIComponent(id)}`;
  if (["review", "submission", "feedback"].includes(type)) {
    return id.indexOf("sub-") === 0 ? `/pages/result/index?id=${encodeURIComponent(id)}` : "/pages/tasks/index";
  }
  if (type === "course") return `/pages/study-detail/index?id=${encodeURIComponent(id)}`;
  if (["material", "handout"].includes(type)) return `/pages/material-preview/index?id=${encodeURIComponent(id)}`;
  return "";
}

function studentDisplay(student) {
  const name = String(student && student.name || "").trim();
  const grade = gradeLabel(student && student.grade);
  if (!name) return "";
  return grade ? `${name} (${grade})` : name;
}

function noticeScopeText(notice) {
  if (String(notice.relatedType || "").toLowerCase() === "student") return "For the selected student";
  const target = String(notice.target || "").trim();
  if (!target || /全部|全体/.test(target)) return "For all students";
  return `Audience: ${target}`;
}

function noticeCategory(notice) {
  const relatedType = String(notice.relatedType || "").toLowerCase();
  const type = String(notice.type || "");
  const text = [notice.title, notice.summary].filter(Boolean).join(" ");
  if (relatedType === "schedule" || relatedType === "course") {
    return "课程";
  }
  if (["homework", "review", "submission"].includes(relatedType)) {
    return "作业";
  }
  if (type === "课") return "课程";
  if (["练", "评", "作业"].includes(type)) return "作业";
  if (/课程|上课|调课|排课/.test(text)) return "课程";
  if (/作业|挑战|练习|批改|反馈/.test(text)) return "作业";
  return "系统";
}

function noticeToken() {
  return wx.getStorageSync ? wx.getStorageSync("starline_token") || "" : "";
}
