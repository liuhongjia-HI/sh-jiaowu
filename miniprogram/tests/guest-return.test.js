const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

function load(name) {
  let page;
  global.Page = definition => {
    page = { ...definition, setData(patch, done) { Object.assign(this.data, patch); if (done) done(); } };
  };
  const file = require.resolve("../pages/" + name + "/index");
  delete require.cache[file];
  require(file);
  return page;
}

const pages = ["me", "notices", "tasks", "schedule", "scores", "growth", "badges", "favorites",
  "study-detail", "material-preview", "answer", "result", "notice-detail", "material-downloads", "study"];

for (const name of pages) {
  test(name + ": guest must opt in, native back never reopens login, deny returns home", async t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const storage = {}, events = [];
    let pending;
    global.getApp = () => ({ globalData: {} });
    global.wx = {
      getStorageSync: key => storage[key],
      setStorageSync: (key, value) => storage[key] = value,
      removeStorageSync: key => delete storage[key],
      login: opts => { pending = opts.success; },
      navigateTo: opts => events.push(opts.url),
      switchTab: opts => events.push(opts.url),
      request: () => assert.fail("guest sent a student request"),
      showModal: () => assert.fail("unwanted modal")
    };
    const source = load(name);
    global.getCurrentPages = () => [source];
    source.onLoad({ id: "original" });
    source.onShow();
    const settle = async () => {
      await new Promise(resolve => setImmediate(resolve));
      t.mock.timers.tick(1000);
    };
    await settle();
    assert.deepEqual(events, []);
    const template = fs.readFileSync(path.join(__dirname, "../pages", name, "index.wxml"), "utf8");
    if (name !== "study") assert.match(template, /templates\/guest.wxml/);
    const open = () => name === "study" ? source.goLogin() : source.openStudentLogin();
    open();
    const login = load("login");
    login.onLoad();
    login.onUnload();
    source.onShow();
    pending({ code: "late" });
    await settle();
    assert.deepEqual(events, ["/pages/login/index"]);
    assert.ok(source.data.guestAccess || source.data.authRequired);
    open();
    login.onLoad();
    login.bindPhone({ detail: { errMsg: "getPhoneNumber:fail user deny" } });
    pending({ code: "late" });
    await settle();
    assert.deepEqual(events, ["/pages/login/index", "/pages/login/index", "/pages/home/index"]);
    assert.equal(storage.starline_token, undefined);
  });
}

test("returning from explicit login loads the original deep link once", async () => {
  const storage = {}, urls = [];
  global.getApp = () => ({ globalData: { apiBaseUrl: "/api" } });
  global.wx = {
    getStorageSync: key => storage[key],
    setStorageSync: (key, value) => storage[key] = value,
    removeStorageSync: key => delete storage[key],
    login: opts => opts.success({ code: "bound" }),
    navigateBack: () => urls.push("back"),
    showLoading() {}, hideLoading() {},
    request(opts) {
      urls.push(opts.url);
      if (opts.url.endsWith("/auth/wechat-login")) {
        opts.success({ data: { code: 0, data: { token: "ok", user: { studentId: "student" } } } });
      }
    }
  };
  const source = load("study-detail");
  source.onLoad({ id: "course-91" });
  source.onShow();
  const login = load("login");
  global.getCurrentPages = () => [source, login];
  login.onLoad();
  await new Promise(resolve => setImmediate(resolve));
  login.onUnload();
  source.onShow();
  assert.equal(source.data.guestAccess, false);
  assert.equal(source.courseId, "course-91");
  assert.deepEqual(urls.slice(0,2), ["/api/auth/wechat-login", "back"]);
  assert.equal(urls.filter(url => url.includes("course-91")).length, 1);
});
