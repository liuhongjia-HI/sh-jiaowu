# Starline API

统一响应：

```json
{ "code": 0, "message": "ok", "data": {} }
```

## 管理端

- `GET /api/health`
- `POST /api/auth/wechat-login`
- `POST /api/auth/admin-password-login`
- `POST /api/auth/demo-student-login`
- `GET /api/auth/captcha`
- `GET /api/auth/me`
- `POST /api/auth/change-password`
- `POST /api/auth/refresh`
- `POST /api/auth/logout`
- `GET /api/dashboard/overview`
- `GET /api/system/readiness`
- `GET /api/packages`
- `POST /api/packages`
- `POST /api/packages/{id}/copy`
- `PUT /api/packages/{id}`
- `GET /api/learning-spaces`
- `GET /api/students`
- `GET /api/students/{id}`
- `POST /api/students`
- `PUT /api/students/{id}`
- `GET /api/students/{id}/scores`
- `POST /api/students/{id}/scores`
- `PUT /api/students/{id}/scores/{scoreId}`
- `POST /api/students/{id}/remind`
- `POST /api/students/import`
- `GET /api/students/{id}/grants`
- `GET /api/students/{id}/learning-records`
- `GET /api/commercial/summary`
- `GET /api/commercial/orders`
- `POST /api/commercial/orders`
- `POST /api/commercial/orders/{id}/payments`
- `POST /api/commercial/orders/{id}/refunds`
- `POST /api/commercial/orders/{id}/contracts`
- `POST /api/commercial/orders/{id}/invoices`
- `POST /api/commercial/lesson-consumptions`
- `POST /api/commercial/renewal-reminders`
- `POST /api/commercial/parent-notices`
- `GET /api/courses`
- `POST /api/courses`
- `POST /api/courses/{id}/copy`
- `PUT /api/courses/{id}`
- `GET /api/materials`
- `POST /api/materials`
- `POST /api/materials/sync-preview`
- `POST /api/materials/sync`
- `PUT /api/materials/{id}`
- `GET /api/homework`
- `POST /api/homework`
- `PUT /api/homework/{id}`
- `GET /api/files/{id}/preview`
- `GET /api/files/{id}/download`
- `GET /api/reviews/pending`
- `POST /api/reviews/{id}/complete`
- `GET /api/notices`
- `POST /api/notices`
- `GET /api/availability/overview`
- `GET /api/availability`
- `PUT /api/availability`
- `POST /api/scheduling/candidates`
- `GET /api/schedule-classes`
- `POST /api/schedule-classes`
- `PUT /api/schedule-classes/{id}`
- `POST /api/schedule-classes/{id}/cancel`
- `GET /api/schedule-classes/pending`
- `POST /api/schedule-classes/{id}/approve`
- `POST /api/schedule-classes/{id}/reject`
- `GET /api/logs`
- `GET /api/settings`
- `PUT /api/settings`
- `GET /api/admin-staff`
- `POST /api/admin-staff`
- `PUT /api/admin-staff/{id}`
- `GET /api/teachers`
- `POST /api/teachers`
- `PUT /api/teachers/{id}`
- `POST /api/teachers/{id}/reset-password`
- `POST /api/admin-staff/{id}/reset-password`
- `GET /api/permissions/students`
- `GET /api/permissions/packages`
- `GET /api/permissions/content`
- `GET /api/grants/preview?studentId=stu-001&packageId=pkg-g05-english-s1-full`
- `POST /api/grants`

### 管理后台登录

`POST /api/auth/admin-password-login`

```json
{
  "phone": "13800000001",
  "password": "123456",
  "captchaId": "",
  "captchaAnswer": ""
}
```

仅教师、运营教务、校区管理员、超级管理员可登录管理后台。学生账号不能通过该接口登录。

登录失败会进入频率保护和失败锁定；同一账号连续失败后，后台密码登录需要先调用 `GET /api/auth/captcha` 获取验证码，并在登录请求中带上 `captchaId` 和 `captchaAnswer`。失败、锁定、验证码失败、登出、改密、重置密码都会写入操作日志，日志包含操作者 ID、IP、User-Agent 和安全事件详情。

首次创建或被重置密码的后台账号，登录返回的 `user.mustChangePassword=true`。此状态下只能访问 `GET /api/auth/me`、`POST /api/auth/change-password`、`POST /api/auth/logout`，其他后台接口返回“请先修改初始密码”。

`POST /api/auth/change-password`

```json
{
  "oldPassword": "旧密码",
  "newPassword": "Teacher2026"
}
```

新密码至少 8 位，并同时包含字母和数字。修改成功后账号 `tokenVersion` 会变化，旧 token 立即失效，需要重新登录。

`POST /api/auth/refresh` 会签发新 token 并作废当前 token，用于主动轮换登录态。

`POST /api/auth/logout` 会作废当前 token。

### 学习套餐

教师可查看套餐；运营教务、校区管理员、超级管理员可创建和编辑套餐。套餐绑定学习空间和开放内容类型，学生开通后按这些关系派生课程、资料和小挑战权限。

`POST /api/packages` / `PUT /api/packages/{id}` 请求体：

```json
{
  "name": "2025.2026学年 五年级 S1 英语 S+ 题+学习资料",
  "academicYear": "2025.2026学年",
  "grade": "五年级",
  "semester": "S1",
  "subject": "英语",
  "level": "S+",
  "phaseScope": "全学期",
  "packageType": "题+学习资料",
  "summary": "开放 S1 Q1 和 S1 Q2 英语 S+ 练习与学习资料。",
  "learningSpaceIds": ["space-g05-english-s1-q1-splus", "space-g05-english-s1-q2-splus"],
  "contentTypeCodes": ["question", "handout"],
  "status": "启用"
}
```

