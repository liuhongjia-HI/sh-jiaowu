package learning

// StudentActiveOpening is a deduplicated currently effective course scope.
type StudentActiveOpening struct {
	Grade   string `json:"grade"`
	Subject string `json:"subject"`
	Level   string `json:"level"`
}

type Student struct {
	// ActiveOpenings derives current access independently of historical package records.
	ActiveOpenings []StudentActiveOpening `json:"activeOpenings"`

	ID        string `json:"id"`
	Name      string `json:"name"`
	Nickname  string `json:"nickname,omitempty"`
	AvatarURL string `json:"avatarUrl,omitempty"`
	// Grade 是按入学基准推导出的当前年级，不直接持久化，也不接受前端写入。
	Grade string `json:"grade"`
	// EnrollmentAcademicYear 与 EnrollmentGrade 是年级推导的基准，入学后不再变化。
	EnrollmentAcademicYear string `json:"enrollmentAcademicYear,omitempty"`
	EnrollmentGrade        string `json:"enrollmentGrade,omitempty"`
	Graduated              bool   `json:"graduated,omitempty"`
	Phone                  string `json:"phone"`
	SchoolName             string `json:"schoolName,omitempty"`
	GuardianName           string `json:"guardianName,omitempty"`
	OfficialAccountOpenID  string `json:"officialAccountOpenId,omitempty"`
	// OpenedSubjects 是已开通套餐对应的去重学科；英文/英语视为同一门。
	OpenedPackages    []string            `json:"openedPackages"`
	OpenedPackageRefs []StudentPackageRef `json:"openedPackageRefs"`
	OpenedSubjects    []string            `json:"openedSubjects"`
	LearningStatus    string              `json:"learningStatus"`
	AccountStatus     string              `json:"accountStatus"`
	// RegistrationSource 由服务端写入，用于区分小程序自助建档与后台/导入建档。
	RegistrationSource string `json:"registrationSource,omitempty"`
	// FollowUpStatus 是运营视图的派生状态，不影响学生登录或学习权限。
	FollowUpStatus       string `json:"followUpStatus,omitempty"`
	StreakDays           int    `json:"streakDays"`
	AverageScore         int    `json:"averageScore"`
	BadgeCount           int    `json:"badgeCount"`
	Remark               string `json:"remark,omitempty"`
	BindStatus           string `json:"bindStatus"`
	CreatedAt            string `json:"createdAt"`
	LastStudyAt          string `json:"lastStudyAt,omitempty"`
	LastSubmittedAt      string `json:"lastSubmittedAt,omitempty"`
	LastSubmissionStatus string `json:"lastSubmissionStatus,omitempty"`
	EffectiveUntil       string `json:"effectiveUntil,omitempty"`
	// ActiveTutoringAssignments 是学生当前有效的辅导关系摘要，供管理端列表直接展示。
	// 已结束关系只在学生详情的辅导关系页签中展示，避免列表混入历史老师。
	ActiveTutoringAssignments []TutoringAssignmentSummary `json:"activeTutoringAssignments,omitempty"`
}

type StudentPackageRef struct {
	PackageID   string `json:"packageId"`
	PackageName string `json:"packageName"`
}

type TutoringAssignmentSummary struct {
	TeacherID   string `json:"teacherId"`
	TeacherName string `json:"teacherName"`
	SubjectName string `json:"subjectName"`
	LevelCode   string `json:"levelCode"`
	Role        string `json:"role"`
	StartsAt    string `json:"startsAt"`
}

type StudentUpsertRequest struct {
	Name                  string `json:"name"`
	Phone                 string `json:"phone"`
	Grade                 string `json:"grade"`
	SchoolName            string `json:"schoolName"`
	GuardianName          string `json:"guardianName"`
	OfficialAccountOpenID string `json:"officialAccountOpenId"`
	AccountStatus         string `json:"accountStatus"`
	Remark                string `json:"remark"`
}

