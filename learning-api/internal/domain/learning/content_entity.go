package learning

type CurriculumNodeType string

const (
	CurriculumUnit    CurriculumNodeType = "unit"
	CurriculumChapter CurriculumNodeType = "chapter"
	CurriculumLesson  CurriculumNodeType = "lesson"
)

// CurriculumNode 是课程目录的标准节点。内容绑定没有子节点的叶子节点，叶子类型可以是 Lesson 或较浅目录中的其他节点。
type CurriculumNode struct {
	ID        string             `json:"id"`
	ParentID  string             `json:"parentId,omitempty"`
	Type      CurriculumNodeType `json:"type"`
	Name      string             `json:"name"`
	SortOrder int                `json:"sortOrder"`
}

type CurriculumPath struct {
	Unit    string `json:"unit"`
	Chapter string `json:"chapter"`
	Lesson  string `json:"lesson"`
}

type Course struct {
	CustomMaterialOrderLessons []string `json:"-"`

	DirectorySyncMap map[string]string `json:"-"`
	ID               string            `json:"id"`
	FamilyID         string            `json:"familyId,omitempty"`
	Name             string            `json:"name"`
	Subject          string            `json:"subject"`
	Grade            string            `json:"grade"`
	LearningSpaceID  string            `json:"learningSpaceId,omitempty"`
	LessonCount      int               `json:"lessonCount"`
	Curriculum       []CurriculumNode  `json:"curriculum"`
	// 临时仅供同一版本内尚未迁移的内部派生逻辑使用，不对 API 暴露。
	ChapterCount int      `json:"-"`
	Chapters     []string `json:"-"`
	MaterialNum  int      `json:"materialNum"`
	HomeworkNum  int      `json:"homeworkNum"`
	Status       Status   `json:"status"`
}

// CourseFamily owns one curriculum shared by an arbitrary set of level courses.
// Course-specific materials, homework and access remain attached to Course.ID.
type CourseFamily struct {
	ID         string           `json:"id"`
	Name       string           `json:"name"`
	Grade      string           `json:"grade"`
	Subject    string           `json:"subject"`
	Semester   string           `json:"semester"`
	Phase      string           `json:"phase"`
	Curriculum []CurriculumNode `json:"curriculum"`
	Courses    []Course         `json:"courses"`
}

type CourseFamilyCreateRequest struct {
	Name             string           `json:"name"`
	LearningSpaceIDs []string         `json:"learningSpaceIds"`
	Curriculum       []CurriculumNode `json:"curriculum"`
}

type CourseFamilyUpdateRequest struct {
	ReferenceMoves []CurriculumReferenceMove `json:"referenceMoves,omitempty"`
	Name           string                    `json:"name"`
	Curriculum     []CurriculumNode          `json:"curriculum"`
}

type CourseFamilyAddCourseRequest struct {
	LearningSpaceID string `json:"learningSpaceId"`
}

type CourseFamilyImportRequest struct {
	Name      string   `json:"name"`
	CourseIDs []string `json:"courseIds"`
}

type CourseUpsertRequest struct {
	ReferenceMoves  []CurriculumReferenceMove `json:"referenceMoves,omitempty"`
	Name            string                    `json:"name"`
	LearningSpaceID string                    `json:"learningSpaceId"`
	Curriculum      []CurriculumNode          `json:"curriculum"`
	ChapterCount    int                       `json:"-"`
	Chapters        []string                  `json:"-"`
	Status          Status                    `json:"status"`
}

// CourseCopyRequest 复制课程。空的学习空间由服务端选下一个兄弟空间；
// 讲义和练习默认一起复制，截止时间和学生提交不会带走。
type CourseCopyRequest struct {
	Name            string `json:"name"`
	LearningSpaceID string `json:"learningSpaceId"`
	CopyMaterials   *bool  `json:"copyMaterials"`
	CopyHomework    *bool  `json:"copyHomework"`
	Status          Status `json:"status"`
}

type CourseCopyResult struct {
	Course
	SourceName     string `json:"sourceName"`
	MaterialCopied int    `json:"materialCopied"`
	HomeworkCopied int    `json:"homeworkCopied"`
}