`contentTypeCodes` 支持：

- `course`：课程
- `question`：题
- `handout`：学习资料

`POST /api/packages/{id}/copy` 一键复制课程方案。不传请求体时，学年自动滚到当前学年（源方案如果已经是未来学年则保持），名称自动去重，学习空间和开放内容原样保留。复制结果是一份独立新方案：不带走学生开通、体验和订单。教师不可调用。

编辑已开通套餐后，系统会同步刷新该套餐对应学生的学习空间访问权限。

### 排课

师生分别填报可上课时间（`GET/PUT /api/availability`，`ownerType` 为 `teacher` 或 `student`），教务按「学科 + 年级 + 等级」协调成班。

`POST /api/scheduling/candidates` 按学科 + 年级 + 等级查找可排时间，请求体：

```json
{
  "subject": "英语",
  "grade": "五年级",
  "level": "S+",
  "classType": "1V3",
  "durationMinutes": 90,
  "startDate": "2026-06-01",
  "endDate": "2026-08-31"
}
```

- 系统只把**同年级 + 已开通同学科同等级**的学生凑在一起，并匹配授课范围覆盖该学科、年级和等级的老师；旧客户端不传 `level` 时按 `S` 处理。
- 返回的每个候选含 `availableStudents`（该时段可上的学生）和 `missingStudents`（同学科同年级但该时段没空的学生），供「协调建议」面板提示教务协调时间。
- 兼容旧入口：仅传 `courseId` + `teacherId` 时按单课程单老师查找。

`POST /api/schedule-classes` 创建单次或重复课程，`PUT /api/schedule-classes/{id}` 调整已有课次。两者都会校验同年级、同学科、同等级、老师/学生撞课和班型容量；`roomName` 仅登记，不阻塞排课。`startDate` 是单次课日期，重复排课时是首节日期，星期由日期自动推导。

- 教师只能把课程排给自己；即使直接构造其他 `teacherId`，后端也会拒绝。
- 教师创建的课程进入 `待审核`，管理员通过前不会出现在学生课表、首页待办或学生通知中。
- `ops_staff`、`campus_admin`、`super_admin` 可查看待审核队列并通过或驳回；驳回必须填写理由。
- 教师可修改自己的待审核课程；被驳回后修改视为重新提交，旧审核结论会清除并再次进入 `待审核`。已通过课程只能由管理员调整。
- 可上课时间是匹配和监管的参考范围。超出范围需要二次确认，确认后允许排课并将越界说明留给管理员审核。

```json
{
  "courseId": "course-g05-english-s1-q1",
  "teacherId": "user-teacher",
  "campusId": "campus-main",
  "roomName": "A101",
  "classType": "1V3",
  "durationMinutes": 90,
  "startTime": "19:00",
  "endTime": "20:30",
  "startDate": "2026-06-03",
  "studentIds": ["stu-001", "stu-002", "stu-003"],
  "expectedStudentCount": 3,
  "repeat": {
    "freq": "weekly",
    "interval": 2,
    "byDay": [1, 3],
    "count": 6
  }
}
```

`repeat` 不传表示只排一节。本期支持：

- `freq=daily`：每 `interval` 天重复，例如 `interval=3` 表示每 3 天一节。
- `freq=weekly`：每 `interval` 周在 `byDay` 指定的星期重复，`1` 至 `7` 表示周一至周日；不传 `byDay` 时跟随首节所在星期。例如上例表示每 2 周的周一、周三各排一节。
- 结束方式二选一：`count` 表示总课次数，`until` 表示重复到该日期（含当天）。
- 单次最多生成 200 节；整批课次先统一校验，任意一节冲突时整批不创建。
- 不自动跳过节假日和寒暑假；需要跳过的课次可生成后单独取消。
- `monthly` 和特殊日期重复尚未开放，传入 `monthly` 会明确返回“按月重复暂未开放”。

返回体在此基础上附带 `academicYear` / `semester`：按 `startDate` 落系统设置里的校历（`GET/PUT /api/settings` 的 `academicCalendar`）判定一次后固定写入，此后调校历、切学年都不会让已排课程的归属跟着变；只有真的改了开课日期或课程才会重新判定。每条校历记录除 `startDate`、`endDate` 外，还可维护 `midtermDate`、`finalDate`；两者必须落在对应学期内，且期中不得晚于期末。开课日期落不进任何校历学期时（例如假期班），退回课程所属学习空间的学期标签 + 开课日期本身的自然年 7 月 1 日规则，不阻塞建班。

### 课程内容

教师可在自己负责的学习空间内创建和编辑课程；运营教务、校区管理员、超级管理员可维护全部课程。课程必须绑定一个学习空间，年级和学科由学习空间自动派生。

`POST /api/courses` / `PUT /api/courses/{id}` 请求体：

```json
{
  "name": "五年级英语 S1 Q1 阅读课程",
  "learningSpaceId": "space-g05-english-s1-q1",
  "chapterCount": 8,
  "status": "启用"
}
```