type StudentProfileUpdateRequest struct {
	Nickname     string `json:"nickname"`
	AvatarURL    string `json:"avatarUrl"`
	StudentName  string `json:"studentName"`
	Grade        string `json:"grade"`
	SchoolName   string `json:"schoolName"`
	GuardianName string `json:"guardianName"`
	// PhoneCode 只能是微信 getPhoneNumber 返回的一次性授权码，后端负责换取真实手机号。
	// 不接受前端直接提交明文手机号，避免客户端伪造绑定关系。
	PhoneCode string `json:"phoneCode,omitempty"`
}

// GuardianProfileUpdateRequest 只包含登录家长自己的微信展示资料。
// 家长可切换多个学生，因此头像和昵称不能写入某个学生档案。
type GuardianProfileUpdateRequest struct {
	Nickname  string `json:"nickname"`
	AvatarURL string `json:"avatarUrl"`
}

type StudentQuery struct {
	Keyword        string
	Grade          string
	AccountStatus  string
	LearningStatus string
	PackageState   string
	FollowUpState  string
}

// Guardian 是登录主体：家长用手机号/微信登录，登录之后可能同时看得到多个孩子。
// 学生档案（Student）本身不再假定"一个手机号 = 一个孩子"，谁能看哪个孩子由
// GuardianStudent 关系表决定，而不是靠 students.phone 撞出来。
type Guardian struct {
	ID        string `json:"id"`
	Phone     string `json:"phone"`
	OpenID    string `json:"openId,omitempty"`
	UnionID   string `json:"unionId,omitempty"`
	Name      string `json:"name,omitempty"`
	Nickname  string `json:"nickname,omitempty"`
	AvatarURL string `json:"avatarUrl,omitempty"`
	// LastStudentID 只是新会话默认展示哪个孩子的提示值，不是权威状态——权威值
	// 是 token 里的 activeStudentID，每次切换只更新这里，从不用来做权限判断。
	LastStudentID string `json:"lastStudentId,omitempty"`
	AccountStatus string `json:"accountStatus"`
}

// GuardianRelation 描述家长和学生之间是什么关系，决定权限展示和消息落款怎么称呼。
type GuardianRelation string

const (
	GuardianRelationSelf   GuardianRelation = "本人"
	GuardianRelationFather GuardianRelation = "爸爸"
	GuardianRelationMother GuardianRelation = "妈妈"
	GuardianRelationOther  GuardianRelation = "其他家长"
	// GuardianRelationGuardian 是登录时自动建立关系的默认值——系统不知道
	// 登录的人是爸爸、妈妈还是本人，只知道"是这个孩子的家长"。具体是谁由
	// 家长自己在后续管理里改，不强求登录那一刻就填清楚。
	GuardianRelationGuardian GuardianRelation = "家长"
)

// GuardianStudentStatus 决定这个孩子还出不出现在家长的切换器里。结课/退费不能
// 直接删关系——家长事后还要能查到历史学习记录，只是不再默认展示。
type GuardianStudentStatus string

const (
	GuardianStudentActive   GuardianStudentStatus = "在读"
	GuardianStudentInactive GuardianStudentStatus = "结课"
	// GuardianStudentPending 表示家长已提交添加申请，待管理员审核。
	// 它不会通过 GuardianStudentActive，因此待审核学生不能被切换或访问。
	GuardianStudentPending GuardianStudentStatus = "待审核"
)

// GuardianStudent 是家长与学生的多对多关系：一个家长可能关联多个孩子（多子女），
// 一个孩子也可能关联多个家长（爸爸/妈妈各自的微信）。
type GuardianStudent struct {
	GuardianID string                `json:"guardianId"`
	StudentID  string                `json:"studentId"`
	Relation   GuardianRelation      `json:"relation"`
	IsPrimary  bool                  `json:"isPrimary,omitempty"`
	Status     GuardianStudentStatus `json:"status"`
}

