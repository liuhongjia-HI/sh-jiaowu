const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

test("material preview keeps only the preview card as the full-courseware entry", () => {
  const template = fs.readFileSync(path.join(__dirname, "../pages/material-preview/index.wxml"), "utf8");

  assert.doesNotMatch(template, />打开完整课件<\/button>/);
  assert.doesNotMatch(template, /class="preview-action"/);
  assert.doesNotMatch(template, /class="watermark-layer"/);
  assert.doesNotMatch(template, /tag-item-filter/);
  assert.match(template, /wx:if="{{showNextButton}}".*class="button challenge-button" bindtap="goNext"/);
  assert.match(template, /bindtap="backToList"/);
  assert.match(template, /contentMode === 'list'/);
});

test("material preview uses English action labels and hides study-count caption", () => {
  const template = fs.readFileSync(path.join(__dirname, "../pages/material-preview/index.wxml"), "utf8");
  const pageConfig = fs.readFileSync(path.join(__dirname, "../pages/material-preview/index.json"), "utf8");

  assert.doesNotMatch(template, /人学过|进度已保存|开始练习|收藏讲义|class="preview-caption"/);
  assert.doesNotMatch(template, />下载打印</);
  assert.doesNotMatch(template, /资料预览|课程资料|道题|返回列表/);
  assert.doesNotMatch(template, /[\u4e00-\u9fff]/);
  assert.match(pageConfig, /"navigationBarTitleText": "Preview"/);
  assert.match(template, /wx:if="{{showNextButton}}"[\s\S]*?>Next<\/button>/);
  assert.match(template, />Print<\/button>/);
  assert.match(template, /favorited \? 'Favorited ✓' : 'Favorite ♡'/);
  assert.match(template, /activeTagLabel}} · {{tagItemCountText}}/);
  assert.match(template, /item.listDesc/);
});

test("material preview hides the Next action until it is re-enabled", () => {
  const template = fs.readFileSync(path.join(__dirname, "../pages/material-preview/index.wxml"), "utf8");
  const page = loadMaterialPreviewPage(() => Promise.reject(new Error("unused")), baseWxMock());
  assert.equal(page.data.showNextButton, false);
  assert.match(template, /preview-actions[\s\S]*wx:if="{{showNextButton}}"[^>]*bindtap="goNext">Next/);
});

test("material preview defaults to All, uses English tags, and filters content within the current lesson", async () => {
  const navigatedUrls = [];
  const requestImpl = (path) => {
    if (path === "/student/materials/mat-hd") return Promise.resolve({ id: "mat-hd", title: "课程讲义", courseId: "course-1", lessonId: "lesson-1", tagCode: "HD", curriculum: { lesson: "Themes and Elements" } });
    if (path === "/student/materials/mat-hd/preview/pages") return Promise.resolve({ imageMode: false, pageCount: 0 });
    if (path === "/student/favorites") return Promise.resolve([]);
    if (path === "/student/study/course-1") return Promise.resolve({
      course: { curriculum: [{ id: "lesson-1", type: "lesson", name: "Themes and Elements" }] },
      materials: [
        { id: "mat-hd", title: "课程讲义", lessonId: "lesson-1", courseId: "course-1", tagCode: "HD" },
        { id: "mat-hd-2", title: "第二份讲义", lessonId: "lesson-2", courseId: "course-1", tagCode: "HD" },
        { id: "mat-other", title: "空白练习", lessonId: "lesson-2", courseId: "course-1", tagCode: "Blank" }
      ],
      homework: [{ id: "homework-1", title: "课后作业", lessonId: "lesson-1", tagCode: "Exam", questionNum: 8 }]
    });
    return Promise.reject(new Error("unexpected path " + path));
  };
  const page = loadMaterialPreviewPage(requestImpl, baseWxMock({ navigateTo({ url }) { navigatedUrls.push(url); } }));

  page.onLoad({ id: "mat-hd", courseId: "course-1", lessonId: "lesson-1" });
  await flushPromises();
  await flushPromises();
  await flushPromises();

  assert.equal(page.data.activeTag, "ALL");
  assert.equal(page.data.activeTagLabel, "All");
  assert.equal(page.data.contentMode, "list");
  assert.equal(page.data.contentTagLabel, "All");
  assert.deepEqual(page.data.tags.map((item) => [item.code, item.shortLabel, item.count]), [
    ["ALL", "All", 2],
    ["HD", "HD", 1],
    ["Blank", "Blank", 0],
    ["HW", "HW", 0],
    ["TK", "TK", 0],
    ["Exam", "Exam", 1],
    ["Special", "Special", 0]
  ]);
  assert.deepEqual(page.data.tagItems.map((item) => item.id), ["mat-hd", "homework-1"]);
  page.selectTag({ currentTarget: { dataset: { code: "Exam" } } });
  assert.equal(page.data.contentMode, "list");
  assert.equal(page.data.tagItems[0].id, "homework-1");
  page.selectTagItem({ currentTarget: { dataset: { id: "homework-1" } } });
  assert.equal(page.data.contentMode, "homework");
  assert.equal(page.data.activeHomework.id, "homework-1");
  page.goAnswer();
  assert.deepEqual(navigatedUrls, ["/pages/answer/index?id=homework-1"]);

  page.selectTag({ currentTarget: { dataset: { code: "Blank" } } });
  assert.equal(page.data.contentMode, "empty");
  assert.equal(page.data.tagItems.length, 0);
});

