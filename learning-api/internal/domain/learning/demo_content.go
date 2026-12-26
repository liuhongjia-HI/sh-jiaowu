package learning

type DemoScope struct {
	Grade    string `json:"grade" form:"grade" binding:"required"`
	Semester string `json:"semester" form:"semester" binding:"required"`
	Phase    string `json:"phase" form:"phase" binding:"required"`
	Level    string `json:"level" form:"level" binding:"required"`
}
type DemoOption struct {
	DemoScope
	HasContent bool `json:"hasContent"`
}
type DemoOptions struct {
	Options []DemoOption `json:"options"`
	Current *DemoScope   `json:"current"`
}
type DemoCourseCard struct {
	Course
	Level         string `json:"level"`
	DisplayName   string `json:"displayName"`
	EntryCourseID string `json:"entryCourseId"`
	CanOpen       bool   `json:"canOpen"`
	AccessState   string `json:"accessState"`
	AccessLabel   string `json:"accessLabel"`
}
type DemoStudy struct {
	Courses     []DemoCourseCard `json:"courses"`
	EmptyReason string           `json:"emptyReason,omitempty"`
}

// DemoResource is an internal result. Never serialize storage paths.
type DemoResource struct {
	Material *Material `json:"-"`
	Homework *Homework `json:"-"`
	Asset    FileAsset `json:"-"`
}
type DemoAnswerResult struct {
	QuestionID string `json:"questionId"`
	Objective  bool   `json:"objective"`
	Correct    *bool  `json:"correct,omitempty"`
}
type DemoCheckResult struct {
	ObjectiveCount  int                `json:"objectiveCount"`
	CorrectCount    int                `json:"correctCount"`
	SubjectiveCount int                `json:"subjectiveCount"`
	Results         []DemoAnswerResult `json:"results"`
}