type Material struct {
	ID               string         `json:"id"`
	Title            string         `json:"title"`
	CourseID         string         `json:"courseId,omitempty"`
	Course           string         `json:"course"`
	LearningSpaceID  string         `json:"learningSpaceId,omitempty"`
	Grade            string         `json:"grade,omitempty"`
	Semester         string         `json:"semester,omitempty"`
	Subject          string         `json:"subject,omitempty"`
	LessonID         string         `json:"lessonId"`
	Curriculum       CurriculumPath `json:"curriculum"`
	Chapter          string         `json:"-"`
	TagCode          string         `json:"tagCode,omitempty"`
	Type             string         `json:"type"`
	ViewCount        int            `json:"viewCount"`
	OwnerTeacherID   string         `json:"ownerTeacherId,omitempty"`
	OwnerTeacherName string         `json:"ownerTeacherName,omitempty"`
	PublishStatus    string         `json:"publishStatus,omitempty"`
	FileID           string         `json:"fileId,omitempty"`
	FileName         string         `json:"fileName,omitempty"`
	FileSize         int64          `json:"fileSize,omitempty"`
	FileType         string         `json:"fileType,omitempty"`
	PreviewStatus    string         `json:"previewStatus,omitempty"`
	PreviewError     string         `json:"previewError,omitempty"`
	PreviewURL       string         `json:"previewUrl,omitempty"`
	DownloadURL      string         `json:"downloadUrl,omitempty"`
	AllowDownload    bool           `json:"allowDownload"`
	WatermarkText    string         `json:"watermarkText,omitempty"`
	SecurityNotice   string         `json:"securityNotice,omitempty"`
	UpdatedAt        string         `json:"updatedAt,omitempty"`
	CreatedAt        string         `json:"createdAt,omitempty"`
	SortOrder        int            `json:"sortOrder"`
	CustomOrder      bool           `json:"customOrder,omitempty"`
	Status           Status         `json:"status"`
}

type MaterialQuery struct {
	Keyword      string `form:"keyword"`
	Subject      string `form:"subject"`
	UploaderID   string `form:"uploaderId"`
	UploadedFrom string `form:"uploadedFrom"`
	UploadedTo   string `form:"uploadedTo"`
	TagCode      string `form:"tagCode"`
}

type MaterialOverviewQuery struct {
	Semester string `form:"semester"`
	Phase    string `form:"phase"`
	Level    string `form:"level"`
	TagCode  string `form:"tagCode"`
}

type MaterialOverviewLevelCount struct {
	Level     string `json:"level"`
	FileCount int    `json:"fileCount"`
}

type MaterialOverviewCell struct {
	Grade              string                       `json:"grade"`
	Subject            string                       `json:"subject"`
	FileCount          int                          `json:"fileCount"`
	CoveredLessonCount int                          `json:"coveredLessonCount"`
	MissingLessonCount int                          `json:"missingLessonCount"`
	LevelCounts        []MaterialOverviewLevelCount `json:"levelCounts"`
}

type MaterialOverviewLesson struct {
	CourseID        string         `json:"courseId"`
	CourseName      string         `json:"courseName"`
	LearningSpaceID string         `json:"learningSpaceId"`
	Grade           string         `json:"grade"`
	Subject         string         `json:"subject"`
	Semester        string         `json:"semester"`
	Phase           string         `json:"phase"`
	Level           string         `json:"level"`
	LessonID        string         `json:"lessonId"`
	Curriculum      CurriculumPath `json:"curriculum"`
	Materials       []Material     `json:"materials"`
}

type MaterialOverviewSummary struct {
	FileCount          int `json:"fileCount"`
	CoveredLessonCount int `json:"coveredLessonCount"`
	MissingLessonCount int `json:"missingLessonCount"`
	UnclassifiedCount  int `json:"unclassifiedCount"`
}

type MaterialOverview struct {
	Summary   MaterialOverviewSummary  `json:"summary"`
	Grades    []string                 `json:"grades"`
	Subjects  []string                 `json:"subjects"`
	Semesters []string                 `json:"semesters"`
	Phases    []string                 `json:"phases"`
	Levels    []string                 `json:"levels"`
	Cells     []MaterialOverviewCell   `json:"cells"`
	Lessons   []MaterialOverviewLesson `json:"lessons"`
}

type MaterialUpdateRequest struct {
	File            FileAsset `json:"-"`
	Title           string    `json:"title"`
	CourseID        string    `json:"courseId"`
	LearningSpaceID string    `json:"learningSpaceId"`
	LessonID        string    `json:"lessonId"`
	Chapter         string    `json:"-"`
	TagCode         string    `json:"tagCode"`
	AllowDownload   bool      `json:"allowDownload"`
	Status          Status    `json:"status"`
}

type MaterialReorderRequest struct {
	CourseID    string   `json:"courseId"`
	LessonID    string   `json:"lessonId,omitempty"`
	MaterialIDs []string `json:"materialIds"`
}

