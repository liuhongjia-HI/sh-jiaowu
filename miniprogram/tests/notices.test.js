const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

function loadNoticesPage(requestImpl) {
  const pages = [];
  const requestPath = require.resolve("../utils/request");
  const pagePath = require.resolve("../pages/notices/index.js");
  delete require.cache[requestPath];
  delete require.cache[pagePath];
  require.cache[requestPath] = {
    id: requestPath,
    filename: requestPath,
    loaded: true,
    exports: { request: requestImpl }
  };
  global.wx = { getStorageSync: () => "student-token", switchTab() {} };
  global.Page = (definition) => pages.push(definition);
  require(pagePath);
  const definition = pages[0];
  const page = {
    data: JSON.parse(JSON.stringify(definition.data)),
    setData(patch, callback) {
      Object.assign(this.data, patch);
      callback && callback();
    }
  };
  Object.keys(definition).forEach((key) => {
    if (key !== "data") {
      page[key] = typeof definition[key] === "function" ? definition[key].bind(page) : definition[key];
    }
  });
  return page;
}

function flushPromises() {
  return new Promise((resolve) => setImmediate(resolve));
}

test("only the active account can display a direct Follow button", async () => {
  const template = fs.readFileSync(path.join(__dirname, "../pages/notices/index.wxml"), "utf8");
  assert.match(template, /wx:if="{{followUsername}}"/);
  assert.match(template, /bindtap="followOfficialAccount">Follow/);
  assert.doesNotMatch(template, /View QR Code|<official-account/);
  let rows = [{ active: false, officialAccountToFollow: "gh_other" }, { active: true }];
  const page = loadNoticesPage(async url => url === "/student/accounts" ? rows : []);
  const calls = [];
  wx.openOfficialAccountProfile = opts => calls.push(opts);
  page.onLoad();
  page.onShow();
  await flushPromises();
  page.followOfficialAccount();
  assert.equal(page.data.followUsername, "");
  assert.equal(calls.length, 0);
  rows = [{ active: true, officialAccountToFollow: "gh_target" }];
  page.onShow();
  assert.equal(page.data.followUsername, "");
  await flushPromises();
  page.followOfficialAccount();
  assert.equal(calls[0].username, "gh_target");
  assert.equal(page.data.showOfficialAccountGuide, false);
  calls[0].fail({ errMsg: "openOfficialAccountProfile:fail cancel" });
  assert.equal(page.data.showOfficialAccountGuide, false);
  page.followOfficialAccount();
  calls[1].fail({ errMsg: "not supported" });
  assert.equal(page.data.showOfficialAccountGuide, false);
  assert.equal(page.data.showFollowHelp, true);
  page.openOfficialAccountGuide();
  assert.equal(page.data.showOfficialAccountGuide, true);
  page.onHide();
  assert.equal(page.data.showOfficialAccountGuide, false);
  assert.equal(page.data.followUsername, "");
});

test("after following, wait for callback and discard the earlier unconfirmed result", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let followed = false;
  const page = loadNoticesPage(async url => url === "/student/accounts" ?
    [{ active: true, officialAccountToFollow: followed ? undefined : "gh_target" }] : []);
  wx.openOfficialAccountProfile = () => {};
  page.onLoad();
  page.onShow();
  await flushPromises();
  page.followOfficialAccount();
  page.onHide();
  page.onShow();
  await flushPromises();
  assert.equal(page.data.followUsername, "");
  followed = true;
  t.mock.timers.tick(2100);
  await flushPromises();
  assert.equal(page.data.followUsername, "");
  followed = false;
  page.onShow();
  await flushPromises();
  assert.equal(page.data.followUsername, "gh_target");
  page.followOfficialAccount();
  page.onHide();
  page.onShow();
  await flushPromises();
  t.mock.timers.tick(2100);
  await flushPromises();
  assert.equal(page.data.followUsername, "gh_target");
});

test("unknown, failed, late and switched identities do not prompt", async () => {
  let resolve;
  const page = loadNoticesPage(url => url === "/student/accounts" ?
    new Promise(r => { resolve = r; }) : Promise.resolve([]));
  page.onLoad();
  page.onShow();
  const old = resolve;
  page.onShow();
  resolve([{ active: true }]);
  old([{ active: true, officialAccountToFollow: "gh_stale" }]);
  await flushPromises();
  assert.equal(page.data.followUsername, "");
  page.onShow();
  resolve(Promise.reject(new Error("offline")));
  await flushPromises();
  assert.equal(page.data.followUsername, "");
  page.onShow();
  resolve([{ active: true, officialAccountToFollow: "gh_other" }]);
  await flushPromises();
  wx.getStorageSync = () => "another-token";
  wx.openOfficialAccountProfile = () => assert.fail("stale account");
  page.followOfficialAccount();
  assert.equal(page.data.showOfficialAccountGuide, false);
});