test("lesson entry shows the content list before opening a material", async () => {
  const requested = [];
  const page = loadMaterialPreviewPage((path) => {
    requested.push(path);
    if (path === "/student/study/course-1") return Promise.resolve({
      course: { curriculum: [{ id: "lesson-1", type: "lesson", name: "What is Science" }] },
      materials: [
        { id: "mat-hd", title: "HD_G5S1Q1_Sci_S_1.1 What is Science", lessonId: "lesson-1", courseId: "course-1", tagCode: "HD" },
        { id: "mat-blank", title: "Blank_G5S1Q1_Sci_S_1.1 What is Science", lessonId: "lesson-1", courseId: "course-1", tagCode: "Blank" }
      ],
      homework: [
        { id: "hw-1", title: "What is Science", lessonId: "lesson-1", tagCode: "HW", questionNum: 6 },
        { id: "hw-2", title: "HW_1.1", lessonId: "lesson-1", tagCode: "HW", questionNum: 4 }
      ]
    });
    if (path === "/student/materials/mat-hd") return Promise.resolve({
      id: "mat-hd",
      title: "HD_G5S1Q1_Sci_S_1.1 What is Science",
      courseId: "course-1",
      lessonId: "lesson-1",
      tagCode: "HD",
      curriculum: { lesson: "What is Science" }
    });
    if (path === "/student/materials/mat-hd/preview/pages") return Promise.resolve({ imageMode: false, pageCount: 0 });
    if (path === "/student/favorites") return Promise.resolve([]);
    return Promise.reject(new Error("unexpected path " + path));
  }, baseWxMock());

  page.onLoad({ id: "mat-hd", courseId: "course-1", lessonId: "lesson-1" });
  await flushPromises();

  assert.equal(page.data.contentMode, "list");
  assert.equal(page.data.displayTitle, "What is Science");
  assert.equal(page.data.activeTag, "ALL");
  assert.deepEqual(page.data.tagItems.map((item) => [item.id, item.tagCode, item.displayName || item.title]), [
    ["mat-hd", "HD", "What is Science"],
    ["mat-blank", "Blank", "What is Science"],
    ["hw-1", "HW", "What is Science"],
    ["hw-2", "HW", "HW_1.1"]
  ]);
  assert.equal(page.data.tagItemCountText, "4 items");
  assert.deepEqual(page.data.tagItems.map((item) => item.listDesc), [
    "Course material",
    "Course material",
    "6 questions",
    "4 questions"
  ]);
  assert.equal(requested.includes("/student/materials/mat-hd"), false);

  page.selectTagItem({ currentTarget: { dataset: { id: "mat-hd" } } });
  await flushPromises();
  await flushPromises();
  assert.equal(page.data.contentMode, "material");
  assert.equal(page.data.materialCode, "HD_G5S1Q1_Sci_S_1.1");
  assert.equal(page.data.contentTagLabel, "HD");

  page.backToList();
  assert.equal(page.data.contentMode, "list");
  assert.equal(page.data.materialCode, "");
  assert.equal(page.data.contentTagLabel, "All");
});

test("lesson content list uses the curriculum number without Unit or Chapter labels", async () => {
  const page = loadMaterialPreviewPage((path) => {
    if (path === "/student/study/course-1") return Promise.resolve({
      course: { curriculum: [
        { id: "unit-1", type: "unit", name: "Unit 1", sortOrder: 1 },
        { id: "chapter-1", parentId: "unit-1", type: "chapter", name: "Chapter 1 · What is Science", sortOrder: 1 }
      ] },
      materials: [
        { id: "mat-hd", title: "Unit 1 · 1 · Chapter 1 · What is Science", lessonId: "chapter-1", courseId: "course-1", tagCode: "HD" },
        { id: "mat-blank", title: "Unit 1 · 1 · Chapter 1 · What is Science", lessonId: "chapter-1", courseId: "course-1", tagCode: "Blank" }
      ],
      homework: [
        { id: "hw-1", title: "Unit 1 · 1 · Chapter 1 · What is Science", lessonId: "chapter-1", tagCode: "HW", questionNum: 4 }
      ]
    });
    return Promise.reject(new Error("unexpected path " + path));
  }, baseWxMock());

  page.onLoad({ courseId: "course-1", lessonId: "chapter-1" });
  await flushPromises();

  assert.equal(page.data.displayTitle, "What is Science");
  assert.deepEqual(page.data.tagItems.map((item) => item.displayName), [
    "1.1 · What is Science",
    "1.1 · What is Science",
    "1.1 · What is Science"
  ]);
  assert.equal(page.data.tagItems.some((item) => /Unit|Chapter/.test(item.displayName)), false);
});