type MaterialSyncTarget struct {
	CourseID string `json:"courseId"`
	LessonID string `json:"lessonId"`
}

type MaterialSyncRequest struct {
	SourceCourseID string               `json:"sourceCourseId"`
	SourceLessonID string               `json:"sourceLessonId"`
	MaterialIDs    []string             `json:"materialIds"`
	Targets        []MaterialSyncTarget `json:"targets"`
	Snapshot       string               `json:"snapshot,omitempty"`
}

type MaterialSyncItemPreview struct {
	SourceMaterialID string `json:"sourceMaterialId"`
	Title            string `json:"title"`
	TagCode          string `json:"tagCode"`
	Action           string `json:"action"`
	ExistingID       string `json:"existingId,omitempty"`
	ExistingTitle    string `json:"existingTitle,omitempty"`
	ExistingVersion  string `json:"-"`
}

type MaterialSyncTargetPreview struct {
	CourseID   string                    `json:"courseId"`
	CourseName string                    `json:"courseName"`
	LessonID   string                    `json:"lessonId"`
	Curriculum CurriculumPath            `json:"curriculum"`
	Items      []MaterialSyncItemPreview `json:"items"`
}

type MaterialSyncPreview struct {
	Snapshot string                      `json:"snapshot"`
	Targets  []MaterialSyncTargetPreview `json:"targets"`
}

type MaterialSyncTargetResult struct {
	CourseID    string   `json:"courseId"`
	CourseName  string   `json:"courseName"`
	Created     int      `json:"created"`
	Replaced    int      `json:"replaced"`
	MaterialIDs []string `json:"materialIds"`
}

type MaterialSyncResult struct {
	AlreadySynced bool                       `json:"alreadySynced"`
	Targets       []MaterialSyncTargetResult `json:"targets"`
}
type HomeworkReorderRequest struct {
	CourseID    string   `json:"courseId"`
	HomeworkIDs []string `json:"homeworkIds"`
}

type Homework struct {
	ID               string         `json:"id"`
	Title            string         `json:"title"`
	LessonID         string         `json:"lessonId"`
	Curriculum       CurriculumPath `json:"curriculum"`
	Chapter          string         `json:"-"`
	TagCode          string         `json:"tagCode,omitempty"`
	PackageName      string         `json:"packageName"`
	CourseID         string         `json:"courseId,omitempty"`
	Course           string         `json:"course"`
	LearningSpaceID  string         `json:"learningSpaceId,omitempty"`
	Grade            string         `json:"grade,omitempty"`
	Semester         string         `json:"semester,omitempty"`
	Subject          string         `json:"subject,omitempty"`
	QuestionNum      int            `json:"questionNum"`
	QuestionIDs      []string       `json:"questionIds,omitempty"`
	Questions        []Question     `json:"questions,omitempty"`
	Deadline         string         `json:"deadline"`
	DeadlineAt       string         `json:"deadlineAt,omitempty"`
	AssessmentType   string         `json:"assessmentType,omitempty"`
	IsOverdue        bool           `json:"isOverdue,omitempty"`
	SubmittedNum     int            `json:"submittedNum"`
	TotalNum         int            `json:"totalNum"`
	OwnerTeacherID   string         `json:"ownerTeacherId,omitempty"`
	OwnerTeacherName string         `json:"ownerTeacherName,omitempty"`
	PublishStatus    string         `json:"publishStatus,omitempty"`
	FileID           string         `json:"fileId,omitempty"`
	FileName         string         `json:"fileName,omitempty"`
	FileSize         int64          `json:"fileSize,omitempty"`
	FileType         string         `json:"fileType,omitempty"`
	PreviewStatus    string         `json:"previewStatus,omitempty"`
	PreviewError     string         `json:"previewError,omitempty"`
	PreviewURL       string         `json:"previewUrl,omitempty"`
	DownloadURL      string         `json:"downloadUrl,omitempty"`
	AllowDownload    bool           `json:"allowDownload"`
	WatermarkText    string         `json:"watermarkText,omitempty"`
	SecurityNotice   string         `json:"securityNotice,omitempty"`
	SortOrder        int            `json:"sortOrder"`
	Status           string         `json:"status"`
}