type StudentLearningRecord struct {
	ID          string `json:"id"`
	Type        string `json:"type"`
	Title       string `json:"title"`
	Course      string `json:"course"`
	Status      string `json:"status"`
	Score       int    `json:"score,omitempty"`
	FullScore   int    `json:"fullScore,omitempty"`
	OccurredAt  string `json:"occurredAt"`
	Description string `json:"description"`
}

type StudentScoreRecord struct {
	ID             string `json:"id"`
	StudentID      string `json:"studentId"`
	Subject        string `json:"subject"`
	ExamType       string `json:"examType"`
	ExamName       string `json:"examName"`
	ExamDate       string `json:"examDate"`
	Score          int    `json:"score"`
	FullScore      int    `json:"fullScore"`
	AverageScore   int    `json:"averageScore,omitempty"`
	TeacherComment string `json:"teacherComment,omitempty"`
	CreatedBy      string `json:"createdBy,omitempty"`
	CreatedAt      string `json:"createdAt"`
	UpdatedAt      string `json:"updatedAt"`
}

type StudentScoreUpsertRequest struct {
	Subject        string `json:"subject"`
	ExamType       string `json:"examType"`
	ExamName       string `json:"examName"`
	ExamDate       string `json:"examDate"`
	Score          int    `json:"score"`
	FullScore      int    `json:"fullScore"`
	AverageScore   int    `json:"averageScore"`
	TeacherComment string `json:"teacherComment"`
}

type StudentScoreSummary struct {
	Subject        string               `json:"subject"`
	Records        []StudentScoreRecord `json:"records"`
	FirstRecord    *StudentScoreRecord  `json:"firstRecord,omitempty"`
	LatestRecord   *StudentScoreRecord  `json:"latestRecord,omitempty"`
	Improvement    int                  `json:"improvement"`
	ImprovementPct int                  `json:"improvementPct"`
	Description    string               `json:"description"`
	ProblemPoint   string               `json:"problemPoint,omitempty"`
	NextStep       string               `json:"nextStep,omitempty"`
}

type StudentDetail struct {
	Student         Student                  `json:"student"`
	Grants          []StudentGrant           `json:"grants"`
	OpeningMatrix   []StudentOpeningScope    `json:"openingMatrix"`
	Permissions     StudentPermissionSummary `json:"permissions"`
	LearningRecords []StudentLearningRecord  `json:"learningRecords"`
	Notices         []Notice                 `json:"notices"`
	Logs            []OperationLog           `json:"logs"`
}

type StudentImportRowError struct {
	Row     int    `json:"row"`
	Message string `json:"message"`
}

type StudentImportResult struct {
	SuccessCount int                     `json:"successCount"`
	FailedCount  int                     `json:"failedCount"`
	Errors       []StudentImportRowError `json:"errors"`
}

type StudentRemindResult struct {
	NoticeID string `json:"noticeId"`
	Message  string `json:"message"`
}

type StudentCleanupResult struct {
	DeletedCount int      `json:"deletedCount"`
	DeletedIDs   []string `json:"deletedIds"`
}

type StudentBatchDeleteRequest struct {
	StudentIDs []string `json:"studentIds"`
}

type StudentCourseCard struct {
	Course
	TrialLessonCount int    `json:"trialLessonCount,omitempty"`
	TrialLevel       string `json:"trialLevel,omitempty"`
	TrialSemester    string `json:"trialSemester,omitempty"`
	TrialPhase       string `json:"trialPhase,omitempty"`
	DisplayName      string `json:"displayName,omitempty"`
	Progress         int    `json:"progress"`
	OpenedAt         string `json:"openedAt,omitempty"`
	AvailableAt      string `json:"availableAt,omitempty"`
	HighlightUntil   string `json:"highlightUntil,omitempty"`
	IsNew            bool   `json:"isNew"`
}