test("lesson list strips HD/Blank/HW filename wrappers including starred topic names", async () => {
  const page = loadMaterialPreviewPage((path) => {
    if (path === "/student/study/course-1") return Promise.resolve({
      course: { curriculum: [{ id: "lesson-1", type: "lesson", name: "Introducing Early Humans and the Agricultural Revolution" }] },
      materials: [
        { id: "mat-hd", title: "HD_2026-2027_G6S1Q1_His_S&S+*Topic 1 Lesson 01* Introducing Early Humans and the Agricultural Revolution", lessonId: "lesson-1", courseId: "course-1", tagCode: "HD" },
        { id: "mat-blank", title: "Blank_2026-2027_G6S1Q1_His_S&S+*Topic 1 Lesson 01* Introducing Early Humans and the Agricultural Revolution", lessonId: "lesson-1", courseId: "course-1", tagCode: "Blank" },
        { id: "mat-hw", title: "HW_G6S1Q1_His_S&S+_T01_L01_Introducing Early Humans and the Agricultural Revolution", lessonId: "lesson-1", courseId: "course-1", tagCode: "HW" }
      ],
      homework: []
    });
    return Promise.reject(new Error("unexpected path " + path));
  }, baseWxMock());

  page.onLoad({ courseId: "course-1", lessonId: "lesson-1" });
  await flushPromises();

  assert.equal(page.data.displayTitle, "Introducing Early Humans and the Agricultural Revolution");
  assert.deepEqual(page.data.tagItems.map((item) => [item.tagCode, item.displayName]), [
    ["HD", "Introducing Early Humans and the Agricultural Revolution"],
    ["Blank", "Introducing Early Humans and the Agricultural Revolution"],
    ["HW", "Introducing Early Humans and the Agricultural Revolution"]
  ]);
});

test("homework-only lesson can enter the tagged content page without a material id", async () => {
  const page = loadMaterialPreviewPage((path) => {
    if (path === "/student/study/course-1") return Promise.resolve({
      course: { curriculum: [{ id: "lesson-1", type: "lesson", name: "课节一" }] },
      materials: [],
      homework: [{ id: "homework-1", title: "测试卷", lessonId: "lesson-1", tagCode: "Exam", questionNum: 5 }]
    });
    return Promise.reject(new Error("unexpected path " + path));
  }, baseWxMock());

  page.onLoad({ courseId: "course-1", lessonId: "lesson-1" });
  await flushPromises();

  assert.equal(page.data.activeTag, "ALL");
  assert.equal(page.data.contentMode, "list");
  assert.deepEqual(page.data.tagItems.map((item) => item.id), ["homework-1"]);
  assert.equal(page.data.lessonTitle, "课节一");
  page.selectTagItem({ currentTarget: { dataset: { id: "homework-1" } } });
  assert.equal(page.data.contentMode, "homework");
  assert.equal(page.data.activeHomework.id, "homework-1");
  assert.equal(page.data.contentTagLabel, "Exam");
  assert.equal(page.data.homeworkDesc, "5 questions. Results available after you finish.");
  assert.equal(page.data.tagItems[0].listDesc, "5 questions");
});

test("material preview uses singular English count labels", async () => {
  const page = loadMaterialPreviewPage((path) => {
    if (path === "/student/study/course-1") return Promise.resolve({
      course: { curriculum: [{ id: "lesson-1", type: "lesson", name: "1" }] },
      materials: [],
      homework: [{ id: "hw-1", title: "HW 1.1.1", lessonId: "lesson-1", tagCode: "HW", questionNum: 1 }]
    });
    return Promise.reject(new Error("unexpected path " + path));
  }, baseWxMock());

  page.onLoad({ courseId: "course-1", lessonId: "lesson-1" });
  await flushPromises();

  assert.equal(page.data.tagItemCountText, "1 item");
  assert.equal(page.data.tagItems[0].listDesc, "1 question");
  page.selectTagItem({ currentTarget: { dataset: { id: "hw-1" } } });
  assert.equal(page.data.homeworkDesc, "1 question. Results available after you finish.");
});

test("material preview shows lesson name instead of file-code title", async () => {
  const page = loadMaterialPreviewPage((path) => {
    if (path === "/student/materials/mat-hd") {
      return Promise.resolve({
        id: "mat-hd",
        title: "HD_G5S1Q1_1.1.2 Themes and Elements",
        courseId: "course-1",
        lessonId: "lesson-1",
        tagCode: "HD",
        curriculum: { lesson: "Themes and Elements" }
      });
    }
    if (path === "/student/materials/mat-hd/preview/pages") return Promise.resolve({ imageMode: false, pageCount: 0 });
    if (path === "/student/favorites") return Promise.resolve([]);
    if (path === "/student/study/course-1") {
      return Promise.resolve({
        course: { curriculum: [{ id: "lesson-1", type: "lesson", name: "Themes and Elements" }] },
        materials: [{ id: "mat-hd", title: "HD_G5S1Q1_1.1.2 Themes and Elements", lessonId: "lesson-1", courseId: "course-1", tagCode: "HD" }],
        homework: []
      });
    }
    return Promise.reject(new Error("unexpected path " + path));
  }, baseWxMock());

  page.onLoad({ id: "mat-hd", courseId: "course-1", lessonId: "lesson-1" });
  await flushPromises();
  await flushPromises();

  assert.equal(page.data.displayTitle, "Themes and Elements");
  assert.equal(page.data.contentMode, "list");
  assert.equal(page.data.materialCode, "");
  assert.equal(page.data.activeTag, "ALL");
  assert.equal(page.data.activeTagLabel, "All");
  page.selectTagItem({ currentTarget: { dataset: { id: "mat-hd" } } });
  await flushPromises();
  await flushPromises();
  assert.equal(page.data.contentMode, "material");
  assert.equal(page.data.materialCode, "HD_G5S1Q1_1.1.2");
  assert.equal(page.data.contentTagLabel, "HD");
});