type HomeworkUpdateRequest struct {
	Title           string   `json:"title"`
	CourseID        string   `json:"courseId"`
	LearningSpaceID string   `json:"learningSpaceId"`
	LessonID        string   `json:"lessonId"`
	Chapter         string   `json:"-"`
	TagCode         string   `json:"tagCode"`
	Deadline        string   `json:"deadline"`
	DeadlineAt      string   `json:"deadlineAt"`
	AssessmentType  string   `json:"assessmentType"`
	Status          string   `json:"status"`
	QuestionIDs     []string `json:"questionIds"`
	AllowDownload   bool     `json:"allowDownload"`
}

type SecurityEventRequest struct {
	EventType  string `json:"eventType"`
	TargetType string `json:"targetType"`
	TargetID   string `json:"targetId"`
	PagePath   string `json:"pagePath"`
	Detail     string `json:"detail"`
}

// Question 是小挑战中的单道题目。Answer 仅用于服务端自动判分，不下发给学生端。
type Question struct {
	ID      string   `json:"id"`
	Title   string   `json:"title,omitempty"`
	Type    string   `json:"type"` // single | multiple | judge | fill | text
	Stem    string   `json:"stem"`
	Options []string `json:"options,omitempty"`
	Answer  string   `json:"-"`
	Answers []string `json:"-"`
	Score   int      `json:"score,omitempty"`
}

// QuestionBankItem 是可跨学年复用的题库题目，按年级、学期、学科归档。
type QuestionBankItem struct {
	ID               string   `json:"id"`
	Title            string   `json:"title"`
	Grade            string   `json:"grade"`
	Semester         string   `json:"semester"`
	Subject          string   `json:"subject"`
	Type             string   `json:"type"` // single | multiple | judge | fill | text
	Stem             string   `json:"stem"`
	Options          []string `json:"options,omitempty"`
	Answer           string   `json:"answer,omitempty"`
	Answers          []string `json:"answers,omitempty"`
	Score            int      `json:"score"`
	Status           string   `json:"status"`
	OwnerTeacherID   string   `json:"ownerTeacherId,omitempty"`
	OwnerTeacherName string   `json:"ownerTeacherName,omitempty"`
	CreatedAt        string   `json:"createdAt,omitempty"`
	UpdatedAt        string   `json:"updatedAt,omitempty"`
}

type QuestionBankQuery struct {
	Grade    string `form:"grade"`
	Semester string `form:"semester"`
	Subject  string `form:"subject"`
	Keyword  string `form:"keyword"`
}

type QuestionBankUpsertRequest struct {
	Title    string   `json:"title"`
	Grade    string   `json:"grade"`
	Semester string   `json:"semester"`
	Subject  string   `json:"subject"`
	Type     string   `json:"type"`
	Stem     string   `json:"stem"`
	Options  []string `json:"options"`
	Answer   string   `json:"answer"`
	Answers  []string `json:"answers"`
	Score    int      `json:"score"`
	Status   string   `json:"status"`
}

// Station 是学习详情页的「学习地图」站点。
type Station struct {
	Icon       string `json:"icon"`
	Title      string `json:"title"`
	Desc       string `json:"desc"`
	Status     string `json:"status"`
	LessonID   string `json:"lessonId,omitempty"`
	TagCode    string `json:"tagCode,omitempty"`
	MaterialID string `json:"materialId,omitempty"`
	HomeworkID string `json:"homeworkId,omitempty"`
}

// StudentCourseDetail 是学生端「学习详情页」所需的聚合数据。
type StudentCourseDetail struct {
	TrialLessonIDs []string   `json:"trialLessonIds,omitempty"`
	Course         Course     `json:"course"`
	Materials      []Material `json:"materials"`
	Homework       []Homework `json:"homework"`
	Stations       []Station  `json:"stations"`
	Progress       int        `json:"progress"`
}

// Submission 是学生提交的一次小挑战及其批改结果。
type Submission struct {
	RequestID      string             `json:"requestId,omitempty"`
	ID             string             `json:"id"`
	HomeworkID     string             `json:"homeworkId"`
	StudentID      string             `json:"studentId"`
	TaskTitle      string             `json:"taskTitle"`
	Score          int                `json:"score"`
	ObjectiveScore int                `json:"objectiveScore"`
	FinalScore     int                `json:"finalScore"`
	TeacherComment string             `json:"teacherComment"`
	Reward         string             `json:"reward"`
	Status         string             `json:"status"`
	CreatedAt      string             `json:"createdAt"`
	Answers        []SubmissionAnswer `json:"answers,omitempty"`
}

type HomeworkSubmissionStudent struct {
	StudentID    string `json:"studentId"`
	StudentName  string `json:"studentName"`
	Phone        string `json:"phone"`
	SubmittedAt  string `json:"submittedAt,omitempty"`
	ReviewStatus string `json:"reviewStatus"`
	SubmissionID string `json:"submissionId,omitempty"`
}