test("official account fallback previews the bundled QR and keeps search available after an image error", () => {
  const page = loadNoticesPage(() => Promise.resolve([]));
  const previews = [];
  const copies = [];
  global.wx.previewImage = ({ urls }) => previews.push(urls);
  global.wx.setClipboardData = ({ data }) => copies.push(data);

  page.followToken = "student-token";
  page.data.followUsername = "gh_target";
  page.followOfficialAccount();
  assert.equal(page.data.showOfficialAccountGuide, true);
  assert.ok(fs.statSync(path.join(__dirname, "..", page.data.officialAccountQrCode)).size > 0);
  page.previewOfficialAccountQrCode();
  assert.deepEqual(previews, [[page.data.officialAccountQrCode]]);
  page.onOfficialAccountQrError();
  assert.equal(page.data.officialAccountQrCode, "");
  page.previewOfficialAccountQrCode();
  assert.equal(previews.length, 1);
  page.copyOfficialAccountName();
  assert.deepEqual(copies, ["星际线Star-line"]);
  page.closeOfficialAccountGuide();
  assert.equal(page.data.showOfficialAccountGuide, false);
});

test("notice tabs switch active state and filter messages by category", async () => {
  const page = loadNoticesPage(() => Promise.resolve([
    { id: "course-1", type: "课", title: "课程调整提醒", relatedType: "schedule" },
    { id: "homework-1", type: "练", title: "英语阅读挑战已发布", relatedType: "homework" },
    { id: "system-1", type: "通知", title: "服务提醒" }
  ]));

  page.onLoad();
  await flushPromises();

  assert.equal(page.data.visibleNotices.length, 3);
  assert.deepEqual(page.data.filters.map(item => item.displayLabel), ["All", "Courses", "Homework", "System"]);
  page.changeFilter({ currentTarget: { dataset: { filter: "作业" } } });
  assert.equal(page.data.activeFilter, "作业");
  assert.deepEqual(page.data.visibleNotices.map((item) => item.id), ["homework-1"]);
  assert.equal(page.data.filters.find((item) => item.label === "作业").className, "active");

  page.changeFilter({ currentTarget: { dataset: { filter: "课程" } } });
  assert.deepEqual(page.data.visibleNotices.map((item) => item.id), ["course-1"]);

  page.changeFilter({ currentTarget: { dataset: { filter: "系统" } } });
  assert.deepEqual(page.data.visibleNotices.map((item) => item.id), ["system-1"]);
});

test("notice tab keeps an empty filtered result when that category has no messages", async () => {
  const page = loadNoticesPage(() => Promise.resolve([
    { id: "course-1", type: "课", title: "课程调整提醒" }
  ]));

  page.onLoad();
  await flushPromises();
  page.changeFilter({ currentTarget: { dataset: { filter: "作业" } } });

  assert.equal(page.data.notices.length, 1);
  assert.deepEqual(page.data.visibleNotices, []);
});

test("notice cards identify the current student by name and grade", async () => {
  const page = loadNoticesPage((path) => {
    if (path === "/student/accounts") {
      return Promise.resolve([{ name: "小星", grade: "五年级", active: true }]);
    }
    return Promise.resolve([
      { id: "homework-1", type: "练", title: "英语阅读挑战已发布", relatedType: "homework" }
    ]);
  });

  page.onLoad();
  await flushPromises();

  assert.equal(page.data.visibleNotices[0].studentDisplay, "小星 (Grade 5)");
});