`POST /api/courses/{id}/copy` 复制课程目录，默认同时复制讲义和练习。不传学习空间时，服务端会选同一个年级、学科、等级下的下一个阶段；没有下一阶段则留在原空间。复制结果是一门独立新课：目录节点换新 ID，讲义复用原文件、练习复用题库，截止时间和学生提交不会带走。原空间复制时讲义/练习会落成草稿，避免学生看到重复内容。教师只能复制到自己负责的学习空间。

编辑课程名称或学习空间后，系统会同步课程下已上传资料和练习的课程名称与学习空间范围。

#### 共享课程系列

管理后台的“新增课程系列”先按年级、学科、学期、阶段筛选现有学习空间，再勾选本次实际需要的班型；班型数量和名称不固定。`POST /api/course-families` 创建一份共享目录和对应班型课程：

```json
{
  "name": "五年级英语阅读课程",
  "learningSpaceIds": ["space-g05-english-s1-q1-splus", "space-g05-english-s1-q1-h"],
  "curriculum": [
    { "id": "unit-1", "type": "unit", "name": "Unit 1", "sortOrder": 1 },
    { "id": "lesson-1", "parentId": "unit-1", "type": "lesson", "name": "Lesson 1", "sortOrder": 1 }
  ]
}
```

- `GET /api/course-families` 返回当前操作者可见的系列及成员课程；成员课程仍可从 `GET /api/courses` 读取，并带 `familyId`。
- `PUT /api/course-families/{id}` 传 `{ "name": "...", "curriculum": [...] }`，一次更新系列下全部班型目录。删除已有讲义或练习绑定的课节会被拒绝。
- `POST /api/course-families/{id}/courses` 传 `{ "learningSpaceId": "..." }`，按实际配置增加一个未关联班型，直接使用现有目录，内容从空开始。
- `POST /api/course-families/import` 传 `{ "name": "...", "courseIds": ["...", "..."] }`，把原有独立课程纳入共享系列。仅接受同年级、学科、学期、阶段且班型各不相同、完整目录层级/名称/顺序一致的课程；保留课程、讲义、练习 ID，并将原课节绑定映射到共享节点。不符合条件时整批拒绝。

系列目录只存一份，讲义、练习、学生权限、提交和成绩仍按成员课程独立。已属于系列的课程不能通过 `PUT /api/courses/{id}` 单独改目录，应调用系列接口。原有未合并课程继续沿用原接口。

课程讲义列表不再提供课节行“跨班型同步”按钮；从目录维护中的“同步该课节讲义”进入时，可手动选择同范围的目标课程，系列课程只列出同系列班型；目标课节自动匹配后仍需预检查和确认。同步仅复制已发布且有文件、标签的讲义，不同步练习；目标内容独立维护。相同来源、目标和资料重复触发不会再次新增，若更换来源文件则会新增一份讲义而不覆盖目标已有版本。

### 学习资料与课后练习

教师可维护自己负责课程下的学习资料和题目；运营教务、校区管理员、超级管理员可维护全部内容。上传接口使用 `multipart/form-data`。课程讲义编辑支持 JSON 维护元数据，或用 `multipart/form-data` 提交 `file` 替换原文件（沿用上传格式校验和 50MB 限制）；替换文件时同时提交标题、课程、课节、标签、发布状态和下载权限。课后练习编辑不替换原文件。

`PUT /api/materials/{id}` 请求体：

```json
{
  "title": "五年级英语期中核心学习资料",
  "courseId": "course-g05-english-s1-q1",
  "learningSpaceId": "space-g05-english-s1-q1",
  "lessonId": "lesson-1",
  "tagCode": "HD",
  "allowDownload": true,
  "status": "已发布"
}
```

课件新增、内容文件替换并发布、从未发布状态转为已发布时，生成学生站内消息，并在资料自动通知已启用且模板就绪时进入服务号发送队列。普通改名、排序、预览重试不产生更新通知。接收范围限定当前具有正式课件授权的正常学生，排除试听、过期和撤销授权；实际微信接收人为关联且可触达的家长。没有合适模板或家长未关注，不影响站内消息。

`POST /api/materials/reorder` 传入 `{ "courseId": "...", "lessonId": "...", "materialIds": ["..."] }` 可保存一个目录节点内部的顺序。请求须包含当前账号能查看的该节点全部讲义。同课程下其他节点及无权查看的讲义保留原有位置。后台讲义列表通过 `customOrder: true` 标识该节点已有自定义顺序，学生端按保存的顺序展示已发布讲义。省略 `lessonId` 时沿用原有课程级排序。

批量上传使用 `batchId`，上传结束调用 `POST /api/materials/notification-batches/{batchId}/complete`（请求体 `{ "courseId": "..." }`）汇总同批次同课程消息；重复完成不重复创建外部发送任务。站内消息链接到 `relatedType=business` 的更新详情，返回本次资料列表与发布时间，打开详情及外发前重新校验访问权限；历史更新不会因之后开启微信配置而自动补发。

`PUT /api/homework/{id}` 请求体：

```json
{
  "title": "五年级英语阅读练习题",
  "courseId": "course-g05-english-s1-q1",
  "learningSpaceId": "space-g05-english-s1-q1",
  "deadline": "2026-06-30",
  "status": "启用"
}
```

学习资料 `status` 推荐使用 `已发布`、`停用`，学生端只展示已发布内容；后端兼容历史值 `启用` 并按已发布处理。练习仍支持 `启用`、`草稿`、`停用`，草稿和停用内容只保留在后台。

