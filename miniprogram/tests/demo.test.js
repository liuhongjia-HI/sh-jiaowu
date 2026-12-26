const assert = require("node:assert/strict");
const test = require("node:test");
const demo = require("../utils/demo");
const tick = () => new Promise(setImmediate);
const status = { customerId: "customer-A", canDemo: true };
const scope = { grade: "四年级", semester: "S1", phase: "Q2", level: "S" };
const options = [
  { ...scope, phase: "Q1" },
  { ...scope, hasContent: true },
  { ...scope, grade: "六年级", level: "S+", hasContent: true },
  { ...scope, grade: "七年级", level: "H", hasContent: true }
];
const event = (dataset, value) => ({ currentTarget: { dataset }, detail: { value } });

function harness(route, respond) {
  const calls = [];
  const storage = { starline_token: "normal" };
  const actions = [];
  let app, definition;
  global.wx = {
    getStorageSync: (key) => storage[key] || "",
    setStorageSync(key, value) { storage[key] = value; },
    request(options) {
      const path = options.url.split("/api/")[1];
      calls.push({ path, data: options.data });
      const reply = (data, statusCode = 200) => options.success({ statusCode, data: { code: statusCode === 200 ? 0 : statusCode, data } });
      if (path.startsWith("student/demo/security/events")) return reply({});
      respond(path, reply, options);
    },
    login({ success }) { success({ code: "fresh" }); },
    showToast: (e) => actions.push(e.title),
    showLoading() {}, hideLoading() {}, pageScrollTo() {},
    getFileSystemManager: () => ({ unlink: ({ filePath }) => actions.push("removed " + filePath) }),
    switchTab: ({ url, success }) => { actions.push(url); success(); },
    navigateTo: ({ url }) => actions.push(url)
  };
  global.App = (config) => { app = config; };
  global.getApp = () => app;
  global.Page = (config) => { definition = config; };
  for (const file of ["../app", "../pages/" + route + "/index"]) {
    delete require.cache[require.resolve(file)];
    require(file);
  }
  const page = { ...definition, data: JSON.parse(JSON.stringify(definition.data)),
    setData(patch, next) { Object.assign(this.data, patch); if (next) next(); } };
  return { app, page, storage, actions, calls };
}

test("old token renews once, first verification uses fresh WeChat credentials only", async () => {
  let verified = false;
  const { page, calls, storage } = harness("me", (path, reply, req) => {
    if (path === "auth/wechat-login") return reply({ token: "new" });
    if (path === "student/demo/status") return reply({ customerId: storage.starline_token === "new" ? "A" : "", needsVerification: true });
    assert.equal(path, "student/demo/verify");
    assert.deepEqual(req.data, { code: "fresh", phoneCode: "phone" });
    verified = true;
    reply({ customerId: "A", needsVerification: false, canDemo: false });
  });
  page.loadCustomer();
  await tick();
  assert.ok(page.data.customer.needsVerification);
  page.verifyWechat({ detail: { code: "phone" } });
  await tick();
  assert.ok(verified);
  assert.equal(calls.filter((c) => c.path === "auth/wechat-login").length, 1);
  assert.equal(page.data.customer.canDemo, false);
  assert.equal(storage.starline_token, "new");
});

