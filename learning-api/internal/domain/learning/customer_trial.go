package learning

import "errors"

var ErrTrialConflict = errors.New("关联学生、课程目录或授权已变化，请刷新后核对")

type TrialLesson struct {
	CustomerID, GuardianID, StudentID, CourseID, LessonID, GrantID string
}
type TrialStudent struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Grade string `json:"grade"`
}
type TrialCustomer struct {
	CustomerID  string         `json:"customerId"`
	Nickname    string         `json:"nickname"`
	MaskedPhone string         `json:"maskedPhone"`
	Students    []TrialStudent `json:"students"`
	CourseCount int            `json:"courseCount"`
	LessonCount int            `json:"lessonCount"`
}
type TrialPage struct {
	Items []TrialCustomer `json:"items"`
	Total int             `json:"total"`
}
type TrialCourse struct {
	Course
	Semester string `json:"semester"`
	Phase    string `json:"phase"`
	Level    string `json:"level"`
}
type TrialSelection struct {
	CourseID    string `json:"courseId"`
	LessonID    string `json:"lessonId"`
	StudentID   string `json:"studentId"`
	StudentName string `json:"studentName"`
	CourseName  string `json:"courseName"`
	LessonName  string `json:"lessonName"`
}
type TrialLog struct {
	OperatorName string `json:"operatorName"`
	CreatedAt    string `json:"createdAt"`
	Detail       string `json:"detail"`
}
type CustomerTrial struct {
	Customer TrialCustomer    `json:"customer"`
	Version  string           `json:"version"`
	Courses  []TrialCourse    `json:"courses"`
	Selected []TrialSelection `json:"selected"`
	Logs     []TrialLog       `json:"logs"`
	Semester string           `json:"semester"`
	Phase    string           `json:"phase"`
}
type TrialChange struct {
	Version   string           `json:"version"`
	StudentID string           `json:"studentId"`
	Lessons   []TrialSelection `json:"lessons"`
	ClearAll  bool             `json:"clearAll"`
}
