function showPhoneAuthFailed(message) {
  wx.showModal({
    title: "Authorization unavailable",
    content: message || "Phone authorization failed. Try again later or contact your teacher.",
    showCancel: false,
    confirmText: "OK"
  });
}

function isCancel(detail = {}) {
  return /deny|denied|cancel|refuse|reject/i.test(detail.errMsg || "");
}

module.exports = {
  showPhoneAuthFailed,
  isCancel
};