test("linked filters ignore late results, keep valid Term, handle S+, H and switch back", async () => {
  let oldest;
  const { page, actions, calls, storage } = harness("study", (path, reply) => {
    if (path === "student/demo/status") return reply(status);
    if (path === "student/demo/options") return reply({ options, current: scope });
    if (path.includes("level=S+")) assert.fail("level must be URL encoded");
    if (path.endsWith("level=S")) { oldest = reply; return; }
    if (path.startsWith("student/demo/study?")) {
      const name = path.endsWith("level=S%2B") ? "English" : "Science";
      return reply({ courses: [1, 2].map((n) => ({ subject: name, id: name + n, name: name + n, canOpen: true })) });
    }
    reply([]);
  });
  page.onLoad();
  await tick();
  assert.equal(page.data.demoMode, true);
  assert.deepEqual(page.data.demoSelection.scope, scope);
  page.changeScopePicker(event({ key: "grade" }, 1));
  await tick();
  assert.equal(page.data.demoSelection.scope.level, "S+");
  page.changeScopePicker(event({ key: "grade" }, 2));
  await tick();
  oldest({ courses: [] });
  await tick();
  assert.equal(page.data.demoSelection.scope.level, "H");
  assert.equal(page.data.demoGroups[0].courses.length, 2);
  page.openDemo(event({ id: "Science2" }));
  assert.equal(actions[0], "/pages/demo/index?courseId=Science2");
  assert.ok(calls.every((c) => c.path.startsWith("student/demo/")));
  page.changeMode(event({ mode: "learning" }));
  await tick();
  assert.equal(page.data.demoMode, false);
  assert.ok(calls.some((c) => c.path === "student/study"));
  assert.equal(storage[demo.preferenceKey(status.customerId)].scope.level, "H");
  assert.equal(demo.selection(options, options[0]).alternative.phase, "Q2");
});

test("legacy backend and permission failures hide demo without clearing ordinary auth", async () => {
  for (const code of [404, 403, 503]) {
    const { page, storage, calls } = harness("study", (path, reply) => {
      if (path === "student/demo/status") return reply({}, code);
      reply([]);
    });
    page.onLoad();
    await tick();
    assert.equal(page.data.canDemo, false);
    assert.equal(storage.starline_token, "normal");
    assert.ok(calls.some((c) => c.path === "student/study"));
  }
});

test("course catalog includes direct Unit files, nested content and legacy handouts", async () => {
  const { page, actions } = harness("demo", (path, reply) => {
    if (path.endsWith("/status")) return reply(status);
    assert.equal(path, "student/demo/study/Science2");
    reply({ course: { name: "Science", curriculum: [{ id: "one", name: "Heat" }, { id: "two", parentId: "one", name: "Lab" }] },
      materials: [{ id: "m1", lessonId: "one" }, { id: "m2", lessonId: "one" }, { id: "legacy" }],
      homework: [{ id: "h1", lessonId: "two" }] });
  });
  page.onLoad({ courseId: "Science2" });
  page.onShow();
  await tick();
  assert.deepEqual(page.data.sections.map((s) => s.items.length), [2, 1, 1]);
  page.openContent(event({ type: "materials", id: "m2" }));
  assert.equal(actions[0], "/pages/demo/index?courseId=Science2&type=materials&id=m2");
});

test("image pagination revocation removes temporary file and exits without logging out", async () => {
  const { page, actions, storage, calls } = harness("demo", (path, reply) => {
    if (path.endsWith("/status")) return reply(status);
    assert.ok(path.endsWith("?courseId=c"));
    reply(path.includes("/pages") ? { imageMode: true, pageCount: 3 } : { title: "Reading" });
  });
  wx.downloadFile = ({ url, success }) => {
    assert.match(url, /\/student\/demo\/materials\/m\/preview\/pages\/[12]\?courseId=c$/);
    if (url.includes("pages/1")) success({ statusCode: 200, tempFilePath: "one.jpg" });
    else success({ statusCode: 403 });
  };
  page.onLoad({ courseId: "c", type: "materials", id: "m" });
  page.onShow();
  await tick();
  assert.equal(page.data.image, "one.jpg");
  assert.equal(page.data.downloadable, false);
  await page.openFile(event({ action: "download" }));
  page.turnPage(event({ delta: 1 }));
  await tick();
  assert.equal(storage.starline_token, "normal");
  assert.ok(actions.includes("removed one.jpg"));
  assert.ok(actions.includes("/pages/study/index"));
  assert.equal(page.data.image, "");
  assert.ok(calls.every((c) => c.path.startsWith("student/demo/")));
});