type GradeSubjectLevelsUpdateRequest struct {
	Levels []string `json:"levels"`
}

// GradeSubjectMetadata 描述某年级的学科目录；Levels 为 nil 时沿用现有班型。
type GradeSubjectMetadata struct {
	ID              string   `json:"id"`
	GradeCode       string   `json:"gradeCode"`
	Grade           string   `json:"grade"`
	Subject         string   `json:"subject"`
	DisplayName     string   `json:"displayName"`
	ImageURL        string   `json:"imageUrl,omitempty"`
	Summary         string   `json:"summary,omitempty"`
	SortOrder       int      `json:"sortOrder"`
	Status          string   `json:"status"`
	PreviewCourseID string   `json:"previewCourseId,omitempty"`
	Levels          []string `json:"levels,omitempty"`
}

type GradeSubjectCatalogUpdateRequest struct {
	Items []GradeSubjectMetadata `json:"items"`
}

// StudentSubjectCard 是学生可见的一门学科。accessState 只能由服务端根据当前
// 授权计算，客户端不得据此自行放行讲义或题目。
type StudentSubjectCard struct {
	GradeSubjectMetadata
	AccessState   string `json:"accessState"` // full | preview | partial | locked | pending
	AccessLabel   string `json:"accessLabel"`
	CanOpen       bool   `json:"canOpen"`
	EntryCourseID string `json:"entryCourseId,omitempty"`
	MaterialNum   int    `json:"materialNum"`
	HomeworkNum   int    `json:"homeworkNum"`
}

// StudentStudyBoard 是学习页的聚合数据：课程卡（带进度）+ 资料。
type StudentStudyBoard struct {
	Student        Student              `json:"student"`
	Courses        []StudentCourseCard  `json:"courses"`
	HistoryCourses []StudentCourseCard  `json:"historyCourses"`
	TrialCourses   []StudentCourseCard  `json:"trialCourses"`
	Materials      []Material           `json:"materials"`
	Trial          StudentTrial         `json:"trial"`
	Subjects       []StudentSubjectCard `json:"subjects"`
}

// StudentTask 是任务列表中的一项，studentStatus 由提交记录派生。
type StudentTask struct {
	Homework
	StudentStatus string `json:"studentStatus"` // 待完成 | 已完成
	Score         int    `json:"score,omitempty"`
	SubmissionID  string `json:"submissionId,omitempty"`
}

// StudentTodo 是学生首页的今日待办，聚合课程、练习、反馈和提醒授权。
type StudentTodo struct {
	ID         string `json:"id"`
	Type       string `json:"type"`
	Title      string `json:"title"`
	Summary    string `json:"summary"`
	ActionText string `json:"actionText"`
	Path       string `json:"path,omitempty"`
	Priority   int    `json:"priority"`
	Status     string `json:"status"`
}

// ClassroomFeedback 是家长可读的课后课堂反馈，由已批改练习沉淀。
type ClassroomFeedback struct {
	ID                  string `json:"id"`
	CourseName          string `json:"courseName"`
	LessonTitle         string `json:"lessonTitle"`
	TeacherName         string `json:"teacherName"`
	Performance         string `json:"performance"`
	Focus               string `json:"focus"`
	NextStep            string `json:"nextStep"`
	Score               int    `json:"score"`
	CreatedAt           string `json:"createdAt"`
	RelatedSubmissionID string `json:"relatedSubmissionId,omitempty"`
}

type SubscriptionReminder struct {
	Enabled            bool     `json:"enabled"`
	TemplateConfigured bool     `json:"templateConfigured"`
	TemplateIDs        []string `json:"templateIds,omitempty"`
	Title              string   `json:"title"`
	Summary            string   `json:"summary"`
	ActionText         string   `json:"actionText"`
}

type StudentSubscriptionRequest struct {
	TemplateIDs []string `json:"templateIds"`
}