学习资料返回对象会包含 `grade`、`semester`、`subject`，这些字段由绑定的学习空间派生，后台可直接按年级、学期和学科筛选。学习资料本身不带学年——学习空间是跨学年复用的课程目录，同一个五年级英文 S1 阶段的资料每年可能更新但不需要按学年分别建档，见架构文档「学习数据权限」一节。

上传一批课程讲义后，可以将本次成功上传的资料单向同步到同年级、学科、学期和阶段的其他课程。先调用 `POST /api/materials/sync-preview` 检查目标课节会新增或替换哪些标签资料：

```json
{
  "sourceCourseId": "course-g05-english-s1-q1",
  "sourceLessonId": "course-g05-english-s1-q1-lesson-1",
  "materialIds": ["material-001", "material-002"],
  "targets": [
    { "courseId": "course-g05-english-s1-q1-splus", "lessonId": "splus-lesson-1" },
    { "courseId": "course-g05-english-s1-q1-h", "lessonId": "h-lesson-1" }
  ]
}
```

预检查返回 `snapshot` 和按目标课程分组的 `items`；每项 `action` 为 `create` 或 `replace`。确认后以相同请求调用 `POST /api/materials/sync`，并增加预检查返回的 `snapshot`。执行规则如下：

- 目标课节同标签已有资料时原位替换，保留目标资料 ID、浏览数和排序；其他标签不变。
- 目标资料复用源资料的 `fileId`，不会重复上传或生成文件预览任务；各课程的资料记录保持独立。
- 每个目标课程合并产生一次课程内容通知和一条审计记录；整批目标在同一事务内写入。
- 预检查后源资料或目标资料发生变化时执行会失败，客户端需重新预检查。网络超时后重复提交相同请求不会重复创建资料或通知。
- 同步失败不回滚此前已成功的源课程上传；客户端可保留选择并重试同步。

题库题目的 `stem` 支持轻量富文本，可包含加粗、列表、颜色和图片 URL。学生端会按富文本渲染题干，适合阅读理解、图形题等复杂题型；结构化题型仍建议使用选项和答案字段，便于自动判分。

### 系统设置

校区管理员、超级管理员可查看和修改系统设置。

`PUT /api/settings` 请求体：

```json
{
  "key": "downloadPolicy",
  "value": "允许下载带水印PDF"
}
```

可维护的 `key` 包括：`grades`、`semesters`、`watermarkRule`、`downloadPolicy`、`miniProgramDomainStatus`、`productionApiDomain`、`officialAccountBindingStatus`、`templateMessageStatus`。管理端使用固定的 G1-G12 年级定义，不再提供 `grades` 自由文本入口；该历史键继续保留以兼容旧数据。`semesters` 和学年校历在“教学配置”维护，水印与微信接入在“系统设置”维护。`downloadPolicy` 只能为“仅在线预览”或“允许下载带水印PDF”。允许下载时，学生拿到的是服务端写入专属水印、使用 AES-256 加密并设置禁止复制/编辑/打印权限位的 PDF；学生从不获取原始文件。PDF 权限位用于阻止普通阅读器操作，不能替代 DRM，也不能保证绝对防截图或 OCR。当前学年由系统按日期自动判断（每年 7 月 1 日切换），无需维护；套餐开通有效期按“学年校历”自动计算。成功后返回完整设置对象，并记录操作日志。

学科颜色、简称和排序属于学科元数据，不放入系统设置 JSON：`GET /api/subjects` 获取完整列表，校区管理员和超级管理员可通过 `PUT /api/subjects/{id}` 维护 `shortLabel`、`color`、`sortOrder` 与 `status`。学科名称不在此接口修改，避免破坏已有课程、学习空间和历史数据的关联。列表项带只读字段 `deletable`；仅当学科不是系统内置、且未被课程、套餐、资料、练习、题库、辅导关系或成绩引用时为 `true`。空的残留学习空间不阻止删除，相关年级目录项会同步移除。校区管理员和超级管理员可通过 `DELETE /api/subjects/{id}` 删除这类残留学科。内置学科（含已停用的综合科学、历史）不能删除，如不再开设请改为停用。

`GET /api/grade-subjects` 返回年级课程目录。校区管理员和超级管理员通过 `PUT /api/grade-subjects/{id}` 单条新增或修改目录项；服务端在锁内合并最新目录，避免旧页面全量覆盖其他管理员刚保存的内容。新增项的年级必须属于 G1-G12，学科必须来自当前已启用的学科主数据；已有项不能改变年级或学科，但可继续维护展示别名、封面、简介、排序、体验课程和目录显示状态。`status=启用` 表示在学生端目录显示，`status=停用` 表示隐藏，不改变课程、学生权限或历史学习记录。旧的批量 `PUT /api/grade-subjects` 接口继续保留用于兼容。

`GET /api/system/readiness` 返回上线配置检查结果：

```json
{
  "readyCount": 2,
  "totalCount": 6,
  "items": [
    {
      "key": "productionApiDomain",
      "title": "生产接口域名",
      "status": "ready",
      "message": "已配置生产接口域名：https://api.starlineeducation.com.cn"
    }
  ]
}
```

`status` 支持 `ready`、`warning`、`missing`。小程序域名备案、公众号关联、模板消息审核属于外部平台事项，系统只读取设置项中的人工确认结果；公众号发送配置和学生 openid 覆盖率由后端根据当前配置和学生档案计算。

### 教师管理

仅 `campus_admin`、`super_admin` 可访问。校区管理员只能查看和维护自己校区的教师。

`GET /api/teachers` 返回教师账号视图：