function loadMaterialPreviewPage(requestImpl, wxMock) {
  const pages = [];
  const requestPath = require.resolve("../utils/request");
  const securityPath = require.resolve("../utils/content-security");
  const pagePath = require.resolve("../pages/material-preview/index.js");
  delete require.cache[requestPath];
  delete require.cache[securityPath];
  delete require.cache[pagePath];
  require.cache[requestPath] = {
    id: requestPath,
    filename: requestPath,
    loaded: true,
    exports: { request: requestImpl }
  };
  global.wx = wxMock;
  global.getCurrentPages = () => [{ route: "pages/material-preview/index" }];
  global.getApp = () => ({ globalData: { apiBaseUrl: "https://gate.example.com/api" } });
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

function baseWxMock(overrides = {}) {
  return {
    showToast() {},
    showLoading() {},
    hideLoading() {},
    setVisualEffectOnCapture(opts) {
      opts.success && opts.success();
    },
    onUserCaptureScreen() {},
    offUserCaptureScreen() {},
    getStorageSync: () => "token-abc",
    ...overrides
  };
}

test("material download and document viewer failures use English while keeping server errors separate", async () => {
  for (const stage of ["download", "open"]) {
    let modal;
    const page = loadMaterialPreviewPage(() => Promise.resolve({}), baseWxMock({
      downloadFile(options) {
        if (stage === "download") options.fail({ errMsg: "下载失败" });
        else options.success({ statusCode: 200, tempFilePath: "/tmp/material.pdf" });
      },
      openDocument(options) { options.fail({ errMsg: "文件打开失败" }); },
      showModal(options) { modal = options; }
    }));
    page.setData({ material: { title: "中文讲义", downloadUrl: "/api/student/materials/mat-1/download" } });
    await page.printMaterial();
    assert.equal(modal.content, stage === "download"
      ? "Download failed. Check your network and try again."
      : "Unable to open the file. Please try again.");
    assert.equal(modal.confirmText, "OK");
    assert.equal(page.data.material.title, "中文讲义");
    assert.equal(page.data.downloading, false);
  }
});

test("material preview downloads only the first page as the clickable cover", async () => {
  const downloadedUrls = [];
  const wxMock = baseWxMock({
    downloadFile(opts) {
      downloadedUrls.push(opts.url);
      opts.success({ statusCode: 200, tempFilePath: `${opts.url}#local` });
    }
  });
  const requestImpl = (path) => {
    if (path === "/student/materials/mat-1") {
      return Promise.resolve({ id: "mat-1", title: "第一课", watermarkText: "张三 · 1234" });
    }
    if (path === "/student/materials/mat-1/preview/pages") {
      return Promise.resolve({ imageMode: true, pageCount: 2 });
    }
    if (path === "/student/favorites") {
      return Promise.resolve([]);
    }
    return Promise.reject(new Error("unexpected path " + path));
  };
  const page = loadMaterialPreviewPage(requestImpl, wxMock);

  page.onLoad({ id: "mat-1" });
  await flushPromises();
  await flushPromises();
  await flushPromises();
  await flushPromises();

  assert.equal(page.data.previewMode, "image");
  assert.equal(page.data.pageCount, 2);
  assert.equal(page.data.previewImagePath, "https://gate.example.com/api/student/materials/mat-1/preview/pages/1#local");
  assert.equal(page.data.pagesLoading, false);
  assert.deepEqual(downloadedUrls, [
    "https://gate.example.com/api/student/materials/mat-1/preview/pages/1"
  ]);
});

test("material preview falls back to pdf mode when the server has no image mode", async () => {
  const wxMock = baseWxMock();
  const requestImpl = (path) => {
    if (path === "/student/materials/mat-1") {
      return Promise.resolve({ id: "mat-1", title: "第一课" });
    }
    if (path === "/student/materials/mat-1/preview/pages") {
      return Promise.resolve({ imageMode: false, pageCount: 0 });
    }
    if (path === "/student/favorites") {
      return Promise.resolve([]);
    }
    return Promise.reject(new Error("unexpected path " + path));
  };
  const page = loadMaterialPreviewPage(requestImpl, wxMock);

  page.onLoad({ id: "mat-1" });
  await flushPromises();
  await flushPromises();

  assert.equal(page.data.previewMode, "pdf");
  assert.equal(page.data.previewImagePath, "");
});

test("material preview lets the student retry when the first-page cover fails", async () => {
  let call = 0;
  const wxMock = baseWxMock({
    downloadFile(opts) {
      call += 1;
      if (call === 1) {
        opts.fail(new Error("network drop"));
        return;
      }
      opts.success({ statusCode: 200, tempFilePath: "page-1#local" });
    }
  });
  const requestImpl = (path) => {
    if (path === "/student/materials/mat-1") {
      return Promise.resolve({ id: "mat-1", title: "第一课" });
    }
    if (path === "/student/materials/mat-1/preview/pages") {
      return Promise.resolve({ imageMode: true, pageCount: 3 });
    }
    if (path === "/student/favorites") {
      return Promise.resolve([]);
    }
    return Promise.reject(new Error("unexpected path " + path));
  };
  const page = loadMaterialPreviewPage(requestImpl, wxMock);

  page.onLoad({ id: "mat-1" });
  await flushPromises();
  await flushPromises();
  await flushPromises();
  await flushPromises();

  assert.equal(page.data.previewMode, "cover-error");
  assert.equal(page.data.pagesLoading, false);
  assert.equal(page.data.previewImagePath, "");

  page.retryPreview();
  await flushPromises();
  await flushPromises();

  assert.equal(page.data.previewMode, "image");
  assert.equal(page.data.previewImagePath, "page-1#local");
});

test("openSecurePreview strips the redundant /api prefix from previewUrl before downloading", async () => {
  const downloadedUrls = [];
  let openedPath = "";
  let openedOptions;
  const wxMock = baseWxMock({
    downloadFile(opts) {
      downloadedUrls.push(opts.url);
      opts.success({ statusCode: 200, tempFilePath: "secure-preview.pdf#local" });
    },
    openDocument(opts) {
      openedOptions = opts;
      openedPath = opts.filePath;
      opts.success && opts.success();
    }
  });
  const requestImpl = (path) => {
    if (path === "/student/materials/mat-1") {
      return Promise.resolve({ id: "mat-1", title: "第一课", previewUrl: "/api/student/materials/mat-1/preview" });
    }
    if (path === "/student/materials/mat-1/preview/pages") {
      return Promise.resolve({ imageMode: false, pageCount: 0 });
    }
    if (path === "/student/favorites") {
      return Promise.resolve([]);
    }
    return Promise.reject(new Error("unexpected path " + path));
  };
  const page = loadMaterialPreviewPage(requestImpl, wxMock);

  page.onLoad({ id: "mat-1" });
  await flushPromises();
  await flushPromises();
  page.openSecurePreview();
  await flushPromises();

  assert.deepEqual(downloadedUrls, ["https://gate.example.com/api/student/materials/mat-1/preview"]);
  assert.equal(openedPath, "secure-preview.pdf#local");
  assert.equal(openedOptions.showMenu, false);
});

test("openSecurePreview ignores repeated taps while the document is opening", async () => {
  const downloadedUrls = [];
  let finishDownload;
  const wxMock = baseWxMock({
    downloadFile(opts) {
      downloadedUrls.push(opts.url);
      finishDownload = () => opts.success({ statusCode: 200, tempFilePath: "secure-preview.pdf#local" });
    },
    openDocument(opts) {
      opts.success && opts.success();
    }
  });
  const page = loadMaterialPreviewPage(() => Promise.reject(new Error("unused")), wxMock);
  page.setData({ material: { previewUrl: "/api/student/materials/mat-1/preview" } });

  page.openSecurePreview();
  page.openSecurePreview();
  assert.equal(page.data.openingPreview, true);
  assert.deepEqual(downloadedUrls, ["https://gate.example.com/api/student/materials/mat-1/preview"]);

  finishDownload();
  await flushPromises();
  await flushPromises();
  assert.equal(page.data.openingPreview, false);
});

test("openSecurePreview opens the watermarked PDF even when a page cover is available", async () => {
  const downloadedUrls = [];
  let openedPath = "";
  const page = loadMaterialPreviewPage(() => Promise.reject(new Error("unused")), baseWxMock({
    downloadFile(opts) {
      downloadedUrls.push(opts.url);
      opts.success({ statusCode: 200, tempFilePath: "secure-preview.pdf#local" });
    },
    openDocument(opts) {
      openedPath = opts.filePath;
      opts.success && opts.success();
    }
  }));
  page.materialId = "mat-1";
  page.setData({
    material: { previewUrl: "/api/student/materials/mat-1/preview", title: "第一课" },
    previewMode: "image",
    previewImagePath: "page-1#local",
    pageCount: 3
  });

  page.openSecurePreview();
  await flushPromises();
  await flushPromises();

  assert.equal("readerOpen" in page.data, false);
  assert.equal(openedPath, "secure-preview.pdf#local");
  assert.deepEqual(downloadedUrls, [
    "https://gate.example.com/api/student/materials/mat-1/preview"
  ]);
});

test("material preview consumes structured processing status without treating it as an error", async () => {
  const requestImpl = (path) => {
    if (path === "/student/materials/mat-1") {
      return Promise.resolve({ id: "mat-1", title: "第一课", previewUrl: "/api/student/materials/mat-1/preview" });
    }
    if (path === "/student/materials/mat-1/preview/pages") {
      return Promise.resolve({ previewStatus: "processing", imageMode: false, pageCount: 0, message: "课件正在生成，请稍后再试" });
    }
    if (path === "/student/favorites") return Promise.resolve([]);
    return Promise.reject(new Error("unexpected path " + path));
  };
  const page = loadMaterialPreviewPage(requestImpl, baseWxMock());

  page.onLoad({ id: "mat-1" });
  await flushPromises();
  await flushPromises();

  assert.equal(page.data.previewMode, "processing");
  assert.equal(page.data.previewMessage, "课件正在生成，请稍后再试");
  page.onUnload();
});

test("material detail failure leaves the loading state with an actionable message", async () => {
  const page = loadMaterialPreviewPage((path) => {
    if (path === "/student/materials/mat-1") return Promise.reject(new Error("network unavailable"));
    if (path === "/student/favorites") return Promise.resolve([]);
    return Promise.reject(new Error("unexpected path " + path));
  }, baseWxMock());

  page.onLoad({ id: "mat-1" });
  await flushPromises();
  await flushPromises();

  assert.equal(page.data.previewMode, "unavailable");
  assert.equal(page.data.previewMessage, "Failed to load. Please try again.");
});

test("openSecurePreview shows the backend reason when a historical preview file is missing", async () => {
  let modal = null;
  const wxMock = baseWxMock({
    downloadFile(opts) {
      opts.success({ statusCode: 400, tempFilePath: "error-response.json" });
    },
    getFileSystemManager() {
      return {
        readFile(opts) {
          opts.success({ data: JSON.stringify({ code: 400, message: "历史课件文件不可用，请联系老师重新上传" }) });
        }
      };
    },
    showModal(opts) { modal = opts; }
  });
  const requestImpl = (path) => {
    if (path === "/student/materials/mat-1") {
      return Promise.resolve({ id: "mat-1", title: "历史课件", previewUrl: "/api/student/materials/mat-1/preview" });
    }
    if (path === "/student/materials/mat-1/preview/pages") {
      return Promise.resolve({ imageMode: false, pageCount: 0 });
    }
    if (path === "/student/favorites") return Promise.resolve([]);
    return Promise.reject(new Error("unexpected path " + path));
  };
  const page = loadMaterialPreviewPage(requestImpl, wxMock);

  page.onLoad({ id: "mat-1" });
  await flushPromises();
  await flushPromises();
  page.openSecurePreview();
  await flushPromises();
  await flushPromises();

  assert.equal(modal.title, "Unable to open");
  assert.equal(modal.content, "历史课件文件不可用，请联系老师重新上传");
});

test("material preview displays page metadata errors instead of a fake PDF placeholder", async () => {
  const requestImpl = (path) => {
    if (path === "/student/materials/mat-1") return Promise.resolve({ id: "mat-1", title: "历史课件" });
    if (path === "/student/materials/mat-1/preview/pages") return Promise.reject(new Error("历史课件分页文件不可用，请联系老师重新上传"));
    if (path === "/student/favorites") return Promise.resolve([]);
    return Promise.reject(new Error("unexpected path " + path));
  };
  const page = loadMaterialPreviewPage(requestImpl, baseWxMock());

  page.onLoad({ id: "mat-1" });
  await flushPromises();
  await flushPromises();

  assert.equal(page.data.previewMode, "unavailable");
  assert.equal(page.data.previewMessage, "历史课件分页文件不可用，请联系老师重新上传");
});

test("recording change shows a warning without hiding the page content", async () => {
  let recordingHandler = null;
  const wxMock = baseWxMock({
    onScreenRecordingStateChanged(handler) {
      recordingHandler = handler;
    },
    offScreenRecordingStateChanged() {}
  });
  const requestImpl = (path) => {
    if (path === "/student/materials/mat-1") {
      return Promise.resolve({ id: "mat-1", title: "第一课" });
    }
    if (path === "/student/materials/mat-1/preview/pages") {
      return Promise.resolve({ imageMode: false, pageCount: 0 });
    }
    if (path === "/student/favorites") {
      return Promise.resolve([]);
    }
    return Promise.reject(new Error("unexpected path " + path));
  };
  const page = loadMaterialPreviewPage(requestImpl, wxMock);

  page.onLoad({ id: "mat-1" });
  await flushPromises();

  assert.equal(page.data.recordingWarning, false);
  recordingHandler({ state: "start" });
  assert.equal(page.data.recordingWarning, true);
  assert.notEqual(page.data.previewMode, "unknown");
  recordingHandler({ state: "end" });
  assert.equal(page.data.recordingWarning, false);
});

test("small challenge prioritizes a task from the material's lesson", async () => {
  const navigatedUrls = [];
  const page = loadMaterialPreviewPage((path) => {
    if (path === "/student/tasks") {
      return Promise.resolve([
        { id: "homework-other", courseId: "course-1", lessonId: "lesson-2" },
        { id: "homework-matched", courseId: "course-1", lessonId: "lesson-1" }
      ]);
    }
    return Promise.reject(new Error("unexpected path " + path));
  }, baseWxMock({
    navigateTo({ url }) { navigatedUrls.push(url); }
  }));
  page.setData({ material: { courseId: "course-1", lessonId: "lesson-1" } });

  page.goAnswer();
  await flushPromises();

  assert.deepEqual(navigatedUrls, ["/pages/answer/index?id=homework-matched"]);
});

test("small challenge does not use a task that is missing the material's lesson", async () => {
  const navigatedUrls = [];
  const toastTitles = [];
  const page = loadMaterialPreviewPage((path) => {
    if (path === "/student/tasks") {
      return Promise.resolve([{ id: "homework-course", courseId: "course-1" }]);
    }
    return Promise.reject(new Error("unexpected path " + path));
  }, baseWxMock({
    navigateTo({ url }) { navigatedUrls.push(url); },
    showToast({ title }) { toastTitles.push(title); }
  }));
  page.setData({ material: { courseId: "course-1", lessonId: "lesson-1" } });

  page.goAnswer();
  await flushPromises();

  assert.deepEqual(navigatedUrls, ["/pages/tasks/index"]);
  assert.deepEqual(toastTitles, ["No exercise for this lesson"]);
});

test("small challenge opens the task list when the lesson has no matching task", async () => {
  const navigatedUrls = [];
  const toastTitles = [];
  const page = loadMaterialPreviewPage((path) => {
    if (path === "/student/tasks") {
      return Promise.resolve([{ id: "homework-other", courseId: "course-1", lessonId: "lesson-2" }]);
    }
    return Promise.reject(new Error("unexpected path " + path));
  }, baseWxMock({
    navigateTo({ url }) { navigatedUrls.push(url); },
    showToast({ title }) { toastTitles.push(title); }
  }));
  page.setData({ material: { courseId: "course-1", lessonId: "lesson-1" } });

  page.goAnswer();
  await flushPromises();

  assert.deepEqual(navigatedUrls, ["/pages/tasks/index"]);
  assert.deepEqual(toastTitles, ["No exercise for this lesson"]);
});

test("download print is a single disabled-capable entry", () => {
  const template = fs.readFileSync(path.join(__dirname, "../pages/material-preview/index.wxml"), "utf8");
  assert.doesNotMatch(template, /打开打印|下载课件|bindtap="downloadMaterial"/);
  assert.match(template, /disabled="{{!material.downloadUrl \|\| downloading}}".*bindtap="printMaterial">Print/);
});

test("download print without permission never requests or opens a file", () => {
  const page = loadMaterialPreviewPage(() => Promise.reject(new Error("unused")), baseWxMock({
    downloadFile() { assert.fail("unauthorized download"); },
    openDocument() { assert.fail("unauthorized document open"); }
  }));
  page.printMaterial();
  assert.equal(page.data.downloading, false);
});

test("download print opens authorized document once and resets busy state", async () => {
  let downloads = 0;
  let finish;
  let opened;
  const page = loadMaterialPreviewPage(() => Promise.reject(new Error("unused")), baseWxMock({
    downloadFile(opts) {
      downloads++;
      assert.equal(opts.url, "https://gate.example.com/api/student/materials/mat-1/download");
      assert.equal(opts.header.Authorization, "Bearer token-abc");
      finish = () => opts.success({statusCode: 200, tempFilePath: "watermarked.pdf"});
    },
    openDocument(opts) { opened = opts; opts.success(); }
  }));
  page.setData({material: {downloadUrl: "/api/student/materials/mat-1/download"}});
  const pending = page.printMaterial();
  page.printMaterial();
  assert.equal(downloads, 1);
  assert.equal(page.data.downloading, true);
  finish();
  await pending;
  assert.equal(opened.filePath, "watermarked.pdf");
  assert.equal(opened.showMenu, true);
  assert.equal(page.data.downloading, false);
});

test("download print handles revoked permission without opening a file", async () => {
  let modal;
  const page = loadMaterialPreviewPage(() => Promise.reject(new Error("unused")), baseWxMock({
    downloadFile(opts) { opts.success({statusCode: 403, data: {message: "下载权限已失效"}}); },
    openDocument() { assert.fail("must not open denied response"); },
    showModal(opts) { modal = opts; }
  }));
  page.setData({material: {downloadUrl: "/api/student/materials/mat-1/download"}});
  await page.printMaterial();
  assert.equal(modal.content, "下载权限已失效");
  assert.equal(page.data.downloading, false);
});


test("switching materials ignores an earlier detail response and clears the old file action", async () => {
  let firstDetail;
  const requested = [];
  const page = loadMaterialPreviewPage(url => {
    requested.push(url);
    if (url === "/student/materials/first") return new Promise(resolve => firstDetail = resolve);
    if (url === "/student/materials/second") return Promise.resolve({ id: "second", title: "Current file", previewUrl: "/api/student/materials/second/preview" });
    if (url.endsWith("/preview/pages")) return Promise.resolve({ imageMode: false, pageCount: 2 });
    if (url === "/student/favorites") return Promise.resolve([]);
    return Promise.reject(new Error("unexpected " + url));
  }, baseWxMock());
  page.onLoad({ id: "first" });
  page.setData({ material: { id: "old", downloadUrl: "/old/download" } });
  page.loadMaterial("second", false);
  assert.equal(page.data.material.downloadUrl, undefined);
  await flushPromises();
  firstDetail({ id: "first", title: "Old response", previewUrl: "/api/student/materials/first/preview" });
  await flushPromises();
  assert.equal(page.data.material.id, "second");
  assert.equal(page.data.displayTitle, "Current file");
  assert.equal(requested.includes("/student/materials/first/preview/pages"), false);
});

test("earlier preview metadata cannot replace the current material or update an unloaded page", async () => {
  let oldMetadata, currentMetadata;
  const page = loadMaterialPreviewPage(url => {
    if (url === "/student/favorites") return Promise.resolve([]);
    if (url === "/student/materials/first/preview/pages") return new Promise(resolve => oldMetadata = resolve);
    if (url === "/student/materials/second/preview/pages") return new Promise(resolve => currentMetadata = resolve);
    return Promise.resolve({ id: url.split("/").pop(), title: "File" });
  }, baseWxMock());
  page.onLoad({ id: "first" });
  await flushPromises();
  page.loadMaterial("second", false);
  await flushPromises();
  oldMetadata({ previewStatus: "failed", message: "Old failure" });
  await flushPromises();
  assert.equal(page.data.previewMode, "unknown");
  assert.equal(page.data.previewMessage, "");
  page.onUnload();
  currentMetadata({ imageMode: false, pageCount: 5 });
  await flushPromises();
  assert.equal(page.data.previewMode, "unknown");
  assert.equal(page.data.pageCount, 0);
});


test("material Next offers multiple Blank files before moving to the lesson homework", async () => {
  const navigated = [];
  const materials = [
    { id: "hd", tagCode: "HD", lessonId: "lesson-1" },
    { id: "blank-1", tagCode: "Blank", lessonId: "lesson-1" },
    { id: "blank-2", tagCode: "Blank", lessonId: "lesson-1" }
  ];
  const page = loadMaterialPreviewPage(url => {
    if (url === "/student/study/course-1") return Promise.resolve({ materials, homework: [{ id: "hw", lessonId: "lesson-1", tagCode: "HW" }] });
    if (url === "/student/favorites") return Promise.resolve([]);
    if (url.endsWith("/preview/pages")) return Promise.resolve({ imageMode: false, pageCount: 1 });
    return Promise.resolve(materials.find(item => item.id === url.split("/").pop()));
  }, baseWxMock({ navigateTo({ url }) { navigated.push(url); } }));
  page.onLoad({ courseId: "course-1", lessonId: "lesson-1" });
  await flushPromises();
  page.selectTagItem({ currentTarget: { dataset: { id: "hd" } } });
  await flushPromises();
  assert.equal(page.data.showNextButton, true);
  page.goNext();
  assert.equal(page.data.contentMode, "list");
  assert.deepEqual(page.data.tagItems.map(item => item.id), ["blank-1", "blank-2"]);
  assert.deepEqual(navigated, []);
  page.selectTagItem({ currentTarget: { dataset: { id: "blank-2" } } });
  await flushPromises();
  page.goNext();
  assert.equal(page.data.contentMode, "homework");
  assert.equal(page.data.activeHomework.id, "hw");
  assert.equal(page.data.showNextButton, false);
  page.goAnswer();
  assert.deepEqual(navigated, ["/pages/answer/index?id=hw"]);
});

test("returning to the lesson list ignores a delayed material failure", async () => {
  let fail;
  const page = loadMaterialPreviewPage(url => url === "/student/favorites" ? Promise.resolve([]) : new Promise((resolve, reject) => fail = reject), baseWxMock());
  page.onLoad({ id: "slow" });
  page.lessonContents = [{ id: "slow", lessonId: "lesson-1", tagCode: "HD", contentType: "material" }];
  page.backToList();
  fail(new Error("late failure"));
  await flushPromises();
  assert.equal(page.data.contentMode, "list");
  assert.notEqual(page.data.displayTitle, "Failed to load");
  assert.equal(page.data.previewMode, "unknown");
});


test("an unloaded lesson ignores its delayed content list", async () => {
  let finish;
  const page = loadMaterialPreviewPage(() => new Promise(resolve => finish = resolve), baseWxMock());
  page.onLoad({ courseId: "course-1", lessonId: "lesson-1" });
  page.onUnload();
  finish({ materials: [{ id: "late", lessonId: "lesson-1", tagCode: "HD" }], homework: [] });
  await flushPromises();
  assert.deepEqual(page.data.tagItems, []);
  assert.equal(page.data.tagItemCountText, "0 items");
});

test("trial previews retain the chapter grant and print checks its own download URL", async () => {
  const paths = [];
  const menus = [];
  const wxMock = baseWxMock({
    downloadFile(opts) {
      paths.push(opts.url);
      opts.success({ statusCode: 200, tempFilePath: "local" });
    },
    openDocument(opts) { menus.push(opts.showMenu); opts.success(); }
  });
  const base = "/student/materials/trial";
  const grant = "?trialGrant=chapter%2B1";
  const page = loadMaterialPreviewPage(async path => {
    if (path === base) return {
      id: "trial", title: "Trial",
      previewUrl: "/api" + base + "/preview" + grant,
      downloadUrl: "/api" + base + "/download" + grant
    };
    if (path === base + "/preview/pages" + grant) return { imageMode: true, pageCount: 1 };
    if (path === "/student/favorites") return [];
    throw new Error("unexpected path " + path);
  }, wxMock);
  page.onLoad({ id: "trial" });
  await flushPromises();
  await flushPromises();
  page.openSecurePreview();
  await flushPromises();
  await page.printMaterial();
  assert.deepEqual(paths, ["/preview/pages/1", "/preview", "/download"].map(
    suffix => "https://gate.example.com/api" + base + suffix + grant
  ));
  assert.deepEqual(menus, [false, true]);
});
