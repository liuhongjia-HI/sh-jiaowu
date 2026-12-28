const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const SUBSCRIBE_TEMPLATE_ID = "vePubb0t7OgxNsZA0J3s60urpzf8_XJjLH4JhPynHd0";

function loadHomePage(requestImpl, wxMock = {}, appMock = {}) {
  const pages = [];
  const requestPath = require.resolve("../utils/request");
  const pagePath = require.resolve("../pages/home/index.js");
  delete require.cache[requestPath];
  delete require.cache[pagePath];
  require.cache[requestPath] = {
    id: requestPath,
    filename: requestPath,
    loaded: true,
    exports: { request: requestImpl }
  };
  global.wx = wxMock;
  global.getApp = () => appMock;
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

test("home does not render a course card that duplicates today's todos", () => {
  const template = fs.readFileSync(path.join(__dirname, "../pages/home/index.wxml"), "utf8");

  assert.doesNotMatch(template, /home-course-swiper/);
  assert.doesNotMatch(template, /class="home-banner"/);
});

test("home renders learning reminder as a standalone prompt instead of a todo card", () => {
  const template = fs.readFileSync(path.join(__dirname, "../pages/home/index.wxml"), "utf8");

  assert.match(template, /class="subscribe-prompt"/);
  assert.match(template, /bindtap="requestLearningSubscribe"/);
  assert.match(template, /todo-action.*›/);
  assert.doesNotMatch(template, /item\.type === 'subscribe'/);
});

test("home empty course card provides a teacher-contact activation path without progress details", async () => {
  const page = loadHomePage(() => Promise.resolve({
    student: { id: "stu-001", openedPackages: [] },
    continueCourse: {}, pendingHomework: [], materials: [], notices: []
  }), {
    getStorageSync() { return "token"; }
  });

  page.loadHome();
  await flushPromises();

  assert.equal(page.data.courseSlides.length, 1);
  assert.equal(page.data.courseSlides[0].hasCourse, false);
  assert.equal(page.data.courseSlides[0].actionText, "Activate Courses");
  assert.match(page.data.courseSlides[0].meta, /teacher or school office/);
});

test("home empty course card opens activation guidance instead of navigating to study", () => {
  const calls = [];
  const page = loadHomePage(() => Promise.resolve({}), {
    getStorageSync() { return "token"; },
    showModal(args) { calls.push(["showModal", args]); },
    switchTab(args) { calls.push(["switchTab", args.url]); }
  });

  page.goStudyDetail({ currentTarget: { dataset: {} } });

  assert.equal(calls[0][0], "showModal");
  assert.equal(calls[0][1].title, "Activate Courses");
  assert.match(calls[0][1].content, /teacher or school office/);
  assert.equal(calls.some((item) => item[0] === "switchTab"), false);
});

test("home no longer renders the redundant learning service section", () => {
  const page = loadHomePage(() => Promise.resolve({}), {
    getStorageSync() { return ""; }
  });
  const template = fs.readFileSync(path.join(__dirname, "../pages/home/index.wxml"), "utf8");

  assert.equal(page.data.serviceHighlights, undefined);
  assert.doesNotMatch(template, /Starline 学习服务/);
  assert.doesNotMatch(template, /serviceHighlights/);
});

test("home removes the duplicate top search icon and course card", () => {
  const template = fs.readFileSync(path.join(__dirname, "../pages/home/index.wxml"), "utf8");

  assert.doesNotMatch(template, /home-search-mark/);
  assert.doesNotMatch(template, /banner-progress-row/);
  assert.doesNotMatch(template, /banner-empty-tip/);
});

test("home page greeting follows the current local hour", () => {
  const page = loadHomePage(() => Promise.resolve({}));

  page.refreshGreeting(new Date(2026, 7, 23, 8, 52));
  assert.equal(page.data.greeting, "Good morning");
  page.refreshGreeting(new Date(2026, 7, 23, 12, 0));
  assert.equal(page.data.greeting, "Hello");
  page.refreshGreeting(new Date(2026, 7, 23, 15, 0));
  assert.equal(page.data.greeting, "Good afternoon");
  page.refreshGreeting(new Date(2026, 7, 23, 20, 0));
  assert.equal(page.data.greeting, "Good evening");
});

test("home page opens directly for a visitor and still loads promo banners", async () => {
  const calls = [];
  const page = loadHomePage((path) => {
    calls.push(path);
    return Promise.resolve(path === "/student/banners"
      ? [{ id: "visitor-banner", imageUrl: "/visitor.jpg", linkType: "none", linkValue: "" }]
      : {});
  }, {
    getStorageSync() {
      return "";
    }
  });

  page.onLoad();
  await flushPromises();

  assert.equal(page.data.visitorMode, true);
  assert.deepEqual(page.data.home, {});
  assert.equal(page.data.loading, false);
  assert.deepEqual(calls, ["/student/banners"]);
  assert.equal(page.data.promoBanners.length, 1);
});

test("returning to home refreshes the current course after a calendar switch", async () => {
  let course = { id: "q1", name: "S1Q1" };
  const page = loadHomePage((path) => Promise.resolve(path === "/student/home" ? { courses: [course] } : []), {
    getStorageSync: (key) => key === "starline_token" ? "token" : ""
  });
  page.onLoad();
  await new Promise(setImmediate);
  assert.equal(page.data.continueCourse.id, "q1");

  course = { id: "q2", name: "S1Q2" };
  page.onShow();
  await new Promise(setImmediate);
  assert.equal(page.data.continueCourse.id, "q2");
});

test("home page routes an unauthenticated visitor to parent onboarding once", () => {
  const navigations = [];
  const storage = {};
  const page = loadHomePage(() => Promise.resolve({}), {
    getStorageSync(key) {
      return storage[key] || "";
    },
    setStorageSync(key, value) {
      storage[key] = value;
    },
    navigateTo(args) {
      navigations.push(["navigateTo", args.url]);
    },
    reLaunch(args) {
      navigations.push(["reLaunch", args.url]);
    }
  });

  page.onLoad();
  page.onShow();

  assert.deepEqual(navigations, [["navigateTo", "/pages/parent-onboarding/index"]]);
  assert.equal(page.data.onboardingRedirected, true);
  assert.equal(storage.starline_onboarding_seen, "1");
});

test("home page does not bounce a returning visitor back into onboarding", () => {
  const navigations = [];
  const page = loadHomePage(() => Promise.resolve({}), {
    getStorageSync(key) {
      return key === "starline_onboarding_seen" ? "1" : "";
    },
    navigateTo(args) {
      navigations.push(["navigateTo", args.url]);
    },
    reLaunch(args) {
      navigations.push(["reLaunch", args.url]);
    }
  });

  page.onLoad();
  page.onShow();

  assert.deepEqual(navigations, []);
  assert.equal(page.data.visitorMode, true);
  assert.equal(page.data.onboardingRedirected, false);
});

test("visitor home offers an explicit path to login", () => {
  const template = fs.readFileSync(path.join(__dirname, "../pages/home/index.wxml"), "utf8");
  assert.match(template, /wx:if="\{\{visitorMode\}\}"/);
  assert.match(template, /bindtap="goLogin"/);
});

test("home page does not route an authenticated student to parent onboarding", () => {
  const navigations = [];
  const page = loadHomePage(() => Promise.resolve({}), {
    getStorageSync() {
      return "student-token";
    },
    reLaunch(args) {
      navigations.push(args.url);
    }
  });

  page.onLoad();

  assert.deepEqual(navigations, []);
});

test("home page greeting uses the student's nickname, name, then a friendly fallback", async () => {
  const students = [
    { nickname: "小星", name: "王同学" },
    { nickname: "微信用户", name: "李同学" },
    {}
  ];
  let index = 0;
  const page = loadHomePage((path) => Promise.resolve(path === "/student/home" ? { student: students[index++] || {} } : []), {
    getStorageSync() {
      return "";
    }
  });

  page.loadHome();
  await flushPromises();
  assert.equal(page.data.greetingName, "小星");

  page.loadHome();
  await flushPromises();
  assert.equal(page.data.greetingName, "李同学");

  page.loadHome();
  await flushPromises();
  assert.equal(page.data.greetingName, "Student");
});

test("home page renders today todos and classroom feedback from student home", async () => {
  const page = loadHomePage(() => Promise.resolve({
    student: { id: "stu-001", grade: "五年级", openedPackages: ["英语套餐"] },
    continueCourse: { id: "course-001", name: "五年级英语S1Q1课程", grade: "五年级", subject: "英语", chapterCount: 8 },
    continueProgress: 50,
    pendingHomework: [],
    materials: [],
    notices: [],
    todayTodos: [
      { id: "todo-homework-1", type: "homework", title: "英语阅读挑战", summary: "截止 2026-12-31", actionText: "去完成", path: "/pages/answer/index?id=hw-1", status: "待完成" },
      { id: "todo-subscribe", type: "subscribe", title: "开启学习提醒", summary: "接收提醒", actionText: "开启提醒", status: "建议开启" }
    ],
    classroomFeedback: [
      {
        id: "feedback-sub-1",
        courseName: "五年级英语S1Q1课程",
        lessonTitle: "英语阅读挑战",
        teacherName: "英语老师",
        performance: "本次掌握扎实，表达和准确率表现稳定。",
        focus: "关键词找得准确。",
        nextStep: "保持当前节奏。",
        score: 95,
        relatedSubmissionId: "sub-1"
      }
    ],
    subscriptionReminder: { title: "学习提醒", summary: "开启后接收提醒", actionText: "开启提醒", templateIds: [SUBSCRIBE_TEMPLATE_ID] }
  }), {
    getStorageSync() {
      return "";
    }
  });

  page.loadHome();
  await flushPromises();

  assert.equal(page.data.loading, false);
  assert.equal(page.data.todoItems.length, 1);
  assert.equal(page.data.todoItems[0].icon, "✍️");
  assert.equal(page.data.showSubscribePrompt, true);
  assert.equal(page.data.feedbackItems.length, 1);
  assert.equal(page.data.feedbackItems[0].score, 95);
  assert.equal(page.data.subscriptionReminder.actionText, "开启提醒");
});

test("home page shows two todos at a time and groups the rest for rotation", async () => {
  const todos = Array.from({ length: 6 }, (_, index) => ({
    id: `todo-${index + 1}`,
    type: "homework",
    title: `练习 ${index + 1}`,
    actionText: "去完成",
    status: "待完成"
  }));
  const page = loadHomePage(() => Promise.resolve({
    student: { id: "stu-001", openedPackages: ["英语套餐"] },
    todayTodos: todos,
    pendingHomework: [], materials: [], notices: [], classroomFeedback: [],
    subscriptionReminder: { enabled: true }
  }), { getStorageSync() { return "token"; } });

  page.loadHome();
  await flushPromises();

  assert.equal(page.data.todoItems.length, 6);
  assert.equal(page.data.showSubscribePrompt, false);
  assert.equal(page.data.todoGroups.length, 3);
  assert.deepEqual(page.data.visibleTodoGroup.map((item) => item.id), ["todo-1", "todo-2"]);
  page.onHide();
});

test("home page exposes every course for swipeable banner cards", async () => {
  const calls = [];
  const page = loadHomePage((path) => Promise.resolve(path === "/student/home" ? {
    student: { id: "stu-001", openedPackages: ["英语套餐"] },
    courses: [
      { id: "course-001", name: "五年级英语", grade: "五年级", subject: "英语", lessonCount: 8, progress: 25 },
      { id: "course-002", name: "五年级地理", grade: "五年级", subject: "地理", lessonCount: 6, progress: 60 }
    ],
    continueCourse: { id: "course-001", name: "五年级英语" },
    continueProgress: 25,
    pendingHomework: [], materials: [], notices: []
  } : []), {
    getStorageSync() { return ""; },
    navigateTo(args) { calls.push(args.url); }
  });

  page.loadHome();
  await flushPromises();

  assert.equal(page.data.courses.length, 2);
  assert.equal(page.data.courseSlides.length, 2);
  assert.equal(page.data.courseSlides[1].progress, 60);
  page.changeCourse({ detail: { current: 1 } });
  assert.equal(page.data.continueCourse.id, "course-002");
  assert.equal(page.data.progressPercent, 60);
  page.goStudyDetail({ currentTarget: { dataset: { courseId: "course-002" } } });
  assert.equal(calls[0], "/pages/study-detail/index?id=course-002");
});

test("home page shortcut labels use commercial learning actions", () => {
  const page = loadHomePage(() => Promise.resolve({}), {
    getStorageSync() {
      return "";
    }
  });
  const labels = page.data.shortcuts.map((item) => item.label);

  assert(labels.includes("Schedule"));
  assert(labels.includes("Class Feedback"));
  assert.equal(labels.includes("1V1/课表"), false);
  assert.equal(labels.includes("快捷开通"), false);
});

test("home page shortcuts follow the product priority order", () => {
  const page = loadHomePage(() => Promise.resolve({}), {
    getStorageSync() {
      return "";
    }
  });

  assert.deepEqual(page.data.shortcuts.map((item) => item.label), [
    "Exercises",
    "Materials",
    "Schedule",
    "Class Feedback"
  ]);
});

test("home summary cards expose direct actions for todos, materials, and notices", () => {
  const template = fs.readFileSync(path.join(__dirname, "../pages/home/index.wxml"), "utf8");

  assert.match(template, /class="status-item"\s+data-action="tasks"\s+bindtap="handleShortcut"/);
  assert.match(template, /class="status-item"\s+data-action="study"\s+bindtap="handleShortcut"/);
  assert.match(template, /class="status-item"\s+data-action="notices"\s+bindtap="handleShortcut"/);
  assert.match(template, /<view class="status-item"\s+data-action="study"\s+bindtap="handleShortcut">\s*<view class="status-value">\{\{openedSubjectCount\}\}<\/view>\s*<view class="status-label">Course<\/view>/);
});

test("home summary card counts unique opened subjects instead of materials", async () => {
  const page = loadHomePage(() => Promise.resolve({
    student: {
      id: "stu-001",
      openedPackages: ["五年级英语S1", "五年级英语S2", "五年级数学"],
      openedSubjects: ["英语", "数学"]
    },
    courses: [
      { id: "course-001", name: "五年级英语阅读", subject: "英语" },
      { id: "course-002", name: "五年级英语听力", subject: "英文" },
      { id: "course-003", name: "五年级数学思维", subject: "数学" }
    ],
    continueCourse: {},
    pendingHomework: [],
    materials: [{ id: "mat-1" }, { id: "mat-2" }, { id: "mat-3" }, { id: "mat-4" }, { id: "mat-5" }],
    notices: []
  }), {
    getStorageSync() {
      return "token";
    }
  });

  page.loadHome();
  await flushPromises();

  assert.equal(page.data.openedSubjectCount, 2);
});

test("home summary card falls back to unique course subjects when openedSubjects is missing", async () => {
  const page = loadHomePage(() => Promise.resolve({
    student: { id: "stu-001", openedPackages: ["五年级英语S1", "五年级英语S2"] },
    courses: [
      { id: "course-001", name: "五年级英语阅读", subject: "英语" },
      { id: "course-002", name: "五年级英语听力", subject: "英文" }
    ],
    continueCourse: {},
    pendingHomework: [],
    materials: [{ id: "mat-1" }, { id: "mat-2" }, { id: "mat-3" }],
    notices: []
  }), {
    getStorageSync() {
      return "token";
    }
  });

  page.loadHome();
  await flushPromises();

  assert.equal(page.data.openedSubjectCount, 1);
});

test("home page displays unopened subject recommendations", async () => {
  const page = loadHomePage((path) => {
    if (path === "/student/recommendations") {
      return Promise.resolve([{
        teacherName: "王老师",
        teacherIntro: "教学范围：五年级 · 英语",
        questionCount: 8,
        homeworkCount: 2,
        grade: "五年级",
        semester: "S1",
        subject: "英语",
        courseCount: 2,
        materialCount: 3,
        contentSamples: ["阅读课程", "阅读讲义"],
        recommendationReason: "同学习空间推荐",
        summary: "提升阅读理解能力"
      }]);
    }
    return Promise.resolve({
      student: { id: "stu-001", grade: "五年级", openedPackages: ["英语套餐"] },
      continueCourse: {}, pendingHomework: [], materials: [], notices: []
    });
  }, {
    getStorageSync() {
      return "";
    }
  });

  page.loadHome();
  await flushPromises();
  await flushPromises();

  assert.equal(page.data.recommendations.length, 1);
  assert.equal(page.data.displayedRecommendations[0].subject, "英语");
  assert.equal(page.data.displayedRecommendations[0].teacherName, "王老师");
  assert.equal(page.data.visibleRecommendations[0].recommendationReason, "同学习空间推荐");
});

test("home page does not expose a seven-day trial action", async () => {
  const calls = [];
  const page = loadHomePage((path, options) => {
    calls.push(["request", path, options && options.method, options && options.data]);
    return Promise.resolve({ student: {}, trial: { state: "eligible", remainingDays: 7 } });
  }, {
    getStorageSync() { return ""; }
  });

  page.loadHome();
  await flushPromises();
  await flushPromises();

  assert.equal(page.startTrial, undefined);
  assert.equal(calls.some((item) => item[1] === "/student/trial/start"), false);
});

test("home page guides student to contact teacher for recommendation", () => {
  const calls = [];
  const page = loadHomePage(() => Promise.resolve({}), {
    getStorageSync() {
      return "";
    },
    showModal(args) {
      calls.push(args);
    }
  });

  page.contactTeacher({ currentTarget: { dataset: { name: "英语阅读提升" } } });

  assert.equal(calls[0].title, "Contact Teacher");
  assert.match(calls[0].content, /英语阅读提升/);
});

test("home page feedback shortcut opens latest classroom feedback", () => {
  const calls = [];
  const page = loadHomePage(() => Promise.resolve({}), {
    getStorageSync() {
      return "";
    },
    navigateTo(args) {
      calls.push(["navigateTo", args.url]);
    },
    showToast(args) {
      calls.push(["showToast", args.title]);
    }
  });
  page.setData({
    feedbackItems: [{ relatedSubmissionId: "sub-feedback-1" }]
  });

  page.handleShortcut({ currentTarget: { dataset: { action: "feedback" } } });

  assert.deepEqual(calls[0], ["navigateTo", "/pages/result/index?id=sub-feedback-1"]);
});

test("home page derives today todos when student home has legacy fields only", async () => {
  const page = loadHomePage(() => Promise.resolve({
    student: { id: "stu-001", grade: "五年级", openedPackages: ["英语套餐"] },
    continueCourse: { id: "course-001", name: "五年级英语S1Q1课程", grade: "五年级", subject: "英语", chapterCount: 8 },
    continueProgress: 50,
    pendingHomework: [
      { id: "hw-1", title: "英语阅读挑战", course: "五年级英语S1Q1课程", deadline: "2027-01-15", studentStatus: "待完成", questionCount: 2 }
    ],
    materials: [],
    notices: []
  }), {
    getStorageSync() {
      return "";
    }
  });

  page.loadHome();
  await flushPromises();

  assert.equal(page.data.todoItems.length, 2);
  assert.equal(page.data.todoItems[0].type, "homework");
  assert.equal(page.data.todoItems[0].title, "英语阅读挑战");
  assert.equal(page.data.todoItems[1].type, "schedule");
  assert.equal(page.data.showSubscribePrompt, true);
  assert.equal(page.data.todoItems.some((item) => item.type === "subscribe"), false);
});

test("home page requests mini program subscription messages from todo action", async () => {
  const calls = [];
  const page = loadHomePage((path, options) => {
    calls.push(["request", path, options && options.data]);
    return Promise.resolve({ title: "学习提醒", actionText: "已开启", templateIds: [SUBSCRIBE_TEMPLATE_ID] });
  }, {
    getStorageSync() {
      return "";
    },
    setStorageSync(key, value) {
      calls.push(["setStorageSync", key, value]);
    },
    requestSubscribeMessage(args) {
      calls.push(["requestSubscribeMessage", args.tmplIds]);
      args.success({ [SUBSCRIBE_TEMPLATE_ID]: "accept" });
    },
    showToast(args) {
      calls.push(["showToast", args.title]);
    }
  }, {
    globalData: { subscribeTemplateIds: [SUBSCRIBE_TEMPLATE_ID] }
  });
  page.setData({
    todoItems: [{ id: "todo-subscribe", type: "subscribe" }],
    showSubscribePrompt: true,
    subscriptionReminder: { title: "学习提醒", actionText: "开启提醒", templateIds: [SUBSCRIBE_TEMPLATE_ID] }
  });

  page.handleTodo({ currentTarget: { dataset: { type: "subscribe" } } });
  await flushPromises();
  await flushPromises();

  assert.deepEqual(calls.find((item) => item[0] === "requestSubscribeMessage"), ["requestSubscribeMessage", [SUBSCRIBE_TEMPLATE_ID]]);
  assert.deepEqual(calls.find((item) => item[0] === "request"), ["request", "/student/subscription", { templateIds: [SUBSCRIBE_TEMPLATE_ID] }]);
  assert.deepEqual(calls.find((item) => item[0] === "setStorageSync"), ["setStorageSync", "starline_subscribe_enabled", "1"]);
  assert.equal(page.data.subscribeEnabled, true);
  assert.equal(page.data.showSubscribePrompt, false);
  assert.equal(page.data.todoItems.length, 0);
});

test("home page opens notice tab when mini program subscribe templates are not configured", () => {
  const calls = [];
  const page = loadHomePage(() => Promise.resolve({}), {
    getStorageSync() {
      return "";
    },
    showToast(args) {
      calls.push(["showToast", args.title]);
    },
    switchTab(args) {
      calls.push(["switchTab", args.url]);
    }
  }, {
    globalData: { subscribeTemplateIds: [] }
  });
  page.setData({
    subscriptionReminder: { title: "学习提醒", actionText: "查看通知", templateIds: [] }
  });

  page.handleTodo({ currentTarget: { dataset: { type: "subscribe" } } });

  assert.deepEqual(calls.find((item) => item[0] === "showToast"), ["showToast", "Reminders are being set up. Check Messages for now."]);
  assert.deepEqual(calls.find((item) => item[0] === "switchTab"), ["switchTab", "/pages/notices/index"]);
});

test("home page loads promo banners and resolves image urls against the api origin", async () => {
  const page = loadHomePage((path) => {
    if (path === "/student/banners") {
      return Promise.resolve([
        { id: "banner-1", imageUrl: "/api/banners/images/banner-1.jpg", linkType: "none", linkValue: "" }
      ]);
    }
    return Promise.resolve({});
  }, {}, { globalData: { apiBaseUrl: "https://gate.starlineeducation.com.cn/api" } });

  page.loadPromoBanners();
  await flushPromises();

  assert.equal(page.data.promoBanners.length, 1);
  assert.equal(page.data.promoBanners[0].imageUrl, "https://gate.starlineeducation.com.cn/api/banners/images/banner-1.jpg");
});

test("home page promo banner tap navigates to an in-app page", async () => {
  const calls = [];
  const page = loadHomePage((path) => {
    if (path === "/student/banners") {
      return Promise.resolve([{ id: "banner-1", imageUrl: "/img.jpg", linkType: "page", linkValue: "/pages/study/index" }]);
    }
    return Promise.resolve({});
  }, {
    switchTab(args) {
      calls.push(["switchTab", args.url]);
    },
    navigateTo(args) {
      calls.push(["navigateTo", args.url]);
    }
  });

  page.loadPromoBanners();
  await flushPromises();
  page.handlePromoBannerTap({ currentTarget: { dataset: { id: "banner-1" } } });

  assert.deepEqual(calls, [["switchTab", "/pages/study/index"]]);
});

test("home page promo banner tap copies an external link instead of failing silently", async () => {
  const calls = [];
  const page = loadHomePage((path) => {
    if (path === "/student/banners") {
      return Promise.resolve([{ id: "banner-1", imageUrl: "/img.jpg", linkType: "url", linkValue: "https://example.com/promo" }]);
    }
    return Promise.resolve({});
  }, {
    setClipboardData(args) {
      calls.push(["setClipboardData", args.data]);
      args.success && args.success();
    },
    showToast(args) {
      calls.push(["showToast", args.title]);
    }
  });

  page.loadPromoBanners();
  await flushPromises();
  page.handlePromoBannerTap({ currentTarget: { dataset: { id: "banner-1" } } });

  assert.deepEqual(calls, [
    ["setClipboardData", "https://example.com/promo"],
    ["showToast", "Link copied. Open it in your browser."]
  ]);
});

test("home page ignores promo banner requests that fail instead of breaking the page", async () => {
  const page = loadHomePage((path) => {
    if (path === "/student/banners") {
      return Promise.reject(new Error("network error"));
    }
    return Promise.resolve({});
  });

  page.loadPromoBanners();
  await flushPromises();

  assert.deepEqual(page.data.promoBanners, []);
});

test("recommendations rotate at most two subjects and stop when hidden", () => {
 const originalSet = global.setInterval, originalClear = global.clearInterval;
 let rotate, stopped = 0;
 global.setInterval = (fn) => { rotate = fn; return 99; };
 global.clearInterval = () => { stopped++; };
 try {
  const page = loadHomePage(() => Promise.resolve([]));
  page.setData({ recommendations: ["地理", "科学", "英文"].map(subject => ({subject,grade:"五年级"})) });
  page.applySearch();
  assert.deepEqual(page.data.displayedRecommendations.map(x=>x.subject), ["地理","科学"]);
  rotate();
  assert.deepEqual(page.data.displayedRecommendations.map(x=>x.subject), ["英文","地理"]);
  page.setData({keyword:"科学"});
  page.applySearch();
  assert.deepEqual(page.data.displayedRecommendations.map(x=>x.subject), ["科学"]);
  page.onHide();
  assert.ok(stopped > 0);
  assert.equal(page.recommendationRotationTimer, null);
 } finally { global.setInterval=originalSet; global.clearInterval=originalClear; }
});

test("visitor can always open Starline and the public article even if configured as a page", () => {
  const template = fs.readFileSync(path.join(__dirname, "../pages/home/index.wxml"), "utf8");
  assert.match(template, /url="\/pages\/starline-intro\/index"/);
  const url = "https://mp.weixin.qq.com/s/article";
  const calls = [];
  const page = loadHomePage(() => assert.fail(), {
    navigateTo: args => calls.push(args.url),
    openOfficialAccountArticle(args) { calls.push(args.url); args.fail(); }
  });
  page.data.promoBanners = [{ id: 1, linkType: "page", linkValue: url }];
  page.handlePromoBannerTap({ currentTarget: { dataset: { id: 1 } } });
  assert.deepEqual(calls, [url, "/pages/starline-intro/index"]);
});