```json
{
  "id": "user-teacher",
  "name": "英语老师",
  "phone": "13800000004",
  "campusId": "campus-main",
  "learningSpaceIds": ["space-g05-english-s1-q1", "space-g05-english-s1-q2"],
  "learningSpaces": ["五年级英语 S1 Q1", "五年级英语 S1 Q2"],
  "grades": ["五年级"],
  "subjects": ["英语"],
  "canUploadHandout": true,
  "canUploadQuestion": true,
  "canReview": true,
  "accountStatus": "正常",
  "bindStatus": "已绑定",
  "remark": ""
}
```

`POST /api/teachers` / `PUT /api/teachers/{id}` 请求体：

```json
{
  "name": "英语老师",
  "phone": "13800000004",
  "learningSpaceIds": ["space-g05-english-s1-q1", "space-g05-english-s1-q2"],
  "canUploadHandout": true,
  "canUploadQuestion": true,
  "canReview": true,
  "accountStatus": "正常",
  "remark": "负责五年级英语"
}
```

新增教师固定写入 `teacher` 角色，默认 `accountStatus=正常`、`bindStatus=待绑定`，前端不提供角色选择。

`POST /api/teachers/{id}/reset-password` 可由校区管理员或超级管理员重置教师密码。返回一次性临时密码，并要求教师下次登录后立即修改。

`POST /api/admin-staff/{id}/reset-password` 仅超级管理员可用，用于重置后台管理人员密码。重置后旧 token 失效，账号下次登录必须改密。

### 批改反馈

教师需拥有 `canReview=true`；运营教务、校区管理员、超级管理员可直接批改。

`POST /api/reviews/{id}/complete` 请求体：

```json
{
  "score": 95,
  "teacherComment": "阅读依据找得很准，继续保持。",
  "reward": "阅读小星星",
  "finalStatus": "已批改"
}
```

`finalStatus` 可选 `待复核`、`已批改`，不传时默认 `已批改`。提交为 `待复核` 时会保留在批改看板的复核栏，学生端可查看当前反馈；提交为 `已批改` 时从待处理列表移除，并自动生成批改完成提醒。

### 通知提醒

教师、运营教务、校区管理员、超级管理员可查看通知。教师发送通知时，接收对象、标题或内容需包含自己负责的学科；运营教务和管理员可发送到任意对象或 `全部学生`。

`POST /api/notices` 请求体：

```json
{
  "type": "练",
  "title": "英语阅读挑战已发布",
  "target": "五年级英语班",
  "summary": "今天完成 S1 Q1 阅读挑战。",
  "channel": "站内通知",
  "relatedType": "homework",
  "relatedId": "hw-xxx"
}
```

`channel` 支持 `站内通知` 和 `公众号模板消息`。使用 `公众号模板消息` 时需额外传 `recipientOpenId`，并配置：

- `WECHAT_OFFICIAL_ACCOUNT_APPID`
- `WECHAT_OFFICIAL_ACCOUNT_SECRET`
- `WECHAT_OFFICIAL_ACCOUNT_TEMPLATE_ID`

若请求体未传 `recipientOpenId`，且 `target` 精确匹配学生姓名或手机号，后端会自动使用学生档案里的 `officialAccountOpenId`。公众号配置或接收人 openid 缺失时，通知会保存为 `待配置` 并记录 `failureReason`；发送失败会保存为 `发送失败`。可调用 `POST /api/notices/{id}/retry` 补发，补发次数记录在 `retryCount`。

使用 `公众号模板消息` 时，后端会同时生成一条同内容的 `站内通知`，供后台对照发送记录；这条站内副本不再进入学生端通知页。公众号模板消息记录用于后台查看发送状态、失败原因和补发次数。

创建已启用练习，或把草稿/停用练习改为启用时，系统会按“应提交学生”逐个生成 `公众号模板消息` 通知记录，`relatedType=homework`，`relatedId` 为练习 ID；缺少公众号配置或学生 openid 时同样保存为可补发记录。

确认排课、调整课程和取消课程时，系统会按课程学生逐个生成 `公众号模板消息` 通知记录，`relatedType=schedule`，`relatedId` 为排课 ID；通知内容包含课程、上课日、时间、老师和教室信息，缺少公众号配置或学生 openid 时同样保存为可补发记录。

学生端只返回当前学生的课程内容更新通知：老师给某门课上传或重新发布讲义时，系统按当时已开通该课讲义的学生逐条投递，文案为 `{年级码}{学科}课已上传新内容，请查看`，`relatedType=course`。后开通课程的学生看不到进班前的历史消息。练习发布、批改、排课和后台手动通知仍可在管理端/公众号链路中保留，但不会进入小程序通知页。`公众号模板消息` 原始记录、`待配置`、`发送失败` 的通知只在后台保留，供教务查看失败原因和补发。

### 公众号模板群发

微信基础配置为单例，不区分开发、测试和生产配置组：

- `GET /api/wechat/settings`：返回脱敏配置。
- `PUT /api/wechat/settings`：保存小程序和公众号配置；敏感值留空表示不修改。
- `GET|POST /api/wechat/official-account/callback`：公众号服务器验证及关注/取消关注事件回调，支持明文和安全模式。

模板和关注者：

- `GET /api/official-account/templates`
- `POST /api/official-account/templates/sync`
- `POST /api/official-account/followers/sync`

群发活动：

