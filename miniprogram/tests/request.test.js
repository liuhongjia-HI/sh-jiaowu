const assert = require("node:assert/strict");
const test = require("node:test");

function loadRequestWithWx(wxMock, pages = [], appMock = null) {
  delete require.cache[require.resolve("../utils/request")];
  global.wx = wxMock;
  global.getApp = () => appMock || ({ globalData: { apiBaseUrl: "https://api.example.com/api" } });
  global.getCurrentPages = () => pages;
  return require("../utils/request").request;
}

test("request prefixes student API path and sends stored token", async () => {
  const calls = [];
  const wxMock = {
    getStorageSync(key) {
      return key === "starline_token" ? "student-token" : "";
    },
    showLoading(args) {
      calls.push(["showLoading", args]);
    },
    hideLoading() {
      calls.push(["hideLoading"]);
    },
    request(options) {
      calls.push(["request", options]);
      options.success({ statusCode: 200, data: { code: 0, message: "ok", data: { name: "home" } } });
      options.complete();
    }
  };
  const request = loadRequestWithWx(wxMock);

  const data = await request("/student/home");
  const requestCall = calls.find((item) => item[0] === "request")[1];

  assert.deepEqual(data, { name: "home" });
  assert.equal(requestCall.url, "https://api.example.com/api/student/home");
  assert.equal(requestCall.method, "GET");
  assert.equal(requestCall.header.Authorization, "Bearer student-token");
  assert.equal(calls.filter((item) => item[0] === "hideLoading").length, 1);
});

test("request turns wx network failures into one actionable user-facing error", async () => {
  const calls = [];
  const wxMock = {
    getStorageSync() {
      return "";
    },
    showLoading() {},
    hideLoading() {},
    showToast(args) {
      calls.push(["showToast", args]);
    },
    request(options) {
      options.fail({ errMsg: "request:fail url not in domain list" });
      options.complete();
    }
  };
  const request = loadRequestWithWx(wxMock);

  await assert.rejects(
    () => request("/auth/wechat-login", { method: "POST" }),
    (error) => error.message === "Connection failed. Check your network and try again." && error.userNotified === true
  );

  assert.deepEqual(calls, [[
    "showToast",
    { title: "Connection failed. Check your network and try again.", icon: "none" }
  ]]);
});

test("auth API unauthorized response does not trigger global login redirect", async () => {
  const calls = [];
  const wxMock = {
    getStorageSync() {
      return "";
    },
    showLoading() {},
    hideLoading() {},
    showToast(args) {
      calls.push(["showToast", args]);
    },
    navigateTo(args) {
      calls.push(["navigateTo", args.url]);
    },
    request(options) {
      calls.push(["request", options.url, options.data]);
      options.success({ statusCode: 401, data: { code: 401, message: "微信账号未绑定" } });
      options.complete();
    }
  };
  const request = loadRequestWithWx(wxMock, [{ route: "pages/login/index" }]);

  await assert.rejects(() => request("/auth/wechat-login", { method: "POST", data: { code: "wx-code" } }), /微信账号未绑定/);

  assert.deepEqual(calls.find((item) => item[0] === "request"), [
    "request",
    "https://api.example.com/api/auth/wechat-login",
    { code: "wx-code" }
  ]);
  assert.equal(calls.some((item) => item[0] === "navigateTo"), false);
  assert.equal(calls.some((item) => item[0] === "showToast"), false);
});

test("concurrent visitor requests never navigate, remember a destination or send student data", async () => {
  const calls = [];
  const track = () => calls.push("unexpected");
  const request = loadRequestWithWx({
    getStorageSync: () => "", request: track, setStorageSync: track, navigateTo: track,
    redirectTo: track, showToast: track, reLaunch: track
  }, [{ route: "pages/tasks/index" }]);
  await Promise.all(["/student/home", "/student/tasks"].map(path => assert.rejects(request(path), /log in/i)));
  assert.deepEqual(calls, []);
});

function session() {
  const storage = { starline_token: "original", starline_student_id: "a", starline_after_login: "/pages/tasks/index", draft: "saved" };
  const pages = [], sent = [], messages = [];
  const request = loadRequestWithWx({
    getStorageSync: key => storage[key], setStorageSync: (key, value) => storage[key] = value,
    removeStorageSync: key => delete storage[key], showToast: e => messages.push(e.title),
    request: e => sent.push(e), reLaunch: e => pages.push(e.url)
  }, [], { globalData: { apiBaseUrl: "/api" }, ensureLogin: () => assert.fail("silent login") });
  return { storage, pages, sent, messages, request };
}

test("one expired session returns to guest home once, without silent login", async () => {
  const { request, sent, storage, pages } = session();
  const results = [1,2].map(() => assert.rejects(request("/student/home", { silent: true })));
  for (const call of sent) call.success({ statusCode: 401, data: { code: 401 } });
  await Promise.all(results);
  assert.deepEqual(pages, ["/pages/home/index"]);
  assert.deepEqual(storage, { draft: "saved", starline_onboarding_seen: "1" });
});

test("old account-switch results and stale 401 cannot overwrite the new session", async () => {
  for (const code of [0, 401]) {
    const { request, sent, storage, pages } = session();
    const result = request("/student/accounts/b/switch", { silent: true, method: "POST" });
    storage.starline_token = "new";
    sent[0].success({ data: { code, data: { token: "late" } } });
    await assert.rejects(result, /Account changed/);
    assert.equal(storage.starline_token, "new");
    assert.deepEqual(pages, []);
  }
});

test("logout clears local identity immediately and revokes only the original bearer even when offline", async () => {
  const { storage, sent, pages, messages } = session();
  require("../utils/request").logout();
  assert.deepEqual(storage, { draft: "saved", starline_onboarding_seen: "1" });
  assert.deepEqual(pages, ["/pages/home/index"]);
  assert.equal(sent[0].url, "/api/auth/logout");
  assert.equal(sent[0].method, "POST");
  assert.equal(sent[0].header.Authorization, "Bearer original");
  sent[0].fail({});
  await new Promise(resolve => setImmediate(resolve));
  assert.match(messages[0], /locally/);
});
