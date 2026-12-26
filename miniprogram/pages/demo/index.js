const demo = require("../../utils/demo");
const { activateContentSecurity } = require("../../utils/content-security");
const { buildQuestions, answerInputs } = require("../../utils/questions");

// This page never calls ordinary student detail, statistics, favorites, drafts or submissions.
const empty = {
  loading: true, error: "", title: "", sections: [], questions: [], results: null, saving: false,
  recording: false, watermark: [], notice: "", downloadable: false, downloading: false,
  page: 0, pageCount: 0, image: "", imageLoading: false, previewError: ""
};

function catalog(detail) {
  const groups = new Map();
  for (const type of ["materials", "homework"]) {
    for (const item of detail[type] || []) {
      if (!item.id) continue;
      const key = item.lessonId || "";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ type, id: item.id, key: type + item.id, title: item.title, tag: item.tagCode || "" });
    }
  }
  const children = new Map();
  for (const node of (detail.course && detail.course.curriculum) || []) {
    const key = node.parentId || "";
    if (!children.has(key)) children.set(key, []);
    children.get(key).push(node);
  }
  const sections = [];
  const visited = new Set();
  function walk(id, path) {
    const level = children.get(id) || [];
    level.sort((a, b) => a.sortOrder - b.sortOrder);
    for (const node of level) {
      if (!node.id || visited.has(node.id)) continue;
      visited.add(node.id);
      const title = path.concat(node.name);
      const items = groups.get(node.id) || [];
      if (items.length || !children.has(node.id)) sections.push({ title: title.join(" › "), items });
      groups.delete(node.id);
      walk(node.id, title);
    }
  }
  walk("", []);
  for (const items of groups.values()) sections.push({ title: "Course content", items });
  return sections;
}

function discard(path) {
  if (path && wx.getFileSystemManager) wx.getFileSystemManager().unlink({ filePath: path, fail() {} });
}

function download(path) {
  return new Promise((resolve, reject) => {
    const token = demo.token();
    if (!token) return reject({ statusCode: 401 });
    wx.downloadFile({
      url: getApp().globalData.apiBaseUrl + demo.PREFIX + path,
      header: { Authorization: "Bearer " + token },
      success(res) {
        if (token !== demo.token() || res.statusCode !== 200 || !res.tempFilePath) {
          discard(res.tempFilePath);
          reject({ statusCode: token !== demo.token() ? 401 : res.statusCode });
          return;
        }
        resolve(res.tempFilePath);
      },
      fail: reject
    });
  });
}