- `POST /api/official-account/campaigns/preview`：按年级计算学生、家长和可触达人数。
- `POST /api/official-account/campaigns`：保存草稿或创建发送任务。
- `GET /api/official-account/campaigns`
- `GET /api/official-account/campaigns/:id`
- `POST /api/official-account/campaigns/:id/retry`

模板结构和字段顺序来自公众号接口，管理端只编辑字段值。接收人由年级学生经 `guardian_students`、家长 `union_id` 和公众号关注者关系计算，同一个公众号 OpenID 在一次活动中只发送一次。

### 学生管理

教师可按负责课程和班级查看学生；运营教务、校区管理员、超级管理员可新增、编辑、导入、提醒和开通套餐。

`POST /api/students` / `PUT /api/students/{id}` 请求体：

```json
{
  "name": "小明",
  "phone": "18500009069",
  "grade": "五年级",
  "schoolName": "星河小学",
  "officialAccountOpenId": "oa-openid-001",
  "accountStatus": "正常",
  "remark": "家长周末可联系"
}
```

`POST /api/students/import` 使用 `multipart/form-data` 上传 `file`，CSV 字段顺序为 `name, phone, grade, schoolName, remark, officialAccountOpenId`。

学生账号不物理删除，停用后学生端接口会返回账号停用错误。

学生列表和学生详情会返回 `lastStudyAt`、`lastSubmittedAt`、`lastSubmissionStatus`，用于教务同时判断最近学习时间和最近一次练习提交/批改状态。

### 成绩对比

教师、运营教务、校区管理员、超级管理员可在可见学生范围内录入成绩。教师还必须负责该学生年级对应的学科范围。

`POST /api/students/{id}/scores` / `PUT /api/students/{id}/scores/{scoreId}` 请求体：

```json
{
  "subject": "数学",
  "examType": "期中",
  "examName": "入学测评",
  "examDate": "2026-06-24",
  "score": 86,
  "fullScore": 100,
  "averageScore": 78,
  "teacherComment": "继续巩固计算准确率。"
}
```

`examType` 支持 `期中`、`期末`、`单元测`、`模拟考`、`阶段测评`；未传时默认 `阶段测评`。

`GET /api/students/{id}/scores` 按学科返回首次成绩、最近成绩、提升说明、`problemPoint` 和 `nextStep`，并按各学科最近考试日期倒序排列；最近成绩也会进入学生成长轨迹。学生端成绩页会把考试成绩和平时练习分区展示，考试成绩显示趋势、问题点和下一步建议。

### 开通套餐

运营教务、校区管理员、超级管理员可给学生开通套餐。提交前先调用预览接口，确认本次会开放的课程、资料和练习。

`GET /api/grants/preview?studentId=stu-001&packageId=pkg-g05-english-s1-full` 返回：

```json
{
  "studentId": "stu-001",
  "packageId": "pkg-g05-english-s1-full",
  "studentName": "小明",
  "packageName": "2025.2026学年 五年级 S1 英语 题+学习资料",
  "alreadyOpened": true,
  "existingUntil": "2027-05-22",
  "learningSpaces": ["五年级英语 S1 Q1"],
  "contentTypes": ["题", "学习资料"],
  "openCourses": [],
  "openMaterials": ["五年级英语 S1 Q1 核心学习资料"],
  "openHomework": ["五年级英语 S1 Q1 练习题"],
  "blockedContent": ["课程"],
  "effectiveDefault": "今天起 365 天"
}
```

`alreadyOpened=true` 表示学生已有生效中的同套餐权限，前端会提示当前有效期并避免重复提交。`POST /api/grants` 请求体为 `{ "studentId": "stu-001", "packageId": "pkg-g05-english-s1-full" }`，成功后同步刷新学生学习权限。

误给某名学生开通套餐时，可调用 `DELETE /api/grants/{packageId}?studentId=stu-001` 撤销该学生的这项套餐权限。此操作只收回该套餐覆盖的课程、讲义和练习，不会删除共享套餐，也不会影响其他学生；单独开通的内容仍应通过 `PUT /api/grants/direct` 调整。

### 商业订单与课消

运营教务、校区管理员、超级管理员可维护商业记录。收款在线下完成，系统只登记收款、课消、合同、发票和续费跟进；学习权限仍需通过“开通套餐”手动开通。

`POST /api/commercial/orders`

```json
{
  "studentId": "stu-001",
  "packageId": "pkg-g05-english-s1-full",
  "amountCent": 128000,
  "lessonTotal": 10,
  "remark": "暑期英语专项"
}
```

`POST /api/commercial/orders/{id}/payments`

```json
{
  "amountCent": 128000,
  "method": "微信支付",
  "transactionNo": "wx-202606190001"
}
```

`POST /api/commercial/orders/{id}/refunds`

```json
{
  "amountCent": 20000,
  "reason": "家长申请退部分课时"
}
```

`POST /api/commercial/orders/{id}/refund-and-suspend` 用于**全额退费并停止学生后续服务**：退款金额必须恰好等于该订单尚未退还的实收金额，且学生不能仍有其他有效套餐。成功后系统会在同一事务内登记退款、停用该学生账号、撤销该订单套餐的有效权限，并从未来课次中移除该学生；历史订单、课消、成绩和学习记录均保留。部分退款或仍有其他套餐时，请继续使用普通退款接口，不能停用整个账号。

```json
{
  "amountCent": 128000,
  "reason": "家长线下退款，停止后续服务"
}
```