test("notice tab reloads messages for the student selected in personal center", async () => {
  let selectedStudent = "student-1";
  const page = loadNoticesPage((path) => {
    if (path === "/student/accounts") {
      return Promise.resolve([
        { studentId: "student-1", name: "小星", grade: "五年级", active: selectedStudent === "student-1" },
        { studentId: "student-2", name: "小月", grade: "三年级", active: selectedStudent === "student-2" }
      ]);
    }
    return Promise.resolve(selectedStudent === "student-1"
      ? [{ id: "notice-for-student-1", title: "小星的作业提醒" }]
      : [{ id: "notice-for-student-2", title: "小月的课程提醒" }]);
  });

  page.onLoad();
  await flushPromises();
  assert.deepEqual(page.data.visibleNotices.map((item) => item.id), ["notice-for-student-1"]);
  page.onShow();

  selectedStudent = "student-2";
  page.onShow();
  await flushPromises();

  assert.equal(page.data.currentStudentName, "小月");
  assert.deepEqual(page.data.visibleNotices.map((item) => item.id), ["notice-for-student-2"]);
});

test("notice cards navigate directly to their related learning detail", async () => {
  const navigations = [];
  const tabNavigations = [];
  const page = loadNoticesPage(() => Promise.resolve([
    { id: "homework-1", relatedType: "homework", relatedId: "hw-001" },
    { id: "review-1", relatedType: "review", relatedId: "sub-001" },
    { id: "course-1", relatedType: "course", relatedId: "course-001" },
    { id: "material-1", relatedType: "material", relatedId: "material-001" },
    { id: "schedule-1", relatedType: "schedule", relatedId: "schedule-001" }
  ]));
  global.wx.navigateTo = (value) => navigations.push(value);
  global.wx.switchTab = (value) => tabNavigations.push(value);

  page.onLoad();
  await flushPromises();

  page.goNotice({ currentTarget: { dataset: { id: "homework-1" } } });
  page.goNotice({ currentTarget: { dataset: { id: "review-1" } } });
  page.goNotice({ currentTarget: { dataset: { id: "course-1" } } });
  page.goNotice({ currentTarget: { dataset: { id: "material-1" } } });
  page.goNotice({ currentTarget: { dataset: { id: "schedule-1" } } });

  assert.deepEqual(navigations.map((item) => item.url), [
    "/pages/answer/index?id=hw-001",
    "/pages/result/index?id=sub-001",
    "/pages/study-detail/index?id=course-001",
    "/pages/material-preview/index?id=material-001",
    "/pages/schedule/index"
  ]);
  assert.deepEqual(tabNavigations.map((item) => item.url), []);
});

test("notice without a related detail stays on the list and explains why", async () => {
  const toasts = [];
  const page = loadNoticesPage(() => Promise.resolve([
    { id: "system-1", type: "通知", title: "服务提醒" }
  ]));
  global.wx.showToast = (value) => toasts.push(value);
  global.wx.navigateTo = () => assert.fail("a system notice without a related object must not navigate");

  page.onLoad();
  await flushPromises();
  page.goNotice({ currentTarget: { dataset: { id: "system-1" } } });

  assert.deepEqual(toasts, [{ title: "No details available for this message", icon: "none" }]);
});

test("notice header only identifies the student selected in personal center", async () => {
  const page = loadNoticesPage((path) => {
    if (path === "/student/accounts") {
      return Promise.resolve([
        { studentId: "student-1", name: "小星", grade: "五年级", active: true },
        { studentId: "student-2", name: "小月", grade: "三年级", active: false }
      ]);
    }
    return Promise.resolve([]);
  });

  page.onLoad();
  await flushPromises();

  assert.equal(page.data.linkedStudentText, "小星 (Grade 5)");
  assert.equal(page.data.studentCount, 2);
});

test("notice summary wraps so the complete message remains visible", () => {
  const styles = fs.readFileSync(path.join(__dirname, "../pages/notices/index.wxss"), "utf8");
  const summaryRules = [...styles.matchAll(/\.notice-summary\s*\{([^}]*)\}/g)].map((match) => match[1]).join("\n");

  assert.match(summaryRules, /white-space:\s*normal/);
  assert.match(summaryRules, /overflow-wrap:\s*anywhere/);
});

test("linked student names can wrap without hiding the switch action", () => {
  const styles = fs.readFileSync(path.join(__dirname, "../pages/notices/index.wxss"), "utf8");
  const contextMainRules = [...styles.matchAll(/\.notice-student-context-main\s*\{([^}]*)\}/g)].map((match) => match[1]).join("\n");
  const nameRules = [...styles.matchAll(/\.notice-student-name\s*\{([^}]*)\}/g)].map((match) => match[1]).join("\n");

  assert.match(contextMainRules, /min-width:\s*0/);
  assert.match(nameRules, /overflow-wrap:\s*anywhere/);
});

