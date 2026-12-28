const {
  request,
  LOGIN_RETURN_KEY = "starline_after_login"
} = require("../../utils/request");
const {
  showPhoneAuthFailed,
  isCancel
} = require("../../utils/phone-auth");

const STUDENT_SELECTION_KEY = "starline_student_id";
const { gradeLabel } = require("../../utils/grade");

function rememberedStudentID() {
  if (!wx.getStorageSync) {
    return "";
  }
  return String(wx.getStorageSync(STUDENT_SELECTION_KEY) || "").trim();
}

Page({
  data: {
    binding: false,
    gradeLabels: Array.from({ length: 12 }, (_, index) => `Grade ${index + 1}`),
    gradeOptions: ["一年级", "二年级", "三年级", "四年级", "五年级", "六年级", "七年级", "八年级", "九年级", "十年级", "十一年级", "十二年级"],
    gradeIndex: -1,
    form: {
      studentName: "",
      schoolName: "",
      grade: ""
    }
  },
  onLoad(options = {}) {
    this.loginCancelled = false;
    const grade = String(options.grade || "").trim();
    const gradeIndex = this.data.gradeOptions.indexOf(grade);
    if (gradeIndex >= 0) {
      this.setData({ gradeIndex, "form.grade": grade });
    }
    this.silentLogin();
  },
  onUnload() {
    this.loginCancelled = true;
    wx.removeStorageSync(LOGIN_RETURN_KEY);
    if (wx.setStorageSync) {
      wx.setStorageSync("starline_onboarding_seen", "1");
    }
  },
  onShareAppMessage() {
    return {
      title: "Join Starline Learning",
      path: "/pages/home/index"
    };
  },
  onInput(event) {
    const field = event.currentTarget.dataset.field;
    this.setData({ [`form.${field}`]: event.detail.value });
  },
  onGradeChange(event) {
    const index = Number(event.detail.value);
    const grade = this.data.gradeOptions[index] || "";
    this.setData({
      gradeIndex: index,
      "form.grade": grade
    });
  },
  validateProfile() {
    const form = this.data.form;
    if (!(form.studentName || "").trim()) {
      wx.showToast({ title: "Enter the student name", icon: "none" });
      return false;
    }
    if (!(form.grade || "").trim()) {
      wx.showToast({ title: "Select a grade", icon: "none" });
      return false;
    }
    return true;
  },
  showLoginError(error, fallback = "Login failed") {
    if (error && error.userNotified) {
      return;
    }
    const message = error && error.message ? error.message : fallback;
    const title = message.indexOf("微信账号未绑定") !== -1 ? "Please log in with your phone number first." : message;
    wx.showToast({ title, icon: "none" });
  },
  silentLogin() {
    if (this.data.binding) {
      return;
    }
    wx.login({
      success: (res) => {
        if (this.loginCancelled) return;
        const code = res.code;
        if (!code) {
          return;
        }
        const selectedStudentId = rememberedStudentID();
        const data = selectedStudentId ? { code, selectedStudentId } : { code };
        request("/auth/wechat-login", { method: "POST", data })
          .then((result) => {
            if (this.loginCancelled) return;
            if (result.needsSelection) {
              this.promptStudentSelection(result.candidates || [], data, "/auth/wechat-login");
              return;
            }
            if (!result.token) return;
            wx.setStorageSync("starline_token", result.token);
            if (result.user && result.user.studentId) {
              wx.setStorageSync(STUDENT_SELECTION_KEY, result.user.studentId);
            }
            resumeAfterLogin();
          })
          .catch((error) => {
            if (this.loginCancelled) return;
            const message = error && error.message ? error.message : "";
            if (message.indexOf("微信账号未绑定") === -1) {
              wx.removeStorageSync("starline_token");
              if (selectedStudentId && (message.indexOf("选择的学生账号") !== -1 || message.indexOf("学生登录账号") !== -1)) {
                wx.removeStorageSync(STUDENT_SELECTION_KEY);
              }
            }
          });
      }
    });
  },
  // 微信一键登录：始终调用 wx.login() 获取临时 code，由后端换取 openId。
  login() {
    wx.login({
      success: (res) => {
        if (this.loginCancelled) return;
        const code = res.code;
        if (!code) {
          wx.showToast({ title: "Login failed", icon: "none" });
          return;
        }
        this.doLogin({ code });
      },
      fail: () => {
        wx.showToast({ title: "Login failed", icon: "none" });
      }
    });
  },
  // 手机号绑定：getPhoneNumber 授权后，把手机号随登录一起上送给后端完成绑定。
  bindPhone(event) {
    if (this.loginCancelled) return;
    const detail = event.detail || {};
    if (isCancel(detail)) {
      this.leaveLogin();
      return;
    }
    if (!detail.code) {
      showPhoneAuthFailed();
      return;
    }
    if (!this.validateProfile()) return;
    wx.login({
      success: (res) => {
        if (this.loginCancelled) return;
        const code = res.code;
        if (!code) {
          wx.showToast({ title: "Login failed. Please try again.", icon: "none" });
          return;
        }
        // detail.code 为手机号凭据，后端调用 getuserphonenumber 解析后绑定。
        const form = this.data.form;
        this.doLogin({
          code,
          phoneCode: detail.code,
          studentName: (form.studentName || "").trim(),
          schoolName: (form.schoolName || "").trim(),
          grade: (form.grade || "").trim()
        });
      },
      fail: () => wx.showToast({ title: "Login failed", icon: "none" })
    });
  },
  leaveLogin() {
    this.loginCancelled = true;
    wx.removeStorageSync(LOGIN_RETURN_KEY);
    if (wx.setStorageSync) {
      wx.setStorageSync("starline_onboarding_seen", "1");
    }
    wx.switchTab({
      url: "/pages/home/index",
      fail: () => {
        wx.reLaunch({ url: "/pages/home/index" });
      }
    });
  },
  doLogin(payload, path = "/auth/wechat-login") {
    if (this.loginCancelled || this.data.binding) {
      return;
    }
    this.setData({ binding: true });
    request(path, { method: "POST", data: payload })
      .then((result) => {
        if (this.loginCancelled) return;
        // 多子女：手机号命中多个学生档案时后端不报错，而是返回候选列表，
        // 这里弹出选择框，选中后带着 selectedStudentId 重新提交同一份登录请求。
        // binding 必须在调起选择框之前就复位——resubmit 会再走一次 doLogin，
        // 如果复位挂在链条末尾的公共 .then 里，会在 resubmit 的请求还没回来
        // 时就把它的 binding:true 覆盖掉。
        if (result && result.needsSelection) {
          this.setData({ binding: false });
          this.promptStudentSelection(result.candidates || [], payload, path);
          return;
        }
        wx.setStorageSync("starline_token", result.token);
        if (result.user && result.user.studentId) {
          wx.setStorageSync(STUDENT_SELECTION_KEY, result.user.studentId);
        }
        wx.showToast({ title: "Account linked", icon: "success" });
        resumeAfterLogin();
        this.setData({ binding: false });
      })
      .catch((error) => {
        if (this.loginCancelled) return;
        this.showLoginError(error);
        this.setData({ binding: false });
      });
  },
  promptStudentSelection(candidates, payload, path) {
    if (!candidates.length) {
      wx.showToast({ title: "No student account found. Contact your teacher.", icon: "none" });
      return;
    }
    wx.showActionSheet({
      itemList: candidates.map((item) => [item.name, gradeLabel(item.grade)].filter(Boolean).join(" · ")),
      success: (res) => {
        const picked = candidates[res.tapIndex];
        if (!picked) {
          return;
        }
        this.doLogin({ ...payload, selectedStudentId: picked.studentId }, path);
      },
      fail: (error) => {
        if (this.loginCancelled) return;
        if (isCancel(error)) this.leaveLogin();
        else wx.showToast({ title: "Could not show students. Try again.", icon: "none" });
      }
    });
  }
});

function resumeAfterLogin() {
  const destination = wx.getStorageSync ? wx.getStorageSync(LOGIN_RETURN_KEY) : "";
  if (destination && wx.removeStorageSync) {
    wx.removeStorageSync(LOGIN_RETURN_KEY);
  }
  const pages = typeof getCurrentPages === "function" ? getCurrentPages() : [];
  const previous = pages[pages.length - 2];
  if (previous && previous.data && (previous.data.guestAccess || previous.data.authRequired)) {
    wx.navigateBack({ delta: 1, fail: () => wx.switchTab({ url: "/pages/home/index" }) });
    return;
  }
  const pagePath = String(destination || "").split("?")[0];
  if (!pagePath.startsWith("/pages/") || pagePath === "/pages/login/index") {
    wx.switchTab({ url: "/pages/home/index" });
    return;
  }
  const tabPages = ["/pages/home/index", "/pages/study/index", "/pages/notices/index", "/pages/me/index"];
  if (tabPages.includes(pagePath)) {
    wx.switchTab({ url: pagePath });
    return;
  }
  if (wx.redirectTo) {
    wx.redirectTo({ url: destination });
    return;
  }
  wx.switchTab({ url: "/pages/home/index" });
}