test("demo attempt checks answers once without writes, grades only objective items and clears on exit", async () => {
  const { page, calls, storage } = harness("demo", (path, reply, req) => {
    if (path.endsWith("/status")) return reply(status);
    if (path === "student/demo/homework/h?courseId=c") return reply({ questions: [
      { id: "a", type: "single", options: ["one", "two"] }, { id: "b", type: "short" }] });
    assert.equal(path, "student/demo/homework/h/check?courseId=c");
    assert.equal(req.data.answers[0].choice, "two");
    assert.equal(req.data.answers[1].text, "try");
    reply({ objectiveCount: 1, correctCount: 1, subjectiveCount: 1, results: [
      { questionId: "a", objective: true, correct: true }, { questionId: "b", objective: false }] });
  });
  page.onLoad({ courseId: "c", type: "homework", id: "h" });
  page.onShow();
  await tick();
  page.chooseOption(event({ qindex: 0, value: "two" }));
  page.changeAnswer(event({ qindex: 1 }, "try"));
  await Promise.all([page.checkAnswers(), page.checkAnswers()]);
  assert.equal(page.data.questions[0].feedback, "Correct");
  assert.match(page.data.questions[1].feedback, /Not graded/);
  assert.equal(calls.filter((c) => c.path.includes("/check?")).length, 1);
  assert.deepEqual(Object.keys(storage), ["starline_token"]);
  page.onUnload();
  assert.equal(page.data.questions.length, 0);
});

test("401 silently retries status only once, shared by concurrent callers", async () => {
  const { app, calls, storage } = harness("study", (path, reply) => {
    if (path === "auth/wechat-login") return reply({ token: "renewed" });
    reply({}, 401);
  });
  const result = await Promise.allSettled([app.customerStatus(), app.customerStatus()]);
  assert.ok(result.every((entry) => entry.status === "rejected" && entry.reason.statusCode === 401));
  assert.equal(calls.filter((c) => c.path === "auth/wechat-login").length, 1);
  assert.equal(storage.starline_token, "renewed");
});

test("demo opens only authenticated scoped PDF and single-file download; foreground rechecks access", async () => {
  let allowed = true;
  const { page, actions } = harness("demo", (path, reply) => {
    if (path.endsWith("/status")) return reply({ ...status, canDemo: allowed });
    if (path.includes("/pages?")) return reply({ imageMode: false });
    reply({ title: "Material", downloadUrl: "/api/student/demo/materials/abc/download?courseId=target" });
  });
  const urls = [], menus = [];
  wx.downloadFile = ({ url, header, success }) => {
    assert.equal(header.Authorization, "Bearer normal");
    urls.push(url.split("/api/")[1]);
    success({ statusCode: 200, tempFilePath: urls.length + ".pdf" });
  };
  wx.openDocument = ({ showMenu, success }) => { menus.push(showMenu); success(); };
  page.onLoad({ type: "materials", id: "abc", courseId: "target" });
  page.onShow();
  await tick();
  await page.openFile(event({ action: "preview" }));
  await page.openFile(event({ action: "download" }));
  assert.deepEqual(menus, [false, true]);
  assert.deepEqual(urls, ["student/demo/materials/abc/preview?courseId=target", "student/demo/materials/abc/download?courseId=target"]);
  page.onHide();
  allowed = false;
  page.onShow();
  await tick();
  assert.equal(page.data.title, "");
  assert.ok(actions.includes("removed 1.pdf") && actions.includes("removed 2.pdf"));
  assert.ok(actions.includes("/pages/study/index"));
});

test("unfinished demo answers require confirmation to switch modes and stay in memory only", async () => {
  const { page, actions, storage } = harness("demo", (path, reply) => {
    if (path.endsWith("/status")) return reply(status);
    reply({ questions: [{ id: "subjective", type: "text" }] });
  });
  page.onLoad({ type: "homework", id: "q", courseId: "c" });
  page.onShow();
  await tick();
  page.changeAnswer(event({ qindex: 0 }, "draft not submitted"));
  wx.showModal = ({ success }) => success({ confirm: false });
  page.backToLearning();
  assert.equal(page.data.questions[0].text, "draft not submitted");
  assert.deepEqual(actions, []);
  wx.showModal = ({ success }) => success({ confirm: true });
  page.backToLearning();
  assert.ok(actions.includes("/pages/study/index"));
  assert.equal(page.data.questions.length, 0);
  assert.equal(storage[demo.preferenceKey(status.customerId)].learning, true);
  assert.doesNotMatch(JSON.stringify(storage), /draft not submitted/);
});