`POST /api/commercial/orders/{id}/contracts` 记录合同签署；`POST /api/commercial/orders/{id}/invoices` 记录开票；`POST /api/commercial/lesson-consumptions` 登记课消，超过订单剩余课时会被拒绝；`POST /api/commercial/renewal-reminders` 创建续费跟进；`POST /api/commercial/parent-notices` 给家长发送订单相关通知，并同步生成可追踪通知记录，`relatedType=commercial_order`，缺少公众号配置或学生 openid 时会返回 `待配置`，可通过通知页补发。

## 学生端

登录：小程序调用 `wx.login()` 获取 code 上送。配置环境变量 `WECHAT_APPID`、`WECHAT_SECRET` 后，后端通过 `jscode2session` 用真实 code 换取 openId；未配置时走演示映射（code 即 openId 后缀，如 `student`），保证本地无凭据可用。

- `POST /api/auth/wechat-login`
- `POST /api/auth/demo-student-login`：仅本地接口调试可用，不作为小程序默认登录入口；小程序使用 `POST /api/auth/wechat-login` 进行真实微信登录和手机号授权绑定。

多子女家庭的静默登录可额外携带 `selectedStudentId`。服务端只会在该家长仍有效关联的学生范围内恢复当前孩子，适合不同设备分别记住各自正在查看的孩子。

首次绑定时，小程序需同时提交 `studentName`、`schoolName`、`grade` 和手机号授权凭据。后端不会为未识别微信自动创建临时学生账号；它会按手机号找到后台学生账号，并校验姓名、年级和已登记学校；手机号未匹配、手机号匹配多个账号、姓名或年级不一致、已绑定其他微信、账号停用时会拒绝绑定并返回明确提示。

```json
{
  "code": "wx-login-code",
  "phoneCode": "getPhoneNumber-code",
  "studentName": "小明",
  "schoolName": "星河小学",
  "grade": "五年级"
}
```

- `GET /api/student/home`
- `GET /api/student/study`
- `GET /api/student/study/{id}` — 学习详情（课程 + 资料 + 小挑战 + 学习地图站点 + 进度）
- `GET /api/student/materials/{id}` — 资料详情
- `GET /api/student/homework/{id}` — 小挑战题目详情（含 `questions`）
- `GET /api/student/homework/{id}/download` — 有下载权限时返回服务端生成的带水印 PDF；无权限或文件未生成时拒绝返回原文件
- `GET /api/student/tasks`
- `GET /api/student/notices`
- `GET /api/student/me`
- `GET /api/student/availability` / `PUT /api/student/availability`
- `GET /api/student/schedule`
- `POST /api/student/submissions` — 提交小挑战，自动判分，返回 `{ submissionId, status, score }`
- `GET /api/student/submissions/{id}` — 查看批改结果（分数、评语、奖励）
- `GET /api/student/growth` — 成长轨迹（提交记录 + 已学资料 + 最近成绩，按时间倒序）
- `GET /api/student/scores` — 当前学生成绩对比
- `GET /api/student/badges` — 徽章墙，`obtained` 由真实学习数据派生
- `GET /api/student/favorites` — 我的收藏列表
- `POST /api/student/favorites` — 收藏内容，请求体 `{ "targetType": "material|homework", "targetId": "mat-xxx" }`
- `DELETE /api/student/favorites/{id}` — 取消收藏

`GET /api/student/study` 返回 `{ student, courses: [{ ...course, progress }], materials }`，`progress` 为真实学习进度；学生端可根据 `student.openedPackages` 区分“未开通套餐”和“已开通但暂无课程内容”。`student.openedSubjects` 是已开通套餐对应的去重学科（英文/英语视为同一门），首页“在学课程”数字使用该数量。
`GET /api/student/tasks` 返回任务数组，`studentStatus`（待完成/已完成）、`score`、`submissionId` 由提交记录派生。
`GET /api/student/home` 返回学生首页聚合数据，包含：

- `courses`：当前学生可学习的课程卡片（含每门课程的真实 `progress`），首页有多门课程时可用于轮播展示。
- `continueProgress`：当前推荐课程学习进度。
- `todayTodos`：今日待办，聚合作业、下一节课、课堂反馈和学习提醒授权入口。
- `classroomFeedback`：课后课堂反馈，由已批改提交沉淀，展示课程、练习、老师、分数、表现、重点和下一步。
- `subscriptionReminder`：微信订阅消息提醒配置状态；`templateIds` 来自 `WECHAT_MINIPROGRAM_SUBSCRIBE_TEMPLATE_IDS`，小程序用它调用 `wx.requestSubscribeMessage`。

`POST /api/student/submissions` 请求体：

```json
{
  "homeworkId": "hw-g05-english-s1-q1",
  "answers": [
    { "questionId": "q1", "choice": "A", "text": "" },
    { "questionId": "q2", "choice": "", "text": "今天学会了抓中心句" }
  ]
}
```


### 学科有效性与直接开通保存

新增、续期和扩大开通权限须满足：学科存在于 `subjects` 且启用、空间存在且启用、学生当前年级匹配、学科及等级符合该年级规则。直接开通及套餐预览/开通共用后端校验；年级展示目录不作为授权白名单。

学生详情的 `openingMatrix` 只返回可新增范围，每项包含 `subjectId`、`subjectSortOrder` 和规范 `subject`。`grants` 保留旧记录，不可新增范围的授权附带 `openingBlockedReason`；有效期及学生端已有权限不会因为学科启停而自动改变。