test("opening a notice saves its read state and retains it after reload", async () => {
  let isRead = false;
  let writes = 0;
  const page = loadNoticesPage((path, options) => {
    if (path === "/student/accounts") return Promise.resolve([]);
    if (path === "/student/notices/course-1/read") {
      assert.equal(options.method, "POST");
      writes++;
      isRead = true;
      return Promise.resolve({ isRead });
    }
    return Promise.resolve([
      { id: "course-1", relatedType: "course", relatedId: "course-001", status: "已发送", isRead },
      { id: "course-2", relatedType: "course", relatedId: "course-002" }
    ]);
  });
  global.wx.navigateTo = ({ success }) => success();
  page.onLoad();
  await flushPromises();
  assert.equal(page.data.visibleNotices[0].isRead, false);
  page.changeFilter({ currentTarget: { dataset: { filter: "课程" } } });
  page.goNotice({ currentTarget: { dataset: { id: "course-1" } } });
  await flushPromises();
  assert.deepEqual(page.data.visibleNotices.map((item) => item.isRead), [true, false]);
  page.goNotice({ currentTarget: { dataset: { id: "course-1" } } });
  await flushPromises();
  assert.equal(writes, 1);
  page.loadNotices();
  await flushPromises();
  assert.deepEqual(page.data.visibleNotices.map((item) => item.isRead), [true, false]);
});

test("failed navigation does not mark a notice read", async () => {
  let writes = 0;
  const page = loadNoticesPage((path, options) => {
    if (options && options.method === "POST") writes++;
    return Promise.resolve([{ id: "course-1", relatedType: "course", relatedId: "course-001" }]);
  });
  global.wx.navigateTo = () => {};
  page.onLoad();
  await flushPromises();
  page.goNotice({ currentTarget: { dataset: { id: "course-1" } } });
  await flushPromises();
  assert.equal(writes, 0);
  assert.equal(page.data.visibleNotices[0].isRead, false);
});

test("failed read-state save keeps the message unread and allows retry", async () => {
  let writes = 0;
  const page = loadNoticesPage((path, options) => {
    if (options && options.method === "POST") {
      writes++;
      return writes === 1 ? Promise.reject(new Error("network error")) : Promise.resolve({ isRead: true });
    }
    return Promise.resolve([{ id: "course-1", relatedType: "course", relatedId: "course-001" }]);
  });
  global.wx.navigateTo = ({ success }) => success();
  page.onLoad();
  await flushPromises();
  page.goNotice({ currentTarget: { dataset: { id: "course-1" } } });
  await flushPromises();
  assert.equal(page.data.visibleNotices[0].isRead, false);
  page.goNotice({ currentTarget: { dataset: { id: "course-1" } } });
  await flushPromises();
  assert.equal(page.data.visibleNotices[0].isRead, true);
});

test("read filters combine with category and batch read updates badges only after success", async () => {
  let fail = true;
  const notices = [
    { id: "c1", relatedType: "course", isRead: false },
    { id: "c2", relatedType: "course", isRead: true },
    { id: "h1", relatedType: "homework", isRead: false }
  ];
  const page = loadNoticesPage((path) => {
    if (path === "/student/accounts") return Promise.resolve([]);
    if (path === "/student/notices/read-all") {
      return fail ? Promise.reject(new Error("offline")) : Promise.resolve(notices.map(n => ({ ...n, isRead: true })));
    }
    return Promise.resolve(notices);
  });
  const badges = [];
  global.wx.setTabBarBadge = ({ text }) => badges.push(text);
  global.wx.removeTabBarBadge = () => badges.push("0");
  await page.loadNotices();
  page.changeFilter({ currentTarget: { dataset: { filter: "课程" } } });
  page.changeReadFilter({ currentTarget: { dataset: { filter: "未读" } } });
  assert.deepEqual(page.data.visibleNotices.map(n => n.id), ["c1"]);
  assert.equal(page.data.unreadCount, 2);
  await page.markAllRead();
  assert.equal(page.data.unreadCount, 2);
  assert.equal(page.data.markingAll, false);
  fail = false;
  await page.markAllRead();
  assert.equal(page.data.unreadCount, 0);
  assert.equal(page.data.visibleNotices.length, 0);
  assert.equal(badges.at(-1), "0");
  page.changeReadFilter({ currentTarget: { dataset: { filter: "已读" } } });
  assert.equal(page.data.visibleNotices.length, 2);
});