type StudentSubscriptionPreference struct {
	StudentID   string   `json:"studentId"`
	Enabled     bool     `json:"enabled"`
	TemplateIDs []string `json:"templateIds"`
	UpdatedAt   string   `json:"updatedAt"`
}

// Badge 是成长徽章；Obtained 表示当前学生是否已获得。
type Badge struct {
	ID       string `json:"id"`
	Icon     string `json:"icon"`
	Name     string `json:"name"`
	Desc     string `json:"desc"`
	Obtained bool   `json:"obtained"`
}

// Favorite 是学生收藏的一条内容（学习资料或小挑战）。
type Favorite struct {
	ID         string `json:"id"`
	StudentID  string `json:"studentId"`
	TargetType string `json:"targetType"` // material | homework
	TargetID   string `json:"targetId"`
	Title      string `json:"title"`
	Course     string `json:"course"`
	CreatedAt  string `json:"createdAt"`
}

type FavoriteRequest struct {
	TargetType string `json:"targetType"`
	TargetID   string `json:"targetId"`
}

type StudentHome struct {
	Student              Student              `json:"student"`
	Guardian             Guardian             `json:"guardian"`
	Courses              []StudentCourseCard  `json:"courses"`
	ContinueCourse       Course               `json:"continueCourse"`
	ContinueProgress     int                  `json:"continueProgress"`
	PendingHomework      []Homework           `json:"pendingHomework"`
	Notices              []Notice             `json:"notices"`
	Materials            []Material           `json:"materials"`
	TodayTodos           []StudentTodo        `json:"todayTodos"`
	ClassroomFeedback    []ClassroomFeedback  `json:"classroomFeedback"`
	SubscriptionReminder SubscriptionReminder `json:"subscriptionReminder"`
	Trial                StudentTrial         `json:"trial"`
}

// LaunchCampaign is a generic launch-screen campaign. Template-specific fields
// are intentionally optional so the shell is not coupled to course inventory.
type LaunchCampaign struct {
	ID                string   `json:"id"`
	TemplateType      string   `json:"templateType"`
	Title             string   `json:"title"`
	Message           string   `json:"message"`
	SubMessage        string   `json:"subMessage,omitempty"`
	ImageURL          string   `json:"imageUrl,omitempty"`
	PrimaryActionText string   `json:"primaryActionText"`
	ActionType        string   `json:"actionType"`
	Frequency         string   `json:"frequency"`
	TimeOptions       []string `json:"timeOptions,omitempty"`
}

type LaunchCampaignConfig struct {
	Enabled           bool     `json:"enabled"`
	Title             string   `json:"title"`
	Message           string   `json:"message"`
	SubMessage        string   `json:"subMessage"`
	ImageURL          string   `json:"imageUrl"`
	TemplateType      string   `json:"templateType"`
	PrimaryActionText string   `json:"primaryActionText"`
	ActionType        string   `json:"actionType"`
	TimeOptions       []string `json:"timeOptions"`
	Frequency         string   `json:"frequency"`
	Priority          int      `json:"priority"`
	StartsAt          string   `json:"startsAt"`
	EndsAt            string   `json:"endsAt"`
}

type ClassReservationIntent struct {
	ID          string `json:"id"`
	StudentID   string `json:"studentId"`
	StudentName string `json:"studentName"`
	Grade       string `json:"grade"`
	CampaignID  string `json:"campaignId"`
	TimeOption  string `json:"timeOption"`
	Status      string `json:"status"`
	Remark      string `json:"remark"`
	CreatedAt   string `json:"createdAt"`
	UpdatedAt   string `json:"updatedAt"`
}

type ClassReservationRequest struct {
	CampaignID string `json:"campaignId"`
	TimeOption string `json:"timeOption"`
}
type ClassReservationUpdateRequest struct {
	Status string `json:"status"`
	Remark string `json:"remark"`
}
