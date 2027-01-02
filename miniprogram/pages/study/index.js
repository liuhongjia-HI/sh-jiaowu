const { refreshNoticeBadge } = require("../../utils/notice-badge");
const { request } = require("../../utils/request");
const { subjectEmoji, subjectsMatchName } = require("../../utils/subject");
const { gradeLabel } = require("../../utils/grade");

const demo = require("../../utils/demo");

Page({
  data: {
    canDemo: false,
    demoMode: false,
    demoGroups: [],
    loading: true,
    error: "",
    emptyMessage: "Unlocked courses will appear here.",
    keyword: "",
    activeFilter: "all",
    filters: [
      { key: "all", label: "All", className: "active" },
      { key: "learning", label: "In Progress", className: "" },
      { key: "saved", label: "Saved", className: "" },
      { key: "done", label: "Completed", className: "" }
    ],
    courses: [],
    historyCourses: [],
    courseScope: "current",
    subjects: [],
    visibleCourses: [],
    openedCourseCount: 0,
    materials: [],
    hasOpenedPackage: false,
    authRequired: false,
    loginPrompted: false
  },
  onLoad() {
    if (!hasStudentToken()) {
      this.promptLogin();
      return;
    }
    this.loadStudy();
  },
  onShareAppMessage() {
    return {
      title: "My Starline learning",
      path: "/pages/study/index"
    };
  },
  onShow() {
    if (!hasStudentToken()) {
      if (!this.data.loginPrompted) {
        this.promptLogin();
      }
      return;
    }
    if (this.data.authRequired || this.data.loginPrompted) {
      this.setData({ authRequired: false, loginPrompted: false });
    }
    if (!this.data.loading) {
      this.loadStudy();
    }
  },
  promptLogin() {
    this.setData({
      loading: false,
      authRequired: true,
      loginPrompted: true,
      error: "",
      courses: [],
      historyCourses: [],
      courseScope: "current",
      subjects: [],
      visibleCourses: [],
      openedCourseCount: 0,
      materials: []
    });
  },
  goLogin() {
    wx.navigateTo({
      url: "/pages/login/index",
      fail() {
        if (wx.redirectTo) {
          wx.redirectTo({ url: "/pages/login/index" });
        }
      }
    });
  },
  onHide() {
    this.loadRevision = (this.loadRevision || 0) + 1;
    this.demoOptions = [];
    this.customerId = "";
    this.currentScope = null;
    this.wasDemo = this.data.demoMode;
    this.setData({ loading: false, demoMode: false, canDemo: false, demoSelection: null, demoGroups: [] });
  },
  loadStudy() {
    const revision = this.loadRevision = (this.loadRevision || 0) + 1;
    const app = typeof getApp === "function" && getApp();
    this.setData({ loading: true, error: "", demoMode: false, canDemo: false, demoGroups: [], demoSelection: null });
    if (!app || !app.customerStatus) return this.loadLearning(revision);
    const restoreLearning = app.globalData.restoreLearning;
    app.globalData.restoreLearning = false;
    app.customerStatus().then((status) => {
      if (revision !== this.loadRevision) return;
      const allowed = !!(status.canDemo && status.customerId);
      if (!allowed && this.wasDemo && !restoreLearning) wx.showToast({ title: "Demo access ended. Back to My learning.", icon: "none" });
      this.wasDemo = false;
      this.customerId = allowed ? status.customerId : "";
      this.setData({ canDemo: allowed });
      if (allowed && !restoreLearning && (wx.getStorageSync(demo.preferenceKey(this.customerId)) || {}).learning !== true) {
        return this.loadDemo(revision);
      }
      this.loadLearning(revision);
    }).catch(() => {
      if (revision === this.loadRevision) this.loadLearning(revision);
    });
  },
  changeMode(event) {
    if (!this.data.canDemo) return;
    const learning = event.currentTarget.dataset.mode === "learning";
    if (learning === !this.data.demoMode) return;
    const key = demo.preferenceKey(this.customerId);
    wx.setStorageSync(key, { ...wx.getStorageSync(key), learning });
    this.loadStudy();
  },
  loadDemo(revision) {
    if (wx.hideShareMenu) wx.hideShareMenu();
    this.setData({ demoMode: true, demoSelection: null, demoGroups: [], loading: true, error: "" });
    demo.call("/options").then((data) => {
      if (revision !== this.loadRevision) return;
      this.demoOptions = data.options || [];
      this.currentScope = data.current || {};
      this.chooseScope((wx.getStorageSync(demo.preferenceKey(this.customerId)) || {}).scope);
    }).catch((error) => this.demoError(error, revision));
  },
  changeScopePicker(event) {
    const selection = this.data.demoSelection;
    if (!selection) return;
    const key = event.currentTarget.dataset.key;
    const index = Number(event.detail.value);
    const scope = { ...selection.scope };
    if (key === "grade") scope.grade = selection.grades[index];
    if (key === "term") [scope.semester, scope.phase] = selection.terms[index].split(" ");
    if (key === "level") scope.level = selection.levels[index];
    this.chooseScope(scope);
  },
  chooseAlternative() {
    this.chooseScope(this.data.demoSelection.alternative);
  },
  chooseScope(desired) {
    const revision = ++this.loadRevision;
    const selection = demo.selection(this.demoOptions, desired, this.currentScope);
    this.setData({ demoSelection: selection, demoGroups: [], loading: !!selection, error: "", preparing: !selection });
    if (!selection) return;
    const { scope } = selection;
    demo.call("/study" + demo.query(scope)).then(({ courses }) => {
      if (revision !== this.loadRevision) return;
      wx.setStorageSync(demo.preferenceKey(this.customerId), { scope, learning: false });
      const groups = [];
      for (const item of courses || []) {
        const [course] = decorateCourses([item], []);
        course.demo = true;
        course.displayMeta = [gradeLabel(scope.grade), scope.semester, scope.phase, scope.level].join(" · ");
        course.canOpen = !!(item.canOpen && course.entryCourseId);
        course.isLocked = !course.canOpen;
        let group = groups.find((g) => g.subject === item.subject);
        if (!group) {
          group = { subject: item.subject, title: item.displayName || item.subject, courses: [], expanded: false };
          groups.push(group);
        }
        group.courses.push(course);
      }
      for (const group of groups) {
        if (group.courses.length > 1) group.courses.forEach((course) => { course.displayName = course.name || course.displayName; });
      }
      this.setData({ loading: false, demoGroups: groups, preparing: !groups.some((g) => g.courses.some((c) => c.canOpen)) });
    }).catch((error) => this.demoError(error, revision));
  },
  expandDemo(event) {
    const subject = event.currentTarget.dataset.subject;
    this.setData({ demoGroups: this.data.demoGroups.map((group) => group.subject === subject ? { ...group, expanded: !group.expanded } : group) });
  },
  openDemo(event) {
    const courseId = event.currentTarget.dataset.id;
    if (!this.data.demoMode || !this.data.demoGroups.some((g) => g.courses.some((c) => c.canOpen && c.entryCourseId === courseId))) return;
    wx.navigateTo({ url: "/pages/demo/index" + demo.query({ courseId }) });
  },
  demoError(error, revision) {
    if (revision !== this.loadRevision) return;
    if (error.statusCode === 403 || error.statusCode === 401) {
      this.setData({ demoMode: false, canDemo: false, demoSelection: null, demoGroups: [] });
      this.customerId = "";
      wx.showToast({ title: error.statusCode === 401 ? "Session expired. Checking sign-in." : "Demo access ended. Back to My learning.", icon: "none" });
      getApp().customerStatus().catch(() => {}).then(() => {
        if (revision === this.loadRevision) this.loadLearning(revision);
      });
      return;
    }
    this.setData({ loading: false, error: "Could not load these courses. Please try again." });
  },
  loadLearning(revision) {
    refreshNoticeBadge();
    if (wx.showShareMenu) wx.showShareMenu();
    this.setData({ loading: true, error: "" });
    const studyOptions = { header: { "X-Starline-Study-History": "1" } };
    Promise.all([request("/student/study", studyOptions), request("/student/favorites").catch(() => [])])
      .then(([data, favorites]) => {
        if (revision !== this.loadRevision) return;
        const courses = Array.isArray(data) ? data : (data.courses || []);
        const historyCourses = Array.isArray(data) ? [] : (data.historyCourses || []);
        const subjects = Array.isArray(data) ? [] : (data.subjects || []);
        const materials = Array.isArray(data) ? [] : (data.materials || []);
        const student = Array.isArray(data) ? {} : (data.student || {});
        const hasOpenedPackage = Array.isArray(student.openedPackages) && student.openedPackages.length > 0;
        // Trial grants are keyed by course, never by subject. Keep an S and
        // an H course side by side even when their display names match.
        const regular = mergeStudyCourses(subjects, courses, favorites || []);
        const trials = decorateCourses(data.trialCourses || [], favorites || []);
        const trialIds = new Set(trials.map(item => item.id));
        const mergedCourses = [
          ...trials.map(item => {
            const existing = regular.find(course => course.entryCourseId === item.id);
            if (existing && existing.isOpened) return existing;
            const label = [item.displayMeta, item.trialSemester, item.trialPhase,
              item.trialLevel && `Class ${item.trialLevel}`].filter(Boolean).join(" · ");
            return { ...item, accessLabel: "Trial", displayMeta: label,
              displayName: item.trialLevel ? item.displayName : item.name || item.displayName };
          }),
          ...regular.filter(item => !trialIds.has(item.entryCourseId))
        ];
        const decoratedHistory = decorateCourses(historyCourses.map((course) => ({ ...course, isOpened: true, displayName: course.name || course.displayName })), favorites || []);
        this.setData({
          courses: mergedCourses,
          historyCourses: decoratedHistory,
          courseScope: decoratedHistory.length ? this.data.courseScope : "current",
          openedCourseCount: mergedCourses.filter((course) => course.isOpened).length,
          subjects,
          materials,
          hasOpenedPackage,
          emptyMessage: studyEmptyMessage(hasOpenedPackage),
          loading: false
        }, () => this.applyFilters());
      })
      .catch((error) => revision === this.loadRevision && this.setData({
        error: error.message || "Failed to load",
        emptyMessage: error.message || "Unlocked courses will appear here.",
        hasOpenedPackage: false,
        openedCourseCount: 0,
        authRequired: !hasStudentToken(),
        loginPrompted: !hasStudentToken(),
        loading: false
      }));
  },
  changeScope(event) {
    const courseScope = event.currentTarget.dataset.scope;
    if (courseScope !== "current" && (courseScope !== "history" || !this.data.historyCourses.length)) return;
    this.setData({ courseScope }, () => this.applyFilters());
  },
  changeKeyword(event) {
    this.setData({ keyword: event.detail.value }, () => this.applyFilters());
  },
  changeFilter(event) {
    const activeFilter = event.currentTarget.dataset.filter;
    this.setData({
      activeFilter,
      filters: this.data.filters.map((item) => ({ ...item, className: item.key === activeFilter ? "active" : "" }))
    }, () => this.applyFilters());
  },
  applyFilters() {
    const keyword = this.data.keyword.trim().toLowerCase();
    const activeFilter = this.data.activeFilter;
    const source = this.data.courseScope === "history" ? this.data.historyCourses : this.data.courses;
    const visibleCourses = source.filter((course) => {
      const matchKeyword = !keyword || [course.name, course.displayName, course.subject, course.grade, course.displayMeta, course.accessLabel].join(" ").toLowerCase().includes(keyword);
      const completed = isCompletedCourse(course);
      const matchFilter = activeFilter === "all"
        || (activeFilter === "learning" && !completed)
        || (activeFilter === "saved" && course.favorited)
        || (activeFilter === "done" && completed);
      return matchKeyword && matchFilter;
    });
    this.setData({ visibleCourses });
  },
  goDetail(event) {
    const dataset = event.currentTarget.dataset || {};
    const id = dataset.id || "";
    const course = [...this.data.courses, ...this.data.historyCourses].find((item) => item.entryCourseId === id || item.id === id);
    const canOpen = course ? course.canOpen : dataset.canOpen;
    if (!canOpen) {
      wx.showToast({ title: dataset.message || "Unlock to access all content", icon: "none" });
      return;
    }
    if (!id) {
      wx.showToast({ title: "Content is being prepared", icon: "none" });
      return;
    }
    wx.navigateTo({ url: `/pages/study-detail/index?id=${id}` });
  }
});