Page({
  data: { ...empty, type: "course" },
  onLoad(options) {
    this.revision = 0;
    this.courseId = options.courseId || "";
    this.resourceId = options.id || "";
    this.type = ["materials", "homework"].includes(options.type) ? options.type : "course";
    this.setData({ type: this.type });
    if (wx.hideShareMenu) wx.hideShareMenu();
  },
  onShow() {
    discard(this.document);
    this.document = "";
    this.reload();
  },
  resource(suffix = "") {
    return "/" + this.type + "/" + encodeURIComponent(this.resourceId) + suffix + demo.query({ courseId: this.courseId });
  },
  async reload() {
    this.clearView();
    const revision = this.revision;
    try {
      const status = await getApp().customerStatus();
      if (revision !== this.revision) return;
      if (!demo.token()) return this.leave(401);
      if (!status.canDemo || !status.customerId || (this.customerId && status.customerId !== this.customerId)) {
        return this.leave(403);
      }
      this.customerId = status.customerId;
      if (!this.courseId || (this.type !== "course" && !this.resourceId)) throw { statusCode: 404 };
      if (this.type === "course") {
        const detail = await demo.call("/study/" + encodeURIComponent(this.courseId));
        if (revision !== this.revision) return;
        this.setData({ loading: false, title: detail.course.name, sections: catalog(detail) });
        return;
      }
      const content = await demo.call(this.resource());
      if (revision !== this.revision) return;
      this.stopSecurity = activateContentSecurity({
        targetType: this.type === "materials" ? "material" : "homework",
        targetId: this.resourceId,
        pagePath: "pages/demo/index",
        sendEvent: (options) => demo.call("/security/events" + demo.query({ courseId: this.courseId }), options)
          .catch((error) => this.denied(error, revision)),
        onRecordingChange: (recording) => {
          if (revision === this.revision) this.setData({ recording });
        }
      });
      const common = {
        title: content.title, loading: false, downloadable: !!content.downloadUrl,
        notice: content.securityNotice || "For personal use only. Do not share or record.",
        watermark: Array(10).fill(content.watermarkText || "Starline · Course demo")
      };
      if (this.type === "homework") {
        const questions = buildQuestions(content);
        const signature = JSON.stringify(questions);
        const previous = this.attempt && this.attempt.signature === signature ? this.attempt : null;
        this.signature = signature;
        this.attempt = null;
        this.setData({ ...common, questions: previous ? previous.questions : questions, results: previous && previous.results });
        return;
      }
      this.setData({ ...common, imageLoading: true });
      const info = await demo.call(this.resource("/preview/pages"));
      if (revision !== this.revision) return;
      if (info.imageMode && info.pageCount > 0) {
        this.setData({ pageCount: info.pageCount });
        this.loadPage(Math.min(this.lastPage || 1, info.pageCount));
      } else {
        this.setData({ imageLoading: false, previewError: "Preparing preview. Try again shortly." });
      }
    } catch (error) {
      if (this.denied(error, revision)) return;
      this.setData({ ...empty, loading: false, error: error.statusCode === 404
        ? "This content is no longer available." : "Could not load this content. Please try again." });
    }
  },
  denied(error, revision) {
    if (revision !== this.revision) return true;
    if (error.statusCode !== 401 && error.statusCode !== 403) return false;
    this.leave(error.statusCode);
    return true;
  },
  clearView() {
    this.revision++;
    if (this.stopSecurity) this.stopSecurity();
    this.stopSecurity = null;
    discard(this.data.image);
    this.setData(empty);
  },
  onHide() {
    if (this.type === "homework" && this.data.questions.length) {
      this.attempt = { signature: this.signature, questions: this.data.questions, results: this.data.results };
    }
    this.clearView();
  },
  onUnload() {
    this.clearView();
    this.attempt = this.customerId = this.signature = null;
    discard(this.document);
  },
  leave(statusCode) {
    if (this.leaving) return;
    this.leaving = true;
    if (statusCode) getApp().globalData.restoreLearning = true;
    if (this.customerId && !statusCode) {
      const key = demo.preferenceKey(this.customerId);
      wx.setStorageSync(key, { ...wx.getStorageSync(key), learning: true });
    }
    this.attempt = this.signature = this.customerId = null;
    this.clearView();
    wx.switchTab({ url: "/pages/study/index", success() {
      if (statusCode) wx.showToast({
        title: statusCode === 401 ? "Session expired. Checking sign-in." : "Demo access ended. Back to My learning.",
        icon: "none"
      });
    } });
  },
  backToLearning() {
    if (!this.data.results && this.data.questions.some((q) => q.choice || q.text || q.choices.length)) {
      wx.showModal({ title: "Leave this attempt?", content: "Your demo answers will be discarded.",
        confirmText: "Leave", cancelText: "Stay", success: (res) => { if (res.confirm) this.leave(); } });
      return;
    }
    this.leave();
  },
  openContent(event) {
    const { type, id } = event.currentTarget.dataset;
    wx.navigateTo({ url: "/pages/demo/index" + demo.query({ courseId: this.courseId, type, id }) });
  },
  turnPage(event) {
    this.loadPage(this.data.page + Number(event.currentTarget.dataset.delta));
  },
  async loadPage(page) {
    if (page < 1 || page > this.data.pageCount) return;
    const revision = this.revision;
    const version = this.imageVersion = (this.imageVersion || 0) + 1;
    this.setData({ imageLoading: true, previewError: "" });
    try {
      const image = await download(this.resource("/preview/pages/" + page));
      if (revision !== this.revision || version !== this.imageVersion) return discard(image);
      discard(this.data.image);
      this.lastPage = page;
      this.setData({ page, image, imageLoading: false });
    } catch (error) {
      if (version !== this.imageVersion || this.denied(error, revision)) return;
      this.setData({ imageLoading: false, previewError: "Unable to open this page. Try again." });
    }
  },
  async openFile(event) {
    const save = event.currentTarget.dataset.action === "download";
    if (this.data.downloading || (save ? !this.data.downloadable : this.type !== "materials")) return;
    const revision = this.revision;
    this.setData({ downloading: true });
    try {
      const filePath = await download(this.resource(save ? "/download" : "/preview"));
      if (revision !== this.revision) return discard(filePath);
      discard(this.document);
      this.document = filePath;
      await new Promise((resolve, reject) => wx.openDocument({ filePath, fileType: "pdf", showMenu: save, success: resolve, fail: reject }));
    } catch (error) {
      if (!this.denied(error, revision)) wx.showToast({ title: "File not ready. Please try again.", icon: "none" });
    } finally {
      if (revision === this.revision) this.setData({ downloading: false });
    }
  },
  chooseOption(event) {
    if (!this.data.results && !this.data.saving) answerInputs.chooseOption.call(this, event);
  },
  changeAnswer(event) {
    if (!this.data.results && !this.data.saving) answerInputs.changeAnswer.call(this, event);
  },
  async checkAnswers() {
    if (this.data.saving || this.data.results || !this.data.questions.length) return;
    const answers = this.data.questions.map(({ id, choice, choices, text }) => ({ questionId: id, choice, choices, text }));
    if (answers.some((a) => !a.choice && !a.choices.length && !a.text.trim())) {
      return wx.showToast({ title: "Please answer all questions.", icon: "none" });
    }
    const revision = this.revision;
    this.setData({ saving: true });
    try {
      const result = await demo.call(this.resource("/check"), { method: "POST", data: { answers } });
      if (revision !== this.revision) return;
      const byId = new Map(result.results.map((item) => [item.questionId, item]));
      const questions = this.data.questions.map((q) => {
        const feedback = byId.get(q.id);
        return { ...q, feedback: !feedback || !feedback.objective ? "Practice only · Not graded" : feedback.correct ? "Correct" : "Incorrect" };
      });
      this.setData({ questions, results: result, saving: false });
      wx.pageScrollTo({ scrollTop: 0 });
    } catch (error) {
      if (this.denied(error, revision)) return;
      this.setData({ saving: false });
      wx.showToast({ title: "Could not check answers. Please retry.", icon: "none" });
    }
  }
});
