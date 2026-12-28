const LOGIN_RETURN_KEY = "starline_after_login";

function request(path, options = {}) {
  const token = wx.getStorageSync("starline_token");
  const protectedRequest = !options.skipAuth && !options.managedAuth && path.startsWith("/student");
  if (protectedRequest && !token) {
    return Promise.reject(new Error("Please log in and link your account first."));
  }
  const baseUrl = getApp().globalData.apiBaseUrl;
  let loading = !options.silent;
  if (loading) {
    wx.showLoading({ title: "Loading" });
  }

  function finishLoading() {
    if (!loading) {
      return;
    }
    loading = false;
    wx.hideLoading();
  }

  return new Promise((resolve, reject) => {
    wx.request({
      url: `${baseUrl}${path}`,
      method: options.method || "GET",
      data: options.data || {},
      header: {
        "content-type": "application/json",
        Authorization: token && !options.skipAuth ? `Bearer ${token}` : "",
        ...(options.header || {})
      },
      success(res) {
        if (protectedRequest && token !== wx.getStorageSync("starline_token")) {
          finishLoading();
          reject(new Error("Account changed"));
          return;
        }
        const body = res.data || {};
        if (body.code === 0) {
          resolve(body.data);
          return;
        }
        finishLoading();
        if (options.managedAuth) {
          reject(Object.assign(new Error(body.message || "Request failed"), { statusCode: res.statusCode >= 400 ? res.statusCode : body.code }));
          return;
        }
        if (res.statusCode === 401 || body.code === 401) {
          if (protectedRequest) {
            endSession();
            wx.showToast({ title: "Session expired. Log in again when ready.", icon: "none" });
          }
          reject(new Error(body.message || "Session expired. Please log in again."));
          return;
        }
        wx.showToast({ title: body.message || "Request failed", icon: "none" });
        reject(new Error(body.message || "Request failed"));
      },
      fail(err) {
        finishLoading();
        const error = new Error("Connection failed. Check your network and try again.");
        error.cause = err;
        if (options.managedAuth) return reject(error);
        error.userNotified = true;
        wx.showToast({ title: error.message, icon: "none" });
        reject(error);
      },
      complete() {
        finishLoading();
      }
    });
  });
}

function endSession() {
  wx.removeStorageSync("starline_token");
  wx.removeStorageSync("starline_student_id");
  wx.removeStorageSync(LOGIN_RETURN_KEY);
  wx.setStorageSync("starline_onboarding_seen", "1");
  const app = getApp();
  app.globalData.restoreLearning = false;
  require("./notice-badge").refreshNoticeBadge();
  wx.reLaunch({ url: "/pages/home/index" });
}

function logout() {
  const token = wx.getStorageSync("starline_token");
  endSession();
  if (!token) return;
  request("/auth/logout", {
    method: "POST", silent: true, managedAuth: true,
    header: { Authorization: `Bearer ${token}` }
  }).catch(() => wx.showToast({ title: "Logged out locally. Server sign-out could not be confirmed.", icon: "none" }));
}

module.exports = { request, LOGIN_RETURN_KEY, logout };