function hasStudentToken() {
  return Boolean(wx.getStorageSync && wx.getStorageSync("starline_token"));
}

function isCompletedCourse(course) {
  return course.status === "已完成" || Number(course.progress) >= 100;
}

// decorateCourses 使用接口返回的真实进度，仅补充图标等展示字段。
function decorateCourses(courses, favorites) {
  const favoriteCourseNames = (favorites || []).map((item) => item.course).filter(Boolean);
  return [...courses].sort((left, right) => courseAvailableAt(right) - courseAvailableAt(left)).map((course, index) => {
    const progress = Number(course.progress) || 0;
    const isNew = Boolean(course.isNew);
    const isOpened = Boolean(course.isOpened);
    const isPreview = course.accessState === "preview";
    const isPreparing = course.accessState === "pending";
    const displayName = course.displayName || course.name;
    const accessLabel = course.accessLabel || (isNew ? "New" : "");
    return {
      ...course,
      progress,
      favorited: favoriteCourseNames.includes(course.name),
      badgeText: accessLabel,
      cardClass: isNew ? "new-course" : progress >= 100 ? "reward" : isOpened ? "opened-course" : "",
      newCourseText: isNew && course.availableAt ? `New · ${formatCourseTime(course.availableAt)}` : "",
      coverIcon: subjectEmoji(course.subject || course.displayName, index),
      displayName,
      displayMeta: gradeLabel(course.grade) || "Learning content",
      entryCourseId: course.entryCourseId || course.id,
      accessLabel,
      isPreview,
      isPreparing,
      // 兼容旧接口未返回 accessState/canOpen 的情况：有首节内容就应允许进入体验。
      canOpen: course.accessState !== "pending" && (course.accessState === "preview" || (typeof course.canOpen === "boolean" ? course.canOpen : Boolean(course.id)) || Number(course.materialNum) > 0 || Number(course.homeworkNum) > 0),
      isLocked: course.accessState === "locked" && Number(course.materialNum) <= 0 && Number(course.homeworkNum) <= 0,
      imageUrl: course.imageUrl || "",
      isOpened
    };
  });
}