`PUT /api/grants/direct` 的 `selections` 替换当前可新增范围内的直接开通。空数组只清空这部分权限；无法新增的历史直接授权默认保留。可选 `revokeDirectLearningSpaceIds: string[]` 明确撤销指定学生的历史直接授权，不得与选中项冲突，不影响套餐权限。已到期记录不可用该字段重新开通。

旧客户端若原样回传不可新增范围的未到期直接权限，服务端只保留原记录，不调整其日期；新增或修改此类权限会整次失败。公共 `startsAt/endsAt` 只应用于当前可新增且选中的范围。校验失败不提交任何部分变更。

## 公众号自动业务通知（2026-10-01）

管理端接口限定运营、校区管理员与超级管理员；沿用 `X-Operator-ID` / `X-Operator-Name` 和 `{ code, message, data }`。学生接口使用现有登录凭证。

| 方法 | 路径（均在 `/api` 下） | 用途 |
| --- | --- | --- |
| GET | `/official-account/automatic-notices` | 模板绑定、开关、字段契约、配置就绪原因 |
| PUT | `/official-account/automatic-notices/:kind` | 保存绑定和试运行学生范围；启用时间由服务端生成 |
| GET | `/official-account/automatic-notice-tasks` | 发送任务及可补发状态；收件 OpenID 已脱敏 |
| POST | `/official-account/automatic-notice-tasks/:id/retry` | 仅补发仍有效且明确失败的任务 |
| GET | `/student/business-notices/:id` | 经有效家长关系核验的事件快照和最新课次；需要时返回 `canSwitch` |

首期 `kind`：`schedule_confirmed`、`schedule_changed`、`schedule_reminder`。`homework_submitted` 已在本地接入（默认关闭，尚未部署）；`homework_published`、`review_completed` 已完成本地站内事件，公众号模板字段待补齐；`review_exception` 仍待业务流程接入，不可启用。缺少模板的取消事件生成站内记录。

绑定请求字段：`templateId`（实际微信模板 ID）、`enabled`、`studentIds`（空表示所有符合条件学生）。`requiredFields` 与启用时间均由服务端维护；不能通过请求覆盖字段契约。首期三个场景默认关闭，首次启用不补发历史确认/调课。

自动任务列表无记录时返回 `data: []`。

状态：`待发送`、`发送中`、`微信已受理`、`已送达`、`发送失败`、`配置错误`、`不可触达`、`结果待确认`、`已失效`。`acceptedAt` 表示微信接口受理；`deliveredAt` 仅在成功回执后记录，不表示家长已读。手动推送收件记录新增 `messageId`、`acceptedAt`、`deliveredAt`，成功计数包含已受理和已送达。

课程事件、站内记录与任务在业务事务内落库；工作器每 15 秒检查到期任务，发送在事务和业务锁之外执行。临时失败间隔 1/5/15 分钟，共最多 4 次尝试；明确失败的人工补发重新开始尝试。结果不确定使用原 `client_msg_id`，超过微信 10 分钟防重窗口不自动重发。提醒按上海时区提前 2 小时，窗口外提前到上课日前一天 20:00；停机恢复也遵守 08:00—21:00 窗口，到开课时即失效。

模板结果回调复用现有公众号回调入口，验证签名或 AES 解密，处理 `TEMPLATESENDJOBFINISH` 的 `MsgID`、`FromUserName`、`Status`。重复成功回执不被后续失败回执覆盖；允许回执先于发送结果持久化。

通知详情返回的历史和当前课次仅保留目标孩子的成员信息，不返回其他孩子或内部排课备注。切换孩子必须继续调用 `/student/accounts/:id/switch` 获取对应凭证。旧链接在关系失效或账号停用后不可读取。

### 作业提交成功通知（T16，本地实现）

`POST /student/submissions` 新增可选 `requestId`，格式为 1—64 位字母、数字、下划线或短横线。新版小程序为每次提交生成并持久化该编号；超时后相同答案重试复用，成功后清除。服务端按学生和编号唯一保存，相同请求返回原记录；相同编号携带不同作业或答案返回错误。编号区分大小写，持久化实例通过 MySQL 提交锁读取已保存记录，保护跨实例重试。旧客户端不传编号仍兼容，但无法获得跨请求重试去重保证。

提交、待批改记录、站内通知及自动任务在同一事务中保存。事件使用真实提交记录 ID 和提交时间，50738 字段为 `thing6` 课程、`thing2` 作业、`time4` 提交时间；缺少真实课程名称时配置校验阻止发送。任务有效期为提交后 24 小时，发送前重新检查提交归属、作业访问权限和家长关系。详情中的 `relatedId` 跳转本次提交结果；明确重新提交使用新编号，产生新记录和新事件。

本项尚未部署、上传或真机验收；现有生产 release 和已上传开发版本仍为课程通知阶段。

### 作业发布及最终批改完成（T18，站内部分本地实现）

作业从草稿或停用转为启用时，按学生实际作业访问权限生成 `homework_published` 事件；重复保存启用状态不产生新事件，真实重新发布产生新批次。最终批改状态为 `已批改` 时，以真实提交编号产生 `review_completed` 事件；`待复核` 仅生成站内状态更新，不产生最终完成事件。事件和站内记录沿用业务事务落库，详情 `relatedId` 分别指向作业及提交结果。

两种场景已停止使用通用旧公众号模板。匹配模板及字段契约尚未准备，开关不可启用；当前实现仅生成站内事件。未部署，公众号发送和真机验收仍待完成。
