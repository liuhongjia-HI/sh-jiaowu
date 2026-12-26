const { request } = require("./request");
const { gradeLabel } = require("./grade");

const PREFIX = "/student/demo";
const token = () => wx.getStorageSync("starline_token");
const sessionError = () => Object.assign(new Error("Session changed"), { statusCode: 401 });
let renewal;
let unboundToken;

// A status probe must never clear a working ordinary session, including on older servers.
function call(path, options = {}) {
  const initial = token();
  if (!initial) return Promise.reject(sessionError());
  return request(PREFIX + path, { ...options, silent: true, managedAuth: true }).then((value) => {
    if (initial !== token()) throw sessionError();
    return value;
  });
}

async function customerStatus() {
  const initial = token();
  if (!initial) return {};
  try {
    const status = await call("/status");
    if (!status || status.customerId || !Object.prototype.hasOwnProperty.call(status, "customerId")) return status || {};
    if (initial === unboundToken) return {};
  } catch (error) {
    if (error.statusCode !== 401 || token() !== initial) throw error;
  }
  if (renewal && renewal.token === initial) return renewal.promise;

  const promise = getApp().ensureLogin({ force: true }).then(async () => {
    const status = await call("/status");
    unboundToken = status && status.customerId ? null : token();
    return status || {};
  }).finally(() => {
    if (renewal && renewal.promise === promise) renewal = null;
  });
  renewal = { token: initial, promise };
  return promise;
}

function verify(phoneCode) {
  const initial = token();
  return new Promise((resolve, reject) => {
    wx.login({
      success({ code }) {
        if (!code || initial !== token()) return reject(sessionError());
        resolve(call("/verify", { method: "POST", data: { code, phoneCode } }));
      },
      fail: reject
    });
  });
}

const preferenceKey = (id) => "starline_demo_selection_" + id;
const term = (item) => item.semester + " " + item.phase;
const choices = (items, key) => [...new Set(items.map(key))];

function selection(options, desired = {}, current = {}) {
  if (!options.length) return null;
  const grades = choices(options, (item) => item.grade);
  const grade = [desired.grade, current.grade, grades[0]].find((value) => grades.includes(value));
  const byGrade = options.filter((item) => item.grade === grade);
  const terms = choices(byGrade, term);
  const selectedTerm = [term(desired), term(current), terms[0]].find((value) => terms.includes(value));
  const byTerm = byGrade.filter((item) => term(item) === selectedTerm);
  const levels = choices(byTerm, (item) => item.level);
  const level = [desired.level, "S", levels[0]].find((value) => levels.includes(value));
  const { semester, phase } = byTerm[0];
  const scope = { grade, semester, phase, level };
  const alternative = byGrade.find((o) => o.hasContent && term(o) === selectedTerm && o.level !== level)
    || byGrade.find((o) => o.hasContent && term(o) !== selectedTerm);
  return {
    scope, grades, terms, levels, gradeNames: grades.map(gradeLabel),
    gradeIndex: grades.indexOf(grade), termIndex: terms.indexOf(selectedTerm), levelIndex: levels.indexOf(level),
    alternative: alternative && { ...alternative, label: term(alternative) + " · Class " + alternative.level }
  };
}

function query(values) {
  return "?" + Object.keys(values).map((key) => key + "=" + encodeURIComponent(values[key])).join("&");
}

module.exports = { PREFIX, call, customerStatus, verify, selection, preferenceKey, query, token };
