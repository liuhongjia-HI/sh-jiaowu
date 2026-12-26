const { refreshNoticeBadge } = require("./utils/notice-badge");
const PRODUCTION_API_BASE_URL = "https://gate.starlineeducation.com.cn/api";
const SUBSCRIBE_TEMPLATE_IDS = ["vePubb0t7OgxNsZA0J3s60urpzf8_XJjLH4JhPynHd0"];

function resolveEnvVersion() {
  try {
    return wx.getAccountInfoSync().miniProgram.envVersion || "develop";
  } catch (error) {
    return "develop";
  }
}

function resolveApiBaseUrl() {
  const urls = {
    develop: PRODUCTION_API_BASE_URL,
    trial: PRODUCTION_API_BASE_URL,
    release: PRODUCTION_API_BASE_URL
  };
  const envVersion = resolveEnvVersion();
  return urls[envVersion] || urls.develop;
}

function resolveUseRealWechatLogin() {
  return true;
}

App({
  onLaunch() {},
  customerStatus: require("./utils/demo").customerStatus,
  onShow() {
    const pages = typeof getCurrentPages === "function" ? getCurrentPages() : [];
    const current = pages[pages.length - 1];
    if (current && (current.route === "pages/demo/index" || current.route === "pages/study/index")) return;
    refreshNoticeBadge();
  },
  ensureLogin(options = {}) {
    const cachedToken = wx.getStorageSync("starline_token");
    if (cachedToken && !options.force) {
      return Promise.resolve(cachedToken);
    }
    if (this.globalData.loginPromise && !options.force) {
      return this.globalData.loginPromise;
    }
    const promise = new Promise((resolve, reject) => {
      wx.login({
        success: (res) => {
          const code = res.code;
          if (!code) {
            reject(new Error("WeChat login failed"));
            return;
          }
          wx.request({
            url: `${this.globalData.apiBaseUrl}/auth/wechat-login`,
            method: "POST",
            data: (() => {
              const selectedStudentId = String(wx.getStorageSync("starline_student_id") || "").trim();
              return selectedStudentId ? { code, selectedStudentId } : { code };
            })(),
            header: { "content-type": "application/json" },
            success: (loginRes) => {
              const body = loginRes.data || {};
              if (options.force && wx.getStorageSync("starline_token") !== cachedToken) {
                reject(new Error("Account changed"));
                return;
              }
              if (body.code === 0 && body.data && body.data.token) {
                wx.setStorageSync("starline_token", body.data.token);
                if (body.data.user && body.data.user.studentId) {
                  wx.setStorageSync("starline_student_id", body.data.user.studentId);
                }
                resolve(body.data.token);
                return;
              }
              reject(new Error(body.message || "WeChat login failed"));
            },
            fail: reject
          });
        },
        fail: reject
      });
    });
    this.globalData.loginPromise = promise
      .then((token) => {
        this.globalData.loginPromise = null;
        return token;
      })
      .catch((error) => {
        this.globalData.loginPromise = null;
        throw error;
      });
    return this.globalData.loginPromise;
  },
  globalData: {
    apiBaseUrl: resolveApiBaseUrl(),
    webBaseUrl: "https://sa.starlineeducation.com.cn",
    subscribeTemplateIds: SUBSCRIBE_TEMPLATE_IDS,
    // 登录时上送 wx.login() 真实 code，由后端 jscode2session 换取 openId。
    useRealWechatLogin: resolveUseRealWechatLogin()
  }
});