// 接口会同时返回已开通课程和年级学科目录。已开通课程保留真实进度并置顶，
// 目录中与其同学科的占位卡片不再重复展示。
function mergeStudyCourses(subjects, courses, favorites) {
  const opened = decorateCourses((courses || []).map((course) => ({
    ...course,
    isOpened: true,
    displayName: course.displayName || catalogDisplayName(course, subjects)
  })), favorites);
  const openedSubjects = opened.map((course) => String(course.subject || course.displayName || "").trim()).filter(Boolean);
  const catalog = decorateCourses((subjects || []).filter((subject) => {
    const key = String(subject.subject || subject.displayName || "").trim();
    return !openedSubjects.some((item) => subjectsMatchName(item, key));
  }), favorites);
  return opened.concat(catalog);
}

function catalogDisplayName(course, subjects) {
  const subject = String(course.subject || "").trim();
  if (!subject) return "";
  const grade = String(course.grade || "").trim();
  const matched = (subjects || []).find((item) => {
    if (!subjectsMatchName(item.subject, subject)) return false;
    const itemGrade = String(item.grade || "").trim();
    return !grade || !itemGrade || itemGrade === grade;
  });
  return String((matched && matched.displayName) || "").trim();
}

function courseAvailableAt(course) {
  const value = String(course.availableAt || course.openedAt || "").replace(" ", "T");
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? 0 : timestamp;
}

function formatCourseTime(value) {
  const text = String(value || "");
  return text.length >= 16 ? text.slice(5, 16).replace(" ", " ") : text;
}

function studyEmptyMessage(hasOpenedPackage) {
  if (hasOpenedPackage) {
    return "Course unlocked. Content will appear here once published.";
  }
  return "No courses unlocked yet. Please contact your teacher.";
}
