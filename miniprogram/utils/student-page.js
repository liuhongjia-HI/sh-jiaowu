// Defer the real lifecycle until the visitor explicitly signs in. Keep deep-link
// options on the page instance so native Back never starts a new login.
module.exports = function studentPage(definition) {
  const { onLoad, onShow } = definition;
  Page({
    ...definition,
    onLoad(options = {}) {
      if (!wx.getStorageSync("starline_token")) {
        this.pendingOptions = options;
        this.setData({ guestAccess: true });
        return;
      }
      return onLoad.call(this, options);
    },
    onShow() {
      if (!wx.getStorageSync("starline_token")) {
        this.setData({ guestAccess: true });
        return;
      }
      if (this.pendingOptions) {
        const options = this.pendingOptions;
        this.pendingOptions = null;
        this.setData({ guestAccess: false });
        onLoad.call(this, options);
      }
      if (onShow) return onShow.call(this);
    },
    openStudentLogin() {
      wx.navigateTo({ url: "/pages/login/index" });
    }
  });
};