type HomeworkSubmissionSummary struct {
	HomeworkID    string                      `json:"homeworkId"`
	HomeworkTitle string                      `json:"homeworkTitle"`
	TotalNum      int                         `json:"totalNum"`
	SubmittedNum  int                         `json:"submittedNum"`
	Students      []HomeworkSubmissionStudent `json:"students"`
}

type SubmissionAnswer struct {
	QuestionID string   `json:"questionId"`
	Choice     string   `json:"choice"`
	Choices    []string `json:"choices"`
	Text       string   `json:"text"`
}

type SubmissionRequest struct {
	RequestID  string             `json:"requestId,omitempty"`
	HomeworkID string             `json:"homeworkId"`
	Answers    []SubmissionAnswer `json:"answers"`
}

type FileAsset struct {
	ID               string
	FileName         string
	FileSize         int64
	FileType         string
	ContentType      string
	OriginalPath     string
	PreviewPath      string
	PreviewPageDir   string
	PreviewPageCount int
	PreviewStatus    string
	PreviewError     string
	// WatermarkText 仅在学生端返回，用于小程序展示专属水印提示。
	WatermarkText string
	// WatermarkStampText 是可被服务端稳定渲染的姓名与 ASCII 追溯文本，绝不包含完整手机号或学生 ID。
	WatermarkStampText string
}

type PreviewJob struct {
	ID           string
	FileID       string
	Status       string
	AttemptCount int
	ErrorMessage string
	CreatedAt    string
	StartedAt    string
	FinishedAt   string
}

type PreviewResult struct {
	PreviewPath      string
	PreviewPageDir   string
	PreviewPageCount int
	PreviewWarning   string
}

type MaterialUploadRequest struct {
	BatchID         string
	Title           string
	LearningSpaceID string
	CourseID        string
	LessonID        string
	Chapter         string
	TagCode         string
	AllowDownload   bool
	File            FileAsset
}

type HomeworkUploadRequest struct {
	Title           string    `json:"title"`
	LearningSpaceID string    `json:"learningSpaceId"`
	CourseID        string    `json:"courseId"`
	LessonID        string    `json:"lessonId"`
	Chapter         string    `json:"-"`
	TagCode         string    `json:"tagCode"`
	Deadline        string    `json:"deadline"`
	DeadlineAt      string    `json:"deadlineAt"`
	AssessmentType  string    `json:"assessmentType"`
	Status          string    `json:"status"`
	QuestionIDs     []string  `json:"questionIds"`
	AllowDownload   bool      `json:"allowDownload"`
	File            FileAsset `json:"-"`
}

type Review struct {
	ExceptionReason  string `json:"exceptionReason,omitempty"`
	ExceptionClass   string `json:"exceptionClass,omitempty"`
	ExceptionEventID string `json:"exceptionEventId,omitempty"`
	ID               string `json:"id"`
	StudentID        string `json:"studentId,omitempty"`
	HomeworkID       string `json:"homeworkId,omitempty"`
	SubmissionID     string `json:"submissionId,omitempty"`
	StudentName      string `json:"studentName"`
	PackageName      string `json:"packageName"`
	Homework         string `json:"homework"`
	SystemScore      int    `json:"systemScore"`
	TeacherComment   string `json:"teacherComment,omitempty"`
	Reward           string `json:"reward,omitempty"`
	Status           string `json:"status"`
	// 分派信息是任务创建时的责任快照；后续换老师不会改变已进入队列的责任人。
	ReviewerTeacherID    string `json:"reviewerTeacherId,omitempty"`
	ReviewerTeacherName  string `json:"reviewerTeacherName,omitempty"`
	TutoringAssignmentID string `json:"tutoringAssignmentId,omitempty"`
	AssignedAt           string `json:"assignedAt,omitempty"`
}

type ReviewCompleteRequest struct {
	Score          int    `json:"score"`
	TeacherComment string `json:"teacherComment"`
	Reward         string `json:"reward"`
	FinalStatus    string `json:"finalStatus"`
}

type ReviewAssignRequest struct {
	TeacherID string `json:"teacherId"`
	Reason    string `json:"reason"`
}

// ReviewExceptionRequest is an explicit teacher action, separate from recheck.
type ReviewExceptionRequest struct {
	RequestID string `json:"requestId"`
	Reason    string `json:"reason"`
	ClassName string `json:"className"`
}
