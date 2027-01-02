package store

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"starline/learning-api/internal/domain/learning"

	_ "github.com/go-sql-driver/mysql"
)

func (s *MemoryStore) findStudent(id string) (learning.Student, bool) {
	for _, student := range s.students {
		if student.ID == id {
			return s.decorateStudent(student), true
		}
	}
	return learning.Student{}, false
}

func (s *MemoryStore) visibleStudent(principal learning.Principal, id string) (learning.Student, error) {
	student, ok := s.findStudent(id)
	if !ok {
		return learning.Student{}, errors.New("student not found")
	}
	if !s.canSeeStudent(principal, student, s.coursesForStudent(student.ID)) {
		return learning.Student{}, errors.New("没有权限访问该学生")
	}
	return student, nil
}

func (s *MemoryStore) decorateStudent(student learning.Student) learning.Student {
	applyDerivedGrade(&student, s.configuredAcademicYear())
	student.ActiveOpenings = s.studentActiveOpenings(student.ID)
	student.ActiveTutoringAssignments = s.activeTutoringAssignmentsForStudent(student.ID)
	student.AverageScore = s.studentAverageScore(student.ID)
	if user, ok := s.findUserByStudentID(student.ID); ok && strings.TrimSpace(user.OpenID) != "" {
		student.BindStatus = "已绑定"
	} else if student.BindStatus == "" {
		student.BindStatus = "待绑定"
	}
	effectiveUntil := ""
	packages := make([]string, 0)
	packageRefs := make([]learning.StudentPackageRef, 0)
	subjects := make([]string, 0)
	hasActiveGrant := false
	for _, grant := range s.grants {
		if grant.StudentID != student.ID || grant.Status == "revoked" {
			continue
		}
		if grantActive(grant) {
			hasActiveGrant = true
		}
		if grantEndsAt(grant) > effectiveUntil {
			effectiveUntil = grantEndsAt(grant)
		}
		if pkg, ok := s.findPackage(grant.PackageID); ok {
			packages = appendUnique(packages, pkg.Name)
			packageRefs = append(packageRefs, learning.StudentPackageRef{PackageID: pkg.ID, PackageName: pkg.Name})
			subjects = appendUniqueSubject(subjects, pkg.Subject)
		}
	}
	if effectiveUntil != "" {
		student.EffectiveUntil = effectiveUntil
	}
	student.OpenedPackages = packages
	student.OpenedPackageRefs = packageRefs
	student.OpenedSubjects = subjects
	student.FollowUpStatus = ""
	if len(student.OpenedPackages) == 0 {
		student.FollowUpStatus = "待跟进"
	}
	if hasActiveGrant && student.LearningStatus == "待开通" {
		student.LearningStatus = "已开通"
	}
	if submission, ok := s.latestStudentSubmission(student.ID); ok {
		student.LastSubmittedAt = submission.CreatedAt
		student.LastSubmissionStatus = submission.Status
	}
	return student
}

func (s *MemoryStore) activeTutoringAssignmentsForStudent(studentID string) []learning.TutoringAssignmentSummary {
	assignments := make([]learning.TutoringAssignmentSummary, 0)
	for _, assignment := range s.tutoringAssignments {
		if assignment.StudentID != studentID || assignment.Status != learning.TutoringAssignmentActive {
			continue
		}
		teacherName := assignment.TeacherName
		if teacher, ok := s.findUser(assignment.TeacherID); ok && strings.TrimSpace(teacher.Name) != "" {
			teacherName = teacher.Name
		}
		assignments = append(assignments, learning.TutoringAssignmentSummary{
			TeacherID: assignment.TeacherID, TeacherName: teacherName, SubjectName: assignment.SubjectName,
			LevelCode: assignment.LevelCode, Role: assignment.Role, StartsAt: assignment.StartsAt,
		})
	}
	sort.SliceStable(assignments, func(i, j int) bool {
		if assignments[i].Role != assignments[j].Role {
			return assignments[i].Role == learning.TutoringAssignmentPrimary
		}
		if assignments[i].TeacherName != assignments[j].TeacherName {
			return assignments[i].TeacherName < assignments[j].TeacherName
		}
		return assignments[i].SubjectName < assignments[j].SubjectName
	})
	return assignments
}

// studentAverageScore 用学生已批改小挑战的真实得分算平均分，不是一个可以手工填写、
// 永远不更新的静态字段。没有任何已批改记录时返回 0，前端据此显示“完成后生成”，
// 这是诚实的“还没有数据”，不是坏掉的字段。
func (s *MemoryStore) studentAverageScore(studentID string) int {
	total := 0
	count := 0
	for _, submission := range s.submissions {
		if submission.StudentID != studentID || submission.Status != "已批改" {
			continue
		}
		total += submission.FinalScore
		count++
	}
	if count == 0 {
		return 0
	}
	return int(math.Round(float64(total) / float64(count)))
}

func (s *MemoryStore) latestStudentSubmission(studentID string) (learning.Submission, bool) {
	var latest learning.Submission
	found := false
	for _, submission := range s.submissions {
		if submission.StudentID != studentID {
			continue
		}
		if !found || submission.CreatedAt > latest.CreatedAt {
			latest = submission
			found = true
		}
	}
	return latest, found
}

func (s *MemoryStore) normalizeScoreRequest(principal learning.Principal, student learning.Student, req learning.StudentScoreUpsertRequest) (learning.StudentScoreUpsertRequest, error) {
	req.Subject = strings.TrimSpace(req.Subject)
	req.ExamType = strings.TrimSpace(req.ExamType)
	req.ExamName = strings.TrimSpace(req.ExamName)
	req.ExamDate = strings.TrimSpace(req.ExamDate)
	req.TeacherComment = sanitizeRichText(req.TeacherComment)
	if req.Subject == "" {
		return req, errors.New("请选择学科")
	}
	if req.ExamType == "" {
		req.ExamType = "阶段测评"
	}
	if !validExamType(req.ExamType) {
		return req, errors.New("考试类型只能为期中、期末、单元测、模拟考或阶段测评")
	}
	if req.ExamName == "" {
		return req, errors.New("请输入考试或测评名称")
	}
	if req.ExamDate == "" {
		return req, errors.New("请选择考试日期")
	}
	if _, err := time.Parse("2006-01-02", req.ExamDate); err != nil {
		return req, errors.New("考试日期格式应为 YYYY-MM-DD")
	}
	if req.FullScore <= 0 {
		return req, errors.New("满分必须大于 0")
	}
	if req.Score < 0 {
		return req, errors.New("分数不能小于 0")
	}
	if req.Score > req.FullScore {
		return req, errors.New("分数不能大于满分")
	}
	if req.AverageScore < 0 {
		return req, errors.New("平均分不能小于 0")
	}
	if req.AverageScore > req.FullScore {
		return req, errors.New("平均分不能大于满分")
	}
	if len([]rune(req.ExamName)) > 64 {
		return req, errors.New("考试或测评名称最多 64 个字")
	}
	if len([]rune(req.TeacherComment)) > 1000 {
		return req, errors.New("老师建议最多 1000 个字")
	}
	if !s.canWriteScoreSubject(principal, student, req.Subject) {
		return req, errors.New("没有权限录入该学生这个学科的成绩")
	}
	return req, nil
}

func (s *MemoryStore) canWriteScoreSubject(principal learning.Principal, student learning.Student, subject string) bool {
	if hasRole(principal.Roles, learning.RoleSuperAdmin) || hasRole(principal.Roles, learning.RoleCampusAdmin) || hasRole(principal.Roles, learning.RoleOpsStaff) {
		return true
	}
	if !hasRole(principal.Roles, learning.RoleTeacher) {
		return false
	}
	for _, space := range s.learningSpaces {
		if containsString(principal.LearningSpaceIDs, space.ID) && space.Grade == student.Grade && subjectsMatch(space.Subject, subject) && space.Status == learning.StatusEnabled {
			return true
		}
	}
	return false
}

func validExamType(value string) bool {
	switch value {
	case "期中", "期末", "单元测", "模拟考", "阶段测评":
		return true
	default:
		return false
	}
}

func (s *MemoryStore) scoreSummariesForStudent(studentID string) []learning.StudentScoreSummary {
	bySubject := map[string][]learning.StudentScoreRecord{}
	for _, item := range s.scoreRecords {
		if item.StudentID != studentID {
			continue
		}
		bySubject[item.Subject] = append(bySubject[item.Subject], item)
	}
	subjects := make([]string, 0, len(bySubject))
	for subject := range bySubject {
		subjects = append(subjects, subject)
	}
	sort.Strings(subjects)
	out := make([]learning.StudentScoreSummary, 0, len(subjects))
	for _, subject := range subjects {
		records := append([]learning.StudentScoreRecord(nil), bySubject[subject]...)
		sort.Slice(records, func(i, j int) bool {
			if records[i].ExamDate == records[j].ExamDate {
				return records[i].CreatedAt < records[j].CreatedAt
			}
			return records[i].ExamDate < records[j].ExamDate
		})
		summary := learning.StudentScoreSummary{Subject: subject, Records: records}
		if len(records) > 0 {
			first := records[0]
			latest := records[len(records)-1]
			summary.FirstRecord = &first
			summary.LatestRecord = &latest
			summary.Improvement = latest.Score - first.Score
			if first.FullScore > 0 && latest.FullScore > 0 {
				firstPct := first.Score * 100 / first.FullScore
				latestPct := latest.Score * 100 / latest.FullScore
				summary.ImprovementPct = latestPct - firstPct
			}
			summary.Description = scoreSummaryDescription(summary)
			summary.ProblemPoint = scoreProblemPoint(summary)
			summary.NextStep = scoreNextStep(summary)
		}
		sort.Slice(summary.Records, func(i, j int) bool {
			if summary.Records[i].ExamDate == summary.Records[j].ExamDate {
				return summary.Records[i].CreatedAt > summary.Records[j].CreatedAt
			}
			return summary.Records[i].ExamDate > summary.Records[j].ExamDate
		})
		out = append(out, summary)
	}
	sort.Slice(out, func(i, j int) bool {
		left, right := out[i].LatestRecord, out[j].LatestRecord
		if left == nil || right == nil {
			return left != nil
		}
		if left.ExamDate == right.ExamDate {
			return left.CreatedAt > right.CreatedAt
		}
		return left.ExamDate > right.ExamDate
	})
	return out
}

func scoreSummaryDescription(summary learning.StudentScoreSummary) string {
	if summary.LatestRecord == nil {
		return ""
	}
	latest := *summary.LatestRecord
	if summary.FirstRecord == nil || summary.FirstRecord.ID == latest.ID {
		if latest.TeacherComment != "" {
			return latest.Subject + "最近 " + itoa(latest.Score) + " 分。" + richTextPlainText(latest.TeacherComment)
		}
		return latest.Subject + "最近 " + itoa(latest.Score) + " 分。"
	}
	first := *summary.FirstRecord
	change := summary.Improvement
	changeText := "提升 " + itoa(change) + " 分"
	if change < 0 {
		changeText = "下降 " + itoa(0-change) + " 分"
	} else if change == 0 {
		changeText = "保持稳定"
	}
	text := latest.Subject + "最近 " + itoa(latest.Score) + " 分，比" + first.ExamName + changeText + "。"
	if latest.TeacherComment != "" {
		text += richTextPlainText(latest.TeacherComment)
	}
	return text
}

func scoreProblemPoint(summary learning.StudentScoreSummary) string {
	if summary.LatestRecord == nil || summary.LatestRecord.FullScore <= 0 {
		return ""
	}
	latest := *summary.LatestRecord
	latestPct := latest.Score * 100 / latest.FullScore
	if latest.AverageScore > 0 && latest.Score < latest.AverageScore {
		return latest.Subject + "最近低于班级平均分，优先复盘失分集中的题型。"
	}
	if summary.FirstRecord != nil && summary.FirstRecord.ID != latest.ID && summary.Improvement < 0 {
		return latest.Subject + "最近成绩有回落，需要检查基础题稳定性和考试节奏。"
	}
	if latestPct < 80 {
		return latest.Subject + "基础掌握还不够稳，需要先补核心概念和常见题型。"
	}
	if latestPct < 90 {
		return latest.Subject + "整体已达标，主要问题在准确率和细节失分。"
	}
	return latest.Subject + "表现稳定，下一步重点放在难题突破和表达完整度。"
}

func scoreNextStep(summary learning.StudentScoreSummary) string {
	if summary.LatestRecord == nil {
		return ""
	}
	latest := *summary.LatestRecord
	if latest.TeacherComment != "" {
		return latest.TeacherComment
	}
	if latest.FullScore > 0 {
		latestPct := latest.Score * 100 / latest.FullScore
		if latestPct < 80 {
			return "先完成错题订正，再做同类基础题巩固。"
		}
		if latestPct < 90 {
			return "保持当前节奏，每周集中处理易错题和审题问题。"
		}
	}
	return "继续保持练习频率，增加综合题和限时训练。"
}

func (s *MemoryStore) findUserByStudentID(studentID string) (learning.User, bool) {
	for _, user := range s.users {
		if user.StudentID == studentID {
			return user, true
		}
	}
	return learning.User{}, false
}

func (s *MemoryStore) findUserIndexByStudentID(studentID string) int {
	for i, user := range s.users {
		if user.StudentID == studentID {
			return i
		}
	}
	return -1
}

func (s *MemoryStore) phoneExists(currentStudentID, phone string) bool {
	for _, student := range s.students {
		if student.ID != currentStudentID && phoneSame(student.Phone, phone) {
			return true
		}
	}
	for _, user := range s.users {
		if user.StudentID != currentStudentID && phoneSame(user.Phone, phone) {
			return true
		}
	}
	return false
}

func (s *MemoryStore) studentAdminPhoneConflicts(phone string) bool {
	for _, user := range s.users {
		if user.StudentID == "" && phoneSame(user.Phone, phone) {
			return true
		}
	}
	return false
}

func phoneSame(left, right string) bool {
	left = strings.TrimSpace(left)
	right = strings.TrimSpace(right)
	if left == "" || right == "" {
		return false
	}
	return left == right || left == maskPhone(right) || maskPhone(left) == right
}

func maskPhone(phone string) string {
	phone = strings.TrimSpace(phone)
	if len([]rune(phone)) != 11 || strings.Contains(phone, "*") {
		return phone
	}
	return phone[:3] + "****" + phone[7:]
}

func appendUniqueRoles(values []learning.Role, additions ...learning.Role) []learning.Role {
	seen := make(map[learning.Role]bool, len(values)+len(additions))
	for _, value := range values {
		seen[value] = true
	}
	for _, value := range additions {
		if value == "" || seen[value] {
			continue
		}
		values = append(values, value)
		seen[value] = true
	}
	return values
}

func (s *MemoryStore) syncStudentUser(student learning.Student) {
	for i := range s.users {
		if s.users[i].StudentID != student.ID {
			continue
		}
		s.users[i].Name = student.Name
		if !strings.Contains(student.Phone, "*") {
			s.users[i].Phone = student.Phone
		}
		s.users[i].AccountStatus = student.AccountStatus
		return
	}
	s.users = append(s.users, learning.User{
		ID:            "user-" + student.ID,
		Name:          student.Name,
		Phone:         student.Phone,
		AccountStatus: student.AccountStatus,
		Roles:         []learning.Role{learning.RoleStudent},
		StudentID:     student.ID,
	})
}

func (s *MemoryStore) permissionForStudent(student learning.Student) learning.StudentPermissionSummary {
	packages := make([]string, 0)
	courses := make([]string, 0)
	materials := make([]string, 0)
	homework := make([]string, 0)
	learningSpaces := make([]string, 0)
	contentTypes := make([]string, 0)
	effectiveUntil := ""
	hasActive := false
	hasUpcoming := false
	for _, grant := range s.grants {
		if grant.StudentID != student.ID || grant.Status == "revoked" || grantPeriodExpired(grantEndsAt(grant)) {
			continue
		}
		pkg, ok := s.findPackage(grant.PackageID)
		if !ok {
			continue
		}
		packages = appendUnique(packages, pkg.Name)
		contentTypes = appendUnique(contentTypes, s.contentTypeLabelsForPackage(pkg.ID)...)
		if grantActive(grant) {
			hasActive = true
			learningSpaces = appendUnique(learningSpaces, s.learningSpaceNamesForGrant(grant.ID)...)
			pkgCourses, pkgMaterials, pkgHomework := s.openContentForStudentGrant(grant)
			courses = appendUnique(courses, pkgCourses...)
			materials = appendUnique(materials, pkgMaterials...)
			homework = appendUnique(homework, pkgHomework...)
		} else if grantPermissionState(grant) == "未开始" {
			hasUpcoming = true
			learningSpaces = appendUnique(learningSpaces, s.learningSpaceNamesForPackage(pkg.ID)...)
		}
		if grantEndsAt(grant) > effectiveUntil {
			effectiveUntil = grantEndsAt(grant)
		}
	}
	state := "未开通"
	if hasActive {
		state = "生效中"
	} else if hasUpcoming {
		state = "未开始"
	}
	return learning.StudentPermissionSummary{
		StudentID: student.ID, StudentName: student.Name, Grade: student.Grade, AccountStatus: student.AccountStatus,
		OpenedPackages: packages, LearningSpaces: learningSpaces, ContentTypes: contentTypes,
		OpenCourses: courses, OpenMaterials: materials, OpenHomework: homework,
		EffectiveUntil: effectiveUntil, PermissionState: state,
	}
}

func (s *MemoryStore) noticesForStudent(student learning.Student) []learning.Notice {
	out := make([]learning.Notice, 0)
	courses := s.coursesForStudent(student.ID)
	subjects := subjectsForCourses(courses)
	for _, notice := range s.notices {
		if studentNoticeVisible(notice) && noticeMatchesStudent(notice, student, subjects) {
			out = append(out, notice)
		}
	}
	return out
}

func studentNoticeVisible(notice learning.Notice) bool {
	if notice.Channel == "公众号模板消息" {
		return false
	}
	status := strings.TrimSpace(notice.Status)
	if status != "已发送" && status != "自动发送" {
		return false
	}
	return (notice.RelatedType == "business" && notice.RecipientStudentID != "" && notice.RelatedID != "") || studentCourseContentNotice(notice)
}

func studentCourseContentNotice(notice learning.Notice) bool {
	return strings.EqualFold(strings.TrimSpace(notice.RelatedType), "course") &&
		strings.TrimSpace(notice.RelatedID) != "" &&
		strings.TrimSpace(notice.RecipientStudentID) != ""
}

func noticeMatchesStudent(notice learning.Notice, student learning.Student, subjects []string) bool {
	if recipientID := strings.TrimSpace(notice.RecipientStudentID); recipientID != "" {
		return recipientID == student.ID
	}
	// 只要通知带有明确的学生关联，就以关联关系为准，不能再回退到
	// 姓名/年级/课程文本匹配，避免多孩子家庭或同名学生串收通知。
	if strings.EqualFold(strings.TrimSpace(notice.RelatedType), "student") && strings.TrimSpace(notice.RelatedID) != "" {
		return strings.TrimSpace(notice.RelatedID) == student.ID
	}
	target := notice.Target + " " + notice.Title + " " + notice.Summary
	if strings.Contains(notice.Target, "全部") || strings.Contains(target, student.Name) || strings.Contains(target, student.Grade) {
		return true
	}
	if student.Phone != "" && strings.Contains(target, student.Phone) {
		return true
	}
	for _, pkg := range student.OpenedPackages {
		if pkg != "" && strings.Contains(target, pkg) {
			return true
		}
	}
	for _, subject := range subjects {
		if subject != "" && subjectTextContains(target, subject) {
			return true
		}
	}
	return false
}

func (s *MemoryStore) logsForStudent(student learning.Student) []learning.OperationLog {
	out := make([]learning.OperationLog, 0)
	for _, log := range s.logs {
		if strings.Contains(log.Target, student.Name) {
			out = append(out, log)
		}
	}
	return out
}

func (s *MemoryStore) findPackage(id string) (learning.Package, bool) {
	for _, pkg := range s.packages {
		if pkg.ID == id {
			return s.decoratePackage(pkg), true
		}
	}
	return learning.Package{}, false
}

func (s *MemoryStore) findHomework(id string) (learning.Homework, bool) {
	for _, item := range s.homework {
		if item.ID == id {
			return cloneHomework(item), true
		}
	}
	return learning.Homework{}, false
}

func (s *MemoryStore) questionsForHomework(course learning.Course, ids []string) ([]learning.Question, error) {
	if len(ids) == 0 {
		return []learning.Question{}, nil
	}
	space, ok := s.findLearningSpace(course.LearningSpaceID)
	if !ok {
		return nil, errors.New("请选择正确的课程范围")
	}
	out := make([]learning.Question, 0, len(ids))
	for _, id := range ids {
		item, ok := s.findQuestionBankItem(id)
		if !ok {
			return nil, errors.New("题库题目不存在")
		}
		if item.Status != string(learning.StatusEnabled) {
			return nil, errors.New("只能选择启用的题库题目")
		}
		if item.Grade != space.Grade || item.Semester != space.Semester || !subjectsMatch(item.Subject, space.Subject) {
			return nil, errors.New("题目范围必须和发布课程范围一致")
		}
		out = append(out, bankItemQuestion(item))
	}
	return out, nil
}

func (s *MemoryStore) findQuestionBankItem(id string) (learning.QuestionBankItem, bool) {
	for _, item := range s.questionBank {
		if item.ID == id {
			return cloneQuestionBankItem(item), true
		}
	}
	return learning.QuestionBankItem{}, false
}

func (s *MemoryStore) semesterForSpace(id string) string {
	if space, ok := s.findLearningSpace(id); ok {
		return space.Semester
	}
	return ""
}

func (s *MemoryStore) refreshHomeworkQuestionSnapshots(questionID string) {
	for index := range s.homework {
		if !containsString(s.homework[index].QuestionIDs, questionID) {
			continue
		}
		questions := make([]learning.Question, 0, len(s.homework[index].QuestionIDs))
		for _, id := range s.homework[index].QuestionIDs {
			if item, ok := s.findQuestionBankItem(id); ok {
				questions = append(questions, bankItemQuestion(item))
			}
		}
		s.homework[index].Questions = questions
		s.homework[index].QuestionNum = len(questions)
	}
}

func (s *MemoryStore) packageFromRequest(id string, req learning.PackageUpsertRequest) (learning.Package, error) {
	req.Name = strings.TrimSpace(req.Name)
	req.AcademicYear = strings.TrimSpace(req.AcademicYear)
	req.Grade = strings.TrimSpace(req.Grade)
	req.Semester = strings.TrimSpace(req.Semester)
	req.Subject = strings.TrimSpace(req.Subject)
	req.Level = strings.TrimSpace(req.Level)
	req.PhaseScope = strings.TrimSpace(req.PhaseScope)
	req.PackageType = strings.TrimSpace(req.PackageType)
	req.Summary = strings.TrimSpace(req.Summary)
	if req.Name == "" {
		return learning.Package{}, errors.New("请输入学习套餐名称")
	}
	if req.AcademicYear == "" {
		// 跟随系统设置里的当前学年。学习空间不再参与学年匹配（见
		// learningSpaceMatches），所以套餐可以自由归属任意学年，不会因为
		// 学年跨年而绑不上学习空间。
		req.AcademicYear = s.configuredAcademicYear()
	}
	if req.Grade == "" || req.Subject == "" || req.Semester == "" {
		return learning.Package{}, errors.New("请选择年级、学科和学期")
	}
	if req.PhaseScope == "" {
		req.PhaseScope = "全学期"
	}
	if req.PackageType == "" {
		req.PackageType = packageTypeLabel(req.ContentTypeCodes)
	}
	if req.Status == "" {
		req.Status = learning.StatusEnabled
	}
	if req.Status != learning.StatusEnabled && req.Status != learning.StatusDraft && req.Status != learning.StatusDisabled {
		return learning.Package{}, errors.New("套餐状态不正确")
	}
	if len(req.LearningSpaceIDs) == 0 {
		return learning.Package{}, errors.New("请选择套餐开放的学习空间")
	}
	oldPackage, existing := s.findPackage(id)
	oldSpaces := s.learningSpaceIDsForPackage(id)
	oldTypes := expandedDirectContentTypes(s.contentTypesForPackage(id))
	expandsAccess := !existing || oldPackage.Grade != req.Grade || !subjectsMatch(oldPackage.Subject, req.Subject) || oldPackage.Semester != req.Semester
	for _, code := range expandedDirectContentTypes(req.ContentTypeCodes) {
		if !containsString(oldTypes, code) {
			expandsAccess = true
		}
	}
	selectedLevel := ""
	for _, spaceID := range req.LearningSpaceIDs {
		space, exists := s.findLearningSpace(spaceID)
		if !exists {
			return learning.Package{}, errors.New("学习空间不存在：" + spaceID)
		}
		if !s.learningSpaceMatches(spaceID, req.Grade, req.Subject, req.Semester) {
			return learning.Package{}, errors.New("学习空间需与套餐年级、学科和学期一致")
		}
		if (!existing || !containsString(oldSpaces, spaceID)) && !s.learningSpaceSelectable(space) {
			return learning.Package{}, errors.New("该班型已取消开设，不能用于新增课程方案")
		}
		if expandsAccess || !containsString(oldSpaces, spaceID) {
			if _, reason := s.openingSubject(spaceID, req.Grade); reason != "" {
				return learning.Package{}, errors.New(reason)
			}
		}
		spaceLevel := strings.TrimSpace(space.Level)
		if spaceLevel == "" {
			spaceLevel = "S"
		}
		if selectedLevel == "" {
			selectedLevel = spaceLevel
		}
		if selectedLevel != spaceLevel {
			return learning.Package{}, errors.New("同一套餐不能混合不同等级的学习空间")
		}
	}
	if req.Level == "" {
		req.Level = selectedLevel
	}
	if !validLearningLevel(req.Level) {
		return learning.Package{}, errors.New("请选择正确的课程等级")
	}
	if req.Level != selectedLevel {
		return learning.Package{}, errors.New("套餐等级需与学习空间等级一致")
	}
	if len(req.ContentTypeCodes) == 0 {
		return learning.Package{}, errors.New("请选择套餐开放的内容类型")
	}
	for _, code := range req.ContentTypeCodes {
		if !validContentType(code) {
			return learning.Package{}, errors.New("内容类型不正确：" + code)
		}
	}
	return learning.Package{
		ID:           id,
		Name:         req.Name,
		AcademicYear: req.AcademicYear,
		Grade:        req.Grade,
		Semester:     req.Semester,
		Subject:      req.Subject,
		Level:        req.Level,
		PhaseScope:   req.PhaseScope,
		PackageType:  req.PackageType,
		Summary:      req.Summary,
		TrialEnabled: req.TrialEnabled,
		Status:       req.Status,
	}, nil
}

func validLearningLevel(level string) bool {
	switch level {
	case "S", "S+", "H", "H+":
		return true
	default:
		return false
	}
}

func (s *MemoryStore) packageNameExists(currentID, name string) bool {
	for _, pkg := range s.packages {
		if pkg.ID != currentID && pkg.Name == name {
			return true
		}
	}
	return false
}

func (s *MemoryStore) copiedPackageAcademicYear(sourceYear, requestedYear string) string {
	requestedYear = strings.TrimSpace(requestedYear)
	if requestedYear != "" {
		return requestedYear
	}
	current := s.configuredAcademicYear()
	sourceYear = strings.TrimSpace(sourceYear)
	sourceStart, sourceOK := academicYearStart(sourceYear)
	currentStart, currentOK := academicYearStart(current)
	if sourceOK && currentOK && sourceStart > currentStart {
		return sourceYear
	}
	if current != "" {
		return current
	}
	if sourceYear != "" {
		return sourceYear
	}
	return currentAcademicYear()
}

func (s *MemoryStore) copiedPackageName(sourceName, sourceYear, targetYear string) string {
	preferred := strings.TrimSpace(sourceName)
	if targetYear != "" && sourceYear != "" && targetYear != sourceYear {
		if replaced := strings.ReplaceAll(preferred, sourceYear, targetYear); replaced != preferred {
			preferred = replaced
		}
	}
	return s.uniquePackageName(preferred)
}

func (s *MemoryStore) uniquePackageName(preferred string) string {
	preferred = strings.TrimSpace(preferred)
	if preferred == "" {
		preferred = "课程方案"
	}
	if !s.packageNameExists("", preferred) {
		return preferred
	}
	for i := 1; i < 1000; i++ {
		name := preferred + "（副本）"
		if i > 1 {
			name = fmt.Sprintf("%s（副本%d）", preferred, i)
		}
		if !s.packageNameExists("", name) {
			return name
		}
	}
	return fmt.Sprintf("%s（副本%s）", preferred, time.Now().Format("150405"))
}

func (s *MemoryStore) courseFromRequest(principal learning.Principal, id string, req learning.CourseUpsertRequest) (learning.Course, error) {
	req.Name = strings.TrimSpace(req.Name)
	req.LearningSpaceID = strings.TrimSpace(req.LearningSpaceID)
	if req.Name == "" {
		return learning.Course{}, errors.New("请输入课程名称")
	}
	if req.LearningSpaceID == "" {
		return learning.Course{}, errors.New("请选择课程所属学习空间")
	}
	curriculum, err := normalizeCurriculum(req.Curriculum)
	if err != nil {
		return learning.Course{}, err
	}
	if req.Status == "" {
		req.Status = learning.StatusEnabled
	}
	if req.Status != learning.StatusEnabled && req.Status != learning.StatusDraft && req.Status != learning.StatusDisabled {
		return learning.Course{}, errors.New("课程状态不正确")
	}
	space, ok := s.findLearningSpace(req.LearningSpaceID)
	if !ok {
		return learning.Course{}, errors.New("学习空间不存在")
	}
	existingCourse, exists := s.findCourse(id)
	if (!exists || existingCourse.LearningSpaceID != space.ID) && !s.learningSpaceSelectable(space) {
		return learning.Course{}, errors.New("该班型已取消开设，不能用于新增课程")
	}
	course := learning.Course{
		ID:              id,
		Name:            req.Name,
		Subject:         space.Subject,
		Grade:           space.Grade,
		LearningSpaceID: space.ID,
		LessonCount:     countCurriculumLessons(curriculum),
		Curriculum:      curriculum,
		Status:          req.Status,
	}
	if !canSeeCourse(principal, course) {
		return learning.Course{}, errors.New("不能维护未负责的课程范围")
	}
	if existing, ok := s.findCourse(id); ok {
		course.DirectorySyncMap = cloneMap(existing.DirectorySyncMap)
		course.CustomMaterialOrderLessons = existing.CustomMaterialOrderLessons
	}
	return course, nil
}

func normalizeCurriculum(nodes []learning.CurriculumNode) ([]learning.CurriculumNode, error) {
	if len(nodes) == 0 {
		return nil, errors.New("请至少维护一个课程目录节点")
	}
	result := make([]learning.CurriculumNode, 0, len(nodes))
	byID := make(map[string]learning.CurriculumNode, len(nodes))
	nameByParent := make(map[string]map[string]bool)
	for _, node := range nodes {
		node.ID = strings.TrimSpace(node.ID)
		node.ParentID = strings.TrimSpace(node.ParentID)
		node.Name = strings.TrimSpace(node.Name)
		if node.ID == "" {
			return nil, errors.New("目录节点 ID 不能为空")
		}
		if _, exists := byID[node.ID]; exists {
			return nil, errors.New("目录节点 ID 不能重复")
		}
		if node.Type != learning.CurriculumUnit && node.Type != learning.CurriculumChapter && node.Type != learning.CurriculumLesson {
			return nil, errors.New("目录节点类型不正确")
		}
		if nameByParent[node.ParentID] == nil {
			nameByParent[node.ParentID] = map[string]bool{}
		}
		if node.Name != "" && nameByParent[node.ParentID][node.Name] {
			label := map[learning.CurriculumNodeType]string{
				learning.CurriculumUnit:    "Unit",
				learning.CurriculumChapter: "Chapter",
				learning.CurriculumLesson:  "Lesson",
			}[node.Type]
			return nil, errors.New("同一个上级下的" + label + "名称不能重复：" + node.Name)
		}
		if node.Name != "" {
			nameByParent[node.ParentID][node.Name] = true
		}
		byID[node.ID] = node
		result = append(result, node)
	}
	assignSiblingSortOrders(result)
	for i := range result {
		byID[result[i].ID] = result[i]
	}
	children := make(map[string]int, len(result))
	unitCount := 0
	for _, node := range result {
		parent, hasParent := byID[node.ParentID]
		switch node.Type {
		case learning.CurriculumUnit:
			unitCount++
			if node.ParentID != "" {
				return nil, errors.New("Unit 不能设置上级目录")
			}
		case learning.CurriculumChapter:
			if !hasParent || parent.Type != learning.CurriculumUnit {
				return nil, errors.New("Chapter 必须归属 Unit")
			}
		case learning.CurriculumLesson:
			if !hasParent || (parent.Type != learning.CurriculumUnit && parent.Type != learning.CurriculumChapter) {
				return nil, errors.New("Lesson 必须归属 Unit 或 Chapter")
			}
		}
		if node.ParentID != "" {
			children[node.ParentID]++
		}
	}
	if unitCount == 0 {
		return nil, errors.New("课程目录必须包含至少一个 Unit")
	}
	for _, node := range result {
		seen := map[string]bool{}
		for current := node; current.ParentID != ""; {
			if seen[current.ID] {
				return nil, errors.New("课程目录不能包含循环引用")
			}
			seen[current.ID] = true
			parent, ok := byID[current.ParentID]
			if !ok {
				return nil, errors.New("目录节点上级不存在")
			}
			current = parent
		}
	}
	for _, node := range result {
		if children[node.ID] == 0 && node.Name == "" {
			return nil, errors.New("叶子节点名称不能为空")
		}
	}
	return result, nil
}

func assignSiblingSortOrders(nodes []learning.CurriculumNode) {
	type siblingKey struct {
		parentID string
		nodeType learning.CurriculumNodeType
	}
	maxOrder := map[siblingKey]int{}
	for _, node := range nodes {
		key := siblingKey{parentID: node.ParentID, nodeType: node.Type}
		if node.SortOrder > maxOrder[key] {
			maxOrder[key] = node.SortOrder
		}
	}
	nextOrder := map[siblingKey]int{}
	for i := range nodes {
		if nodes[i].SortOrder > 0 {
			continue
		}
		key := siblingKey{parentID: nodes[i].ParentID, nodeType: nodes[i].Type}
		if nextOrder[key] == 0 {
			nextOrder[key] = maxOrder[key] + 1
		}
		nodes[i].SortOrder = nextOrder[key]
		nextOrder[key]++
	}
}

func countCurriculumLessons(nodes []learning.CurriculumNode) int {
	count := 0
	for _, node := range nodes {
		if curriculumLeaf(nodes, node.ID) {
			count++
		}
	}
	return count
}

func curriculumPathForLesson(course learning.Course, lessonID string) (learning.CurriculumPath, error) {
	lessonID = strings.TrimSpace(lessonID)
	if lessonID == "" {
		return learning.CurriculumPath{}, errors.New("请选择课节")
	}
	byID := make(map[string]learning.CurriculumNode, len(course.Curriculum))
	for _, node := range course.Curriculum {
		byID[node.ID] = node
	}
	lesson, ok := byID[lessonID]
	if !ok || !curriculumLeaf(course.Curriculum, lessonID) {
		return learning.CurriculumPath{}, errors.New("请选择当前课程下的有效课节")
	}
	path := []string{}
	for current := lesson; ; {
		if label := curriculumNodePathLabel(current); label != "" {
			path = append([]string{label}, path...)
		}
		if current.ParentID == "" {
			break
		}
		parent, exists := byID[current.ParentID]
		if !exists {
			return learning.CurriculumPath{}, errors.New("课节目录不完整")
		}
		current = parent
	}
	result := learning.CurriculumPath{}
	switch len(path) {
	case 0:
		return result, nil
	case 1:
		result.Lesson = path[0]
	case 2:
		// 两级目录仍把叶子作为 Lesson，上级作为 Unit，避免把目录层级误判为固定类型。
		result.Unit, result.Lesson = path[0], path[1]
	default:
		result.Unit = path[len(path)-3]
		result.Chapter = path[len(path)-2]
		result.Lesson = path[len(path)-1]
	}
	return result, nil
}

func curriculumNodePathLabel(node learning.CurriculumNode) string {
	name := strings.TrimSpace(node.Name)
	order := node.SortOrder
	if order < 1 {
		order = 1
	}
	typeLabel := "Lesson"
	switch node.Type {
	case learning.CurriculumUnit:
		typeLabel = "Unit"
	case learning.CurriculumChapter:
		typeLabel = "Chapter"
	}
	if node.Type == learning.CurriculumLesson {
		if name != "" {
			return name
		}
		return fmt.Sprintf("%s %d", typeLabel, order)
	}
	if name == "" || strings.EqualFold(name, typeLabel) {
		return fmt.Sprintf("%s %d", typeLabel, order)
	}
	return name
}

func (s *MemoryStore) liveCurriculumPath(courseID, lessonID string, current learning.CurriculumPath) learning.CurriculumPath {
	if strings.TrimSpace(lessonID) == "" {
		return current
	}
	for _, course := range s.courses {
		if course.ID != courseID {
			continue
		}
		path, err := curriculumPathForLesson(course, lessonID)
		if err != nil {
			return current
		}
		return path
	}
	return current
}

func curriculumLeaf(nodes []learning.CurriculumNode, id string) bool {
	for _, node := range nodes {
		if node.ParentID == id {
			return false
		}
	}
	return true
}

func (s *MemoryStore) courseNameExists(currentID, name string) bool {
	for _, course := range s.courses {
		if course.ID != currentID && course.Name == name {
			return true
		}
	}
	return false
}

func (s *MemoryStore) findCourse(id string) (learning.Course, bool) {
	id = strings.TrimSpace(id)
	for _, course := range s.courses {
		if course.ID == id {
			return course, true
		}
	}
	return learning.Course{}, false
}

func (s *MemoryStore) uniqueCourseName(preferred string) string {
	preferred = strings.TrimSpace(preferred)
	if preferred == "" {
		preferred = "课程"
	}
	if !s.courseNameExists("", preferred) {
		return preferred
	}
	for i := 1; i < 1000; i++ {
		name := preferred + "（副本）"
		if i > 1 {
			name = fmt.Sprintf("%s（副本%d）", preferred, i)
		}
		if !s.courseNameExists("", name) {
			return name
		}
	}
	return fmt.Sprintf("%s（副本%s）", preferred, time.Now().Format("150405"))
}

func (s *MemoryStore) copiedCourseName(sourceName, sourceSpaceID, targetSpaceID string) string {
	preferred := strings.TrimSpace(sourceName)
	source, sourceOK := s.findLearningSpace(sourceSpaceID)
	target, targetOK := s.findLearningSpace(targetSpaceID)
	if sourceOK && targetOK && source.ID != target.ID {
		replaced := preferred
		if source.Phase != "" && target.Phase != "" && source.Phase != target.Phase {
			replaced = strings.ReplaceAll(replaced, source.Phase, target.Phase)
		}
		if source.Semester != "" && target.Semester != "" && source.Semester != target.Semester {
			replaced = strings.ReplaceAll(replaced, source.Semester, target.Semester)
		}
		if source.Level != "" && target.Level != "" && source.Level != target.Level {
			replaced = strings.ReplaceAll(replaced, source.Level, target.Level)
		}
		auto := strings.TrimSpace(target.Grade + target.Subject + " " + target.Semester + " " + target.Phase + " 课程")
		if replaced != preferred {
			preferred = replaced
		} else if auto != "" {
			preferred = auto
		}
	}
	return s.uniqueCourseName(preferred)
}

func (s *MemoryStore) suggestedCopyLearningSpaceID(principal learning.Principal, sourceSpaceID string) string {
	source, ok := s.findLearningSpace(sourceSpaceID)
	if !ok {
		return sourceSpaceID
	}
	sourceLevel := strings.TrimSpace(source.Level)
	if sourceLevel == "" {
		sourceLevel = "S"
	}
	candidates := make([]learningSpace, 0)
	for _, space := range s.learningSpaces {
		if space.ID == source.ID || space.Status == learning.StatusDisabled {
			continue
		}
		if space.Grade != source.Grade || !subjectsMatch(space.Subject, source.Subject) {
			continue
		}
		level := strings.TrimSpace(space.Level)
		if level == "" {
			level = "S"
		}
		if level != sourceLevel {
			continue
		}
		if !canSeeCourse(principal, learning.Course{LearningSpaceID: space.ID}) {
			continue
		}
		candidates = append(candidates, space)
	}
	sort.SliceStable(candidates, func(i, j int) bool {
		left, right := learningSpaceSequence(candidates[i]), learningSpaceSequence(candidates[j])
		if left != right {
			return left < right
		}
		return candidates[i].ID < candidates[j].ID
	})
	sourceSeq := learningSpaceSequence(source)
	for _, space := range candidates {
		if learningSpaceSequence(space) > sourceSeq {
			return space.ID
		}
	}
	return source.ID
}

func learningSpaceSequence(space learningSpace) int {
	semesterOrder := map[string]int{"S1": 1, "S2": 2, "S3": 3}
	phaseOrder := map[string]int{"Q1": 1, "期中": 1, "Q2": 2, "期末": 2}
	semester := semesterOrder[strings.TrimSpace(space.Semester)]
	if semester == 0 {
		semester = 9
	}
	phase := phaseOrder[strings.TrimSpace(space.Phase)]
	if phase == 0 {
		phase = 9
	}
	return semester*10 + phase
}

func remapCurriculum(nodes []learning.CurriculumNode) ([]learning.CurriculumNode, map[string]string, error) {
	idMap := make(map[string]string, len(nodes))
	stamp := time.Now().Format("20060102150405.000000000")
	for index, node := range nodes {
		nodeID := strings.TrimSpace(node.ID)
		if nodeID == "" {
			return nil, nil, errors.New("目录节点 ID 不能为空")
		}
		idMap[nodeID] = fmt.Sprintf("node-%s-%d", stamp, index)
	}
	out := make([]learning.CurriculumNode, 0, len(nodes))
	for _, node := range nodes {
		parentID := strings.TrimSpace(node.ParentID)
		if parentID != "" {
			mapped, ok := idMap[parentID]
			if !ok {
				return nil, nil, errors.New("目录节点上级不存在")
			}
			parentID = mapped
		}
		node.ID = idMap[strings.TrimSpace(node.ID)]
		node.ParentID = parentID
		out = append(out, node)
	}
	return out, idMap, nil
}

func remapCopiedLessonID(lessonID string, idMap map[string]string) string {
	lessonID = strings.TrimSpace(lessonID)
	if lessonID == "" {
		return ""
	}
	return idMap[lessonID]
}

func optionalBool(value *bool, fallback bool) bool {
	if value == nil {
		return fallback
	}
	return *value
}

func (s *MemoryStore) decorateCourse(course learning.Course) learning.Course {
	materialNum := 0
	for _, material := range s.materials {
		if material.CourseID == course.ID {
			materialNum++
		}
	}
	homeworkNum := 0
	for _, item := range s.homework {
		if item.CourseID == course.ID {
			homeworkNum++
		}
	}
	course.MaterialNum = materialNum
	course.HomeworkNum = homeworkNum
	return course
}

func (s *MemoryStore) syncCourseReferences(course learning.Course) {
	for index := range s.materials {
		if s.materials[index].CourseID == course.ID {
			s.materials[index].Course = course.Name
			s.materials[index].LearningSpaceID = course.LearningSpaceID
			if s.materials[index].LessonID != "" {
				if path, err := curriculumPathForLesson(course, s.materials[index].LessonID); err == nil {
					s.materials[index].Curriculum = path
				}
			}
		}
	}
	for index := range s.homework {
		if s.homework[index].CourseID == course.ID {
			s.homework[index].Course = course.Name
			s.homework[index].LearningSpaceID = course.LearningSpaceID
			if s.homework[index].LessonID != "" {
				if path, err := curriculumPathForLesson(course, s.homework[index].LessonID); err == nil {
					s.homework[index].Curriculum = path
				}
			}
		}
	}
}

func (s *MemoryStore) replacePackageRelations(packageID string, learningSpaceIDs []string, contentTypes []string) {
	nextSpaces := make([]packageSpace, 0, len(s.packageSpaces)+len(learningSpaceIDs))
	for _, relation := range s.packageSpaces {
		if relation.PackageID != packageID {
			nextSpaces = append(nextSpaces, relation)
		}
	}
	for _, spaceID := range learningSpaceIDs {
		nextSpaces = append(nextSpaces, packageSpace{PackageID: packageID, LearningSpaceID: spaceID})
	}
	s.packageSpaces = nextSpaces

	nextTypes := make([]packageContentType, 0, len(s.contentTypes)+len(contentTypes))
	for _, item := range s.contentTypes {
		if item.PackageID != packageID {
			nextTypes = append(nextTypes, item)
		}
	}
	for _, code := range contentTypes {
		nextTypes = append(nextTypes, packageContentType{PackageID: packageID, ContentType: code})
	}
	s.contentTypes = nextTypes
}

func (s *MemoryStore) refreshSpaceAccessForPackage(packageID string) {
	activeGrants := make([]packageGrant, 0)
	for _, grant := range s.grants {
		if grant.PackageID == packageID && grantActive(grant) {
			activeGrants = append(activeGrants, grant)
		}
	}
	nextAccess := make([]learningSpaceAccess, 0, len(s.spaceAccess))
	for _, access := range s.spaceAccess {
		remove := false
		for _, grant := range activeGrants {
			if access.PackageGrantID == grant.ID {
				remove = true
				break
			}
		}
		if !remove {
			nextAccess = append(nextAccess, access)
		}
	}
	s.spaceAccess = nextAccess
	for _, grant := range activeGrants {
		s.syncSpaceAccessForGrant(grant)
	}
}

func (s *MemoryStore) decoratePackage(pkg learning.Package) learning.Package {
	if strings.TrimSpace(pkg.Level) == "" {
		pkg.Level = "S"
	}
	pkg.LearningSpaceIDs = s.learningSpaceIDsForPackage(pkg.ID)
	pkg.LearningSpaces = s.learningSpaceNamesForPackage(pkg.ID)
	pkg.ContentTypeCodes = s.contentTypesForPackage(pkg.ID)
	pkg.ContentTypes = s.contentTypeLabelsForPackage(pkg.ID)
	pkg.OpenStudentNum = 0
	for _, grant := range s.grants {
		if grant.PackageID == pkg.ID && grantActive(grant) {
			pkg.OpenStudentNum++
		}
	}
	return pkg
}

func (s *MemoryStore) openContentForPackage(pkg learning.Package) ([]string, []string, []string) {
	courses := make([]string, 0)
	materials := make([]string, 0)
	homework := make([]string, 0)
	spaceIDs := s.learningSpaceIDsForPackage(pkg.ID)
	contentTypes := s.contentTypesForPackage(pkg.ID)
	for _, course := range s.courses {
		if course.Status != learning.StatusEnabled || !containsString(spaceIDs, course.LearningSpaceID) || !containsString(contentTypes, "course") {
			continue
		}
		courses = appendUnique(courses, course.Name)
	}
	for _, material := range s.materials {
		if materialPublished(material.Status) && materialTagIn(material.TagCode, materialHandoutTags...) && containsString(spaceIDs, material.LearningSpaceID) && containsString(contentTypes, "handout") {
			materials = appendUnique(materials, material.Title)
		}
	}
	for _, item := range s.homework {
		if homeworkVisible(item.Status) && homeworkTagIn(item.TagCode, homeworkQuestionTags...) && containsString(spaceIDs, item.LearningSpaceID) && containsString(contentTypes, "question") {
			homework = appendUnique(homework, item.Title)
		}
	}
	return courses, materials, homework
}

func (s *MemoryStore) openContentForStudentGrant(grant packageGrant) ([]string, []string, []string) {
	courses := make([]string, 0)
	materials := make([]string, 0)
	homework := make([]string, 0)
	spaceIDs := s.learningSpaceIDsForGrant(grant.ID)
	contentTypes := s.contentTypesForPackage(grant.PackageID)
	for _, course := range s.courses {
		if course.Status == learning.StatusEnabled && containsString(spaceIDs, course.LearningSpaceID) && containsString(contentTypes, "course") {
			courses = appendUnique(courses, course.Name)
		}
	}
	for _, material := range s.materials {
		if materialPublished(material.Status) && materialTagIn(material.TagCode, materialHandoutTags...) && containsString(spaceIDs, material.LearningSpaceID) && containsString(contentTypes, "handout") {
			materials = appendUnique(materials, material.Title)
		}
	}
	for _, item := range s.homework {
		if homeworkVisible(item.Status) && homeworkTagIn(item.TagCode, homeworkQuestionTags...) && containsString(spaceIDs, item.LearningSpaceID) && containsString(contentTypes, "question") {
			homework = appendUnique(homework, item.Title)
		}
	}
	return courses, materials, homework
}

func (s *MemoryStore) blockedContentForPackage(pkg learning.Package) []string {
	blocked := make([]string, 0)
	spaceIDs := s.learningSpaceIDsForPackage(pkg.ID)
	for _, space := range s.learningSpaces {
		if space.Status == learning.StatusDisabled || containsString(spaceIDs, space.ID) {
			continue
		}
		if space.Grade == pkg.Grade && space.Semester == pkg.Semester {
			blocked = appendUnique(blocked, space.Name)
		}
	}
	return blocked
}

func (s *MemoryStore) audienceForContent(learningSpaceID, contentType string) ([]string, []string) {
	packages := make([]string, 0)
	students := make([]string, 0)
	for _, pkg := range s.packages {
		if !containsString(s.learningSpaceIDsForPackage(pkg.ID), learningSpaceID) || !containsString(s.contentTypesForPackage(pkg.ID), contentType) {
			continue
		}
		packages = appendUnique(packages, pkg.Name)
		for _, grant := range s.grants {
			if grant.PackageID != pkg.ID || !grantActive(grant) || !s.grantOpensSpace(grant.ID, learningSpaceID) {
				continue
			}
			student, ok := s.findStudent(grant.StudentID)
			if ok {
				students = appendUnique(students, student.Name)
			}
		}
	}
	return packages, students
}

func (s *MemoryStore) findGrantIndex(studentID, packageID string) (int, bool) {
	for index, grant := range s.grants {
		if grant.StudentID == studentID && grant.PackageID == packageID && grant.Status != "revoked" {
			return index, true
		}
	}
	return -1, false
}

func (s *MemoryStore) activeGrantState(studentID, packageID string) (bool, string, string) {
	for _, grant := range s.grants {
		if grant.StudentID == studentID && grant.PackageID == packageID && grantActive(grant) {
			return true, grant.StartsAt, grantEndsAt(grant)
		}
	}
	return false, "", ""
}

func (s *MemoryStore) grantState(studentID, packageID string) (bool, string, string) {
	for _, grant := range s.grants {
		if grant.StudentID == studentID && grant.PackageID == packageID && grant.Status != "revoked" {
			return true, grant.StartsAt, grantEndsAt(grant)
		}
	}
	return false, "", ""
}

func (s *MemoryStore) addStudentOpenedPackage(studentID, packageName string) {
	for i := range s.students {
		if s.students[i].ID == studentID {
			s.students[i].OpenedPackages = appendUnique(s.students[i].OpenedPackages, packageName)
			if s.students[i].LearningStatus == "" || s.students[i].LearningStatus == "待开通" {
				s.students[i].LearningStatus = "已开通"
			}
			return
		}
	}
}

func (s *MemoryStore) coursesForStudent(studentID string) []learning.Course {
	out := make([]learning.Course, 0)
	for _, grant := range s.grants {
		if grant.StudentID != studentID || !grantActive(grant) || len(s.contentTypesForPackage(grant.PackageID)) == 0 {
			continue
		}
		spaceIDs := s.learningSpaceIDsForGrant(grant.ID)
		for _, course := range s.courses {
			if course.Status == learning.StatusEnabled && containsString(spaceIDs, course.LearningSpaceID) {
				out = appendCourseUnique(out, course)
			}
		}
	}
	materialCounts := make(map[string]int)
	for _, material := range s.materialsForStudent(studentID) {
		materialCounts[material.CourseID]++
	}
	homeworkCounts := make(map[string]int)
	for _, item := range s.homeworkForStudent(studentID) {
		homeworkCounts[item.CourseID]++
	}
	for index := range out {
		out[index].MaterialNum = materialCounts[out[index].ID]
		out[index].HomeworkNum = homeworkCounts[out[index].ID]
	}
	sort.SliceStable(out, func(i, j int) bool {
		left := s.courseAccessForStudent(studentID, out[i])
		right := s.courseAccessForStudent(studentID, out[j])
		if left.AvailableAt != right.AvailableAt {
			return left.AvailableAt > right.AvailableAt
		}
		return out[i].Name < out[j].Name
	})
	return out
}

// previewCoursesForStudent 为未开通学生提供每门学科第一章第一节的体验入口。
func (s *MemoryStore) previewCoursesForStudent(studentID string) []learning.Course {
	student, ok := s.findStudent(studentID)
	if !ok || student.AccountStatus != "正常" {
		return nil
	}
	grade := effectiveStudentGrade(student)
	stage := s.studentCourseStage()
	selected := make(map[string]learning.Course)
	for _, course := range s.courses {
		if course.Grade != grade || course.Status != learning.StatusEnabled {
			continue
		}
		// 体验入口由学科卡片在“无有效学习内容”时决定；课程授权本身
		// 不能阻断首章体验，否则历史套餐数据会把课程误判为未开通。
		space, exists := s.findLearningSpace(course.LearningSpaceID)
		if !exists || space.Grade != grade || !stage.isCurrent(spaceStage(space)) {
			continue
		}
		if _, ready := s.previewLessonForCourse(course); !ready && (space.Status != learning.StatusEnabled ||
			s.hasAnyContentGrantForLearningSpace(studentID, space.ID) || len(s.unitPreviewHandouts(course)) == 0) {
			continue
		}
		key := subjectSlug(course.Subject)
		current, exists := selected[key]
		if !exists || s.previewCourseOrder(course) < s.previewCourseOrder(current) {
			selected[key] = course
		}
	}
	out := make([]learning.Course, 0, len(selected))
	for _, course := range selected {
		out = append(out, course)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Subject != out[j].Subject {
			return out[i].Subject < out[j].Subject
		}
		return out[i].Name < out[j].Name
	})
	return out
}

func (s *MemoryStore) previewCourseOrder(course learning.Course) string {
	space, ok := s.findLearningSpace(course.LearningSpaceID)
	if !ok {
		return course.ID
	}
	semester := "9"
	if semesterNumber(space.Semester) == "1" {
		semester = "1"
	} else if semesterNumber(space.Semester) == "2" {
		semester = "2"
	}
	phase := "9"
	if strings.Contains(space.Phase, "Q1") || strings.Contains(space.Phase, "期中") {
		phase = "1"
	} else if strings.Contains(space.Phase, "Q2") || strings.Contains(space.Phase, "期末") {
		phase = "2"
	}
	level := "1"
	if strings.TrimSpace(space.Level) == "S" || strings.TrimSpace(space.Level) == "" {
		level = "0"
	}
	return semester + phase + level + course.ID
}

// Unit 直属讲义只开放在线查看。旧体验、下载和习题仍使用 previewLessonForCourse。
func (s *MemoryStore) unitPreviewHandouts(course learning.Course) []learning.Material {
	unit := firstPreviewUnit(course.Curriculum)
	if unit == nil || unit.ID == "" || !curriculumLeaf(course.Curriculum, unit.ID) {
		return nil
	}
	var out []learning.Material
	for _, m := range s.materials {
		// 共用目录的不同班型可有相同节点 ID，必须核对课程和学习空间。
		if m.LessonID != unit.ID || m.LearningSpaceID != course.LearningSpaceID ||
			(m.CourseID != "" && m.CourseID != course.ID) || !materialVisibleToStudents(m) || !materialTagIn(m.TagCode, materialHandoutTags...) {
			continue
		}
		m.CourseID = course.ID
		out = append(out, m)
	}
	return out
}

func firstPreviewUnit(nodes []learning.CurriculumNode) *learning.CurriculumNode {
	var first *learning.CurriculumNode
	for i := range nodes {
		n := &nodes[i]
		if n.ParentID != "" || n.Type != learning.CurriculumUnit {
			continue
		}
		if first == nil || n.SortOrder < first.SortOrder || (n.SortOrder == first.SortOrder && n.Name < first.Name) {
			first = n
		}
	}
	return first
}

// previewLessonForCourse 沿首个目录分支选择体验节点：优先小节，无小节则选节。
func (s *MemoryStore) previewLessonForCourse(course learning.Course) (string, bool) {
	children := map[string][]learning.CurriculumNode{}
	for _, node := range course.Curriculum {
		children[node.ParentID] = append(children[node.ParentID], node)
	}
	for parentID := range children {
		sort.SliceStable(children[parentID], func(i, j int) bool {
			if children[parentID][i].SortOrder != children[parentID][j].SortOrder {
				return children[parentID][i].SortOrder < children[parentID][j].SortOrder
			}
			return children[parentID][i].Name < children[parentID][j].Name
		})
	}
	// 体验必须从第一单元的第一章开始，而不是把所有 Lesson 拍平后按编号挑一个；
	// 这样后续即使不同单元里的课节编号重复，也不会跳到第二单元。
	firstUnit := firstPreviewUnit(course.Curriculum)
	// 只沿第一条目录分支选择：有小节选首小节，没有小节选节本身。
	var firstLesson func(string) string
	firstLesson = func(parentID string) string {
		for _, node := range children[parentID] {
			if curriculumLeaf(course.Curriculum, node.ID) {
				return node.ID
			}
			if lessonID := firstLesson(node.ID); lessonID != "" {
				return lessonID
			}
		}
		return ""
	}
	lessonID := ""
	if firstUnit != nil {
		lessonID = firstLesson(firstUnit.ID)
	} else {
		lessonID = firstLesson("") // 兼容旧数据没有 Unit 的扁平目录。
	}
	if lessonID == "" {
		if len(course.Curriculum) > 0 {
			return "", false
		}
		// 兼容早期生产数据：课程目录节点可能完全没有落库。旧讲义
		// 有时仍带具体 lesson_id，这时按内容排序推断首个可体验课节；
		// lesson_id 为空的记录继续沿用旧的空值兼容规则。
		if inferred, ok := s.inferPreviewLessonFromContent(course.ID); ok {
			return inferred, true
		}
		return "", false
	}
	if s.previewLessonHasContent(course.ID, lessonID) {
		return lessonID, true
	}

	return lessonID, false
}

func (s *MemoryStore) previewCourseHasPublishedContent(courseID string) bool {
	for _, material := range s.materials {
		if s.courseContentMatches(courseID, material.CourseID, material.LearningSpaceID) && materialPublished(material.Status) {
			return true
		}
	}
	return false
}

// inferPreviewLessonFromContent 为没有课程目录的历史课程推断首个体验课节。
// 数据导入时 sort_order 越小越靠前；同序时用 lesson_id 保证结果稳定。
func (s *MemoryStore) inferPreviewLessonFromContent(courseID string) (string, bool) {
	type candidate struct {
		lessonID  string
		sortOrder int
	}
	var selected *candidate
	consider := func(lessonID string, sortOrder int, published bool) {
		if !published {
			return
		}
		// 调用方已按 course_id/learning_space_id 完成匹配，避免把其他课程的内容混入。
		item := candidate{lessonID: lessonID, sortOrder: sortOrder}
		if selected == nil || item.sortOrder < selected.sortOrder ||
			(item.sortOrder == selected.sortOrder && item.lessonID < selected.lessonID) {
			selected = &item
		}
	}
	for _, material := range s.materials {
		if s.courseContentMatches(courseID, material.CourseID, material.LearningSpaceID) {
			consider(material.LessonID, material.SortOrder, materialPublished(material.Status))
		}
	}
	for _, homework := range s.homework {
		if s.courseContentMatches(courseID, homework.CourseID, homework.LearningSpaceID) {
			consider(homework.LessonID, homework.SortOrder, homeworkVisible(homework.Status))
		}
	}
	if selected == nil {
		return "", false
	}
	return selected.lessonID, true
}

func (s *MemoryStore) previewLessonHasContent(courseID, lessonID string) bool {
	hasMaterial, hasHomework := false, false
	for _, material := range s.materials {
		if s.courseContentMatches(courseID, material.CourseID, material.LearningSpaceID) && material.LessonID == lessonID && materialPublished(material.Status) {
			hasMaterial = true
			break
		}
	}
	for _, homework := range s.homework {
		if s.courseContentMatches(courseID, homework.CourseID, homework.LearningSpaceID) && homework.LessonID == lessonID && homeworkVisible(homework.Status) {
			hasHomework = true
			break
		}
	}
	return hasMaterial || hasHomework
}

// courseContentMatches 兼容早期记录只保存 learning_space_id、未回填 course_id 的情况。
func (s *MemoryStore) courseContentMatches(courseID, itemCourseID, itemSpaceID string) bool {
	if itemCourseID == courseID {
		return true
	}
	// 已知其他课程的内容不能按共享空间或同名课程回退匹配。
	if _, known := s.findCourse(itemCourseID); known {
		return false
	}
	for _, course := range s.courses {
		if course.ID == courseID {
			if strings.TrimSpace(itemCourseID) != "" && (strings.EqualFold(strings.TrimSpace(course.Name), strings.TrimSpace(itemCourseID)) || strings.Contains(strings.TrimSpace(course.Name), strings.TrimSpace(itemCourseID))) {
				return true
			}
			// 历史导入可能把课程名称写入 course_id；学习空间才是稳定关联键。
			return strings.TrimSpace(itemSpaceID) != "" && course.LearningSpaceID == itemSpaceID
		}
	}
	return false
}

// hasContentGrantForLearningSpace 判断学生是否已有过该学习空间、该内容类型的正式授权。
// 不以当前是否生效为条件：未来授权和已过期授权都应阻止首课预览绕开其授权周期。
func (s *MemoryStore) hasContentGrantForLearningSpace(studentID, learningSpaceID, contentType string) bool {
	for _, grant := range s.grants {
		if grant.StudentID != studentID || grant.Status == "revoked" {
			continue
		}
		if containsString(s.contentTypesForPackage(grant.PackageID), contentType) && containsString(s.learningSpaceIDsForPackage(grant.PackageID), learningSpaceID) {
			return true
		}
	}
	return false
}

func (s *MemoryStore) hasAnyContentGrantForLearningSpace(studentID, learningSpaceID string) bool {
	for _, grant := range s.grants {
		if grant.StudentID == studentID && grant.Status != "revoked" && containsString(s.learningSpaceIDsForPackage(grant.PackageID), learningSpaceID) {
			return true
		}
	}
	return false
}

// hasCourseGrantForSubject 只判断当前生效的课程授权。未开始或已到期的套餐不应
// 阻止学生体验仍有首章内容的课程。
func (s *MemoryStore) hasCourseGrantForSubject(studentID, grade, subject string) bool {
	for _, grant := range s.grants {
		if grant.StudentID != studentID || !grantActive(grant) || !containsString(s.contentTypesForPackage(grant.PackageID), "course") {
			continue
		}
		pkg, ok := s.findPackage(grant.PackageID)
		if ok && pkg.Grade == grade && subjectsMatch(pkg.Subject, subject) {
			return true
		}
	}
	return false
}

type courseAccess struct {
	OpenedAt       string
	AvailableAt    string
	HighlightUntil string
	IsNew          bool
}

func (s *MemoryStore) courseAccessForStudent(studentID string, course learning.Course) courseAccess {
	selected := packageGrant{}
	for _, grant := range s.grants {
		if grant.StudentID != studentID || !grantActive(grant) || len(s.contentTypesForPackage(grant.PackageID)) == 0 || !containsString(s.learningSpaceIDsForGrant(grant.ID), course.LearningSpaceID) {
			continue
		}
		if selected.ID == "" || grant.StartsAt > selected.StartsAt || (grant.StartsAt == selected.StartsAt && grantOpenedAt(grant) > grantOpenedAt(selected)) {
			selected = grant
		}
	}
	if selected.ID == "" {
		return courseAccess{}
	}
	availableAt := selected.StartsAt
	if availableAt == "" {
		availableAt = selected.OpenedAt
	}
	visibleAt, _, err := normalizeGrantTimestamp(availableAt, false)
	if err != nil {
		return courseAccess{OpenedAt: grantOpenedAt(selected), AvailableAt: availableAt}
	}
	openedAtValue := grantOpenedAt(selected)
	if openedAtValue != "" {
		openedAt, _, openedErr := normalizeGrantTimestamp(openedAtValue, false)
		if openedErr == nil && openedAt.After(visibleAt) {
			visibleAt = openedAt
			availableAt = openedAtValue
		}
	}
	highlightUntil := visibleAt.Add(time.Hour)
	return courseAccess{
		OpenedAt:       openedAtValue,
		AvailableAt:    availableAt,
		HighlightUntil: highlightUntil.Format("2006-01-02 15:04:05"),
		IsNew:          !time.Now().Before(visibleAt) && time.Now().Before(highlightUntil),
	}
}

// studentAccessibleSpaceIDs 返回学生通过有效套餐开通的全部学习空间 ID，不区分内容类型。
func (s *MemoryStore) studentAccessibleSpaceIDs(studentID string) []string {
	out := make([]string, 0)
	for _, grant := range s.grants {
		if grant.StudentID != studentID || !grantActive(grant) {
			continue
		}
		out = appendUnique(out, s.learningSpaceIDsForGrant(grant.ID)...)
	}
	return out
}

// studentHasSubjectGrade 判断学生是否开通了某学科+年级，用于「只有同年级同学科才能排一起」。
func (s *MemoryStore) studentHasSubjectGrade(studentID, subject, grade string) bool {
	return s.studentHasSubjectGradeLevel(studentID, subject, grade, "")
}

// studentHasSubjectGradeLevel 把课程等级纳入分班资格。level 为空时保留旧调用的
// “任意等级均可”语义；排课入口始终传入课程所属等级。
func (s *MemoryStore) studentHasSubjectGradeLevel(studentID, subject, grade, level string) bool {
	for _, id := range s.studentAccessibleSpaceIDs(studentID) {
		for _, space := range s.learningSpaces {
			spaceLevel := strings.TrimSpace(space.Level)
			if spaceLevel == "" {
				spaceLevel = "S"
			}
			if space.ID == id && space.Grade == grade && subjectsMatch(space.Subject, subject) && (level == "" || spaceLevel == level) {
				return true
			}
		}
	}
	return false
}

func (s *MemoryStore) learningSpaceLevel(id string) string {
	if space, ok := s.findLearningSpace(id); ok && strings.TrimSpace(space.Level) != "" {
		return strings.TrimSpace(space.Level)
	}
	return "S"
}

func (s *MemoryStore) materialsForStudent(studentID string) []learning.Material {
	out := make([]learning.Material, 0)
	for _, grant := range s.grants {
		if grant.StudentID != studentID || !grantActive(grant) || !containsString(s.contentTypesForPackage(grant.PackageID), "handout") {
			continue
		}
		spaceIDs := s.learningSpaceIDsForGrant(grant.ID)
		for _, material := range s.materials {
			if firstLesson, limited := s.trialFirstLessonForGrant(grant, material.CourseID); limited && material.LessonID != firstLesson {
				continue
			}
			if materialVisibleToStudents(material) && materialTagIn(material.TagCode, materialHandoutTags...) && containsString(spaceIDs, material.LearningSpaceID) {
				out = appendMaterialUnique(out, s.decorateMaterial(material))
			}
		}
	}
	for _, course := range s.previewCoursesForStudent(studentID) {
		if s.hasAnyContentGrantForLearningSpace(studentID, course.LearningSpaceID) {
			continue
		}
		if handouts := s.unitPreviewHandouts(course); len(handouts) > 0 {
			for _, m := range handouts {
				out = appendMaterialUnique(out, s.decorateMaterial(m))
			}
			continue
		}
		lessonID, ready := s.previewLessonForCourse(course)
		if !ready {
			continue
		}
		for _, material := range s.materials {
			if s.courseContentMatches(course.ID, material.CourseID, material.LearningSpaceID) && material.LessonID == lessonID && materialVisibleToStudents(material) {
				if strings.TrimSpace(material.CourseID) == "" {
					material.CourseID = course.ID
					material.Course = course.Name
				}
				out = appendMaterialUnique(out, s.decorateMaterial(material))
			}
		}
	}
	return out
}

func (s *MemoryStore) studentMaterialsForPrincipal(principal learning.Principal) []learning.Material {
	materials := orderMaterialsByCourse(s.materialsForStudent(principal.StudentID))
	for index := range materials {
		materials[index] = s.decorateStudentMaterial(principal, materials[index])
	}
	return materials
}

func (s *MemoryStore) homeworkForStudent(studentID string) []learning.Homework {
	out := make([]learning.Homework, 0)
	for _, grant := range s.grants {
		if grant.StudentID != studentID || !grantActive(grant) || !containsString(s.contentTypesForPackage(grant.PackageID), "question") {
			continue
		}
		spaceIDs := s.learningSpaceIDsForGrant(grant.ID)
		for _, item := range s.homework {
			if firstLesson, limited := s.trialFirstLessonForGrant(grant, item.CourseID); limited && item.LessonID != firstLesson {
				continue
			}
			if homeworkVisible(item.Status) && homeworkTagIn(item.TagCode, homeworkQuestionTags...) && containsString(spaceIDs, item.LearningSpaceID) {
				out = appendHomeworkUnique(out, item)
			}
		}
	}
	for _, course := range s.previewCoursesForStudent(studentID) {
		if s.hasAnyContentGrantForLearningSpace(studentID, course.LearningSpaceID) {
			continue
		}
		lessonID, ready := s.previewLessonForCourse(course)
		if !ready {
			continue
		}
		for _, item := range s.homework {
			if s.courseContentMatches(course.ID, item.CourseID, item.LearningSpaceID) && item.LessonID == lessonID && homeworkVisible(item.Status) {
				if strings.TrimSpace(item.CourseID) == "" {
					item.CourseID = course.ID
					item.Course = course.Name
				}
				out = appendHomeworkUnique(out, item)
			}
		}
	}
	return out
}

func (s *MemoryStore) studentHomeworkForPrincipal(principal learning.Principal) []learning.Homework {
	homework := s.homeworkForStudent(principal.StudentID)
	for index := range homework {
		homework[index] = s.decorateStudentHomework(principal, homework[index])
	}
	return homework
}

func (s *MemoryStore) learningSpaceIDsForPackage(packageID string) []string {
	out := make([]string, 0)
	for _, relation := range s.packageSpaces {
		if relation.PackageID == packageID && s.learningSpaceEnabled(relation.LearningSpaceID) {
			out = appendUnique(out, relation.LearningSpaceID)
		}
	}
	return out
}

func (s *MemoryStore) learningSpaceIDsForGrant(grantID string) []string {
	out := make([]string, 0)
	for _, access := range s.spaceAccess {
		if access.PackageGrantID == grantID && access.Status == "active" && grantPeriodActive(access.StartsAt, access.EndsAt) && s.learningSpaceEnabled(access.LearningSpaceID) {
			out = appendUnique(out, access.LearningSpaceID)
		}
	}
	return out
}

func (s *MemoryStore) learningSpaceNamesForPackage(packageID string) []string {
	names := make([]string, 0)
	for _, id := range s.learningSpaceIDsForPackage(packageID) {
		names = appendUnique(names, s.learningSpaceName(id))
	}
	return names
}

func (s *MemoryStore) learningSpaceNamesForGrant(grantID string) []string {
	names := make([]string, 0)
	for _, id := range s.learningSpaceIDsForGrant(grantID) {
		names = appendUnique(names, s.learningSpaceName(id))
	}
	return names
}

func (s *MemoryStore) learningSpaceNames(ids []string) []string {
	names := make([]string, 0, len(ids))
	for _, id := range ids {
		names = appendUnique(names, s.learningSpaceName(id))
	}
	return names
}

func (s *MemoryStore) learningSpaceGrades(ids []string) []string {
	grades := make([]string, 0)
	for _, id := range ids {
		for _, space := range s.learningSpaces {
			if space.ID == id {
				grades = appendUnique(grades, space.Grade)
				break
			}
		}
	}
	return grades
}

func (s *MemoryStore) learningSpaceSubjects(ids []string) []string {
	subjects := make([]string, 0)
	for _, id := range ids {
		for _, space := range s.learningSpaces {
			if space.ID == id {
				subjects = appendUnique(subjects, space.Subject)
				break
			}
		}
	}
	return subjects
}

func (s *MemoryStore) learningSpaceName(id string) string {
	for _, space := range s.learningSpaces {
		if space.ID == id {
			return space.Name
		}
	}
	return id
}

func (s *MemoryStore) decorateMaterial(material learning.Material) learning.Material {
	if material.UpdatedAt == "" {
		material.UpdatedAt = material.CreatedAt
	}
	material.Type = "课程讲义"
	material.TagCode = contentTagCodeOrInferred(material.TagCode, material.Title, material.FileName)
	material.Curriculum = s.liveCurriculumPath(material.CourseID, material.LessonID, material.Curriculum)
	if space, ok := s.findLearningSpace(material.LearningSpaceID); ok {
		material.Grade = space.Grade
		material.Semester = space.Semester
		material.Subject = space.Subject
	}
	if asset, ok := s.fileAssets[material.FileID]; ok {
		material.PreviewStatus = asset.PreviewStatus
		material.PreviewError = asset.PreviewError
	}
	return material
}

func (s *MemoryStore) decorateStudentMaterial(principal learning.Principal, material learning.Material) learning.Material {
	material = s.decorateMaterial(material)
	material.WatermarkText = s.studentWatermarkText(principal)
	material.SecurityNotice = studentSecurityNotice()
	// 不沿用资料中持久化的下载地址，始终按当前学生授权重新计算。
	material.DownloadURL = ""
	if material.FileID != "" {
		material.PreviewURL = "/api/student/materials/" + material.ID + "/preview"
		// 包括首节体验在内，下载打印必须同时满足资料允许下载和学生有效下载授权。
		// 首节体验权限不创建套餐授权记录；资料自身已允许下载时，体验学生也可以下载。
		if material.AllowDownload && (s.studentHasActiveContentGrantForLearningSpace(principal.StudentID, material.LearningSpaceID, "download") || s.previewMaterialForStudent(principal.StudentID, material)) {
			material.DownloadURL = "/api/student/materials/" + material.ID + "/download"
		}
	}
	return material
}

func (s *MemoryStore) previewMaterialForStudent(studentID string, material learning.Material) bool {
	for _, course := range s.previewCoursesForStudent(studentID) {
		if lessonID, ok := s.previewLessonForCourse(course); ok && material.LessonID == lessonID && s.courseContentMatches(course.ID, material.CourseID, material.LearningSpaceID) {
			return true
		}
	}
	return false
}

// studentHasActiveContentGrantForLearningSpace 判断学生当前有效授权是否包含指定内容类型。
// 课程目录可见性与内容下载权限分离：download 仅作为安全下载许可，handout 仍控制讲义是否可见。
func (s *MemoryStore) studentHasActiveContentGrantForLearningSpace(studentID, learningSpaceID, contentType string) bool {
	for _, grant := range s.grants {
		if grant.StudentID != studentID || !grantActive(grant) || !containsString(s.contentTypesForPackage(grant.PackageID), contentType) {
			continue
		}
		if containsString(s.learningSpaceIDsForGrant(grant.ID), learningSpaceID) {
			return true
		}
	}
	return false
}

func (s *MemoryStore) decorateStudentHomework(principal learning.Principal, homework learning.Homework) learning.Homework {
	if homework.AssessmentType == "" {
		homework.AssessmentType = "practice"
	}
	if homework.DeadlineAt != "" {
		if deadline, err := time.Parse(time.RFC3339, homework.DeadlineAt); err == nil {
			homework.IsOverdue = !time.Now().Before(deadline)
		}
	}
	if asset, ok := s.fileAssets[homework.FileID]; ok {
		homework.PreviewStatus = asset.PreviewStatus
		homework.PreviewError = asset.PreviewError
	}
	homework.WatermarkText = s.studentWatermarkText(principal)
	homework.SecurityNotice = studentSecurityNotice()
	homework.DownloadURL = ""
	if homework.FileID != "" && s.studentHasActiveContentGrantForLearningSpace(principal.StudentID, homework.LearningSpaceID, "download") {
		homework.DownloadURL = "/api/student/homework/" + homework.ID + "/download"
	}
	return homework
}

func (s *MemoryStore) studentWatermarkText(principal learning.Principal, generatedAt ...time.Time) string {
	// 可见水印只用于明确归属和生成日期，不展示手机号或追踪号等个人标识。
	at := time.Now()
	if len(generatedAt) > 0 {
		at = generatedAt[0]
	}
	return fmt.Sprintf("%s STARLINE %s", s.studentWatermarkName(principal), at.Format("2006-01-02"))
}

func (s *MemoryStore) studentWatermarkName(principal learning.Principal) string {
	name := strings.TrimSpace(principal.Name)
	if student, ok := s.findStudent(principal.StudentID); ok {
		if strings.TrimSpace(student.Nickname) != "" {
			name = strings.TrimSpace(student.Nickname)
		} else if strings.TrimSpace(student.Name) != "" {
			name = strings.TrimSpace(student.Name)
		}
	}
	if name == "" {
		name = "Starline学员"
	}
	return name
}

func (s *MemoryStore) studentWatermarkStampText(principal learning.Principal, materialID string, generatedAt time.Time) (string, string) {
	name := s.studentWatermarkName(principal)
	digest := sha256.Sum256([]byte(principal.StudentID + "|" + materialID + "|" + generatedAt.Format(time.RFC3339Nano)))
	traceCode := fmt.Sprintf("%X", digest[:])[:10]
	// 页面和下载文件上的可见水印保留“学生姓名 + STARLINE + 生成日期”，
	// 追溯串只写入审计日志，避免长串把平铺水印挤成少数几行。
	stamp := fmt.Sprintf("%s STARLINE %s", name, generatedAt.Format("2006-01-02"))
	return stamp, traceCode
}

func studentSecurityNotice() string {
	return "这份资料仅供你本人学习，已添加专属水印。请不要分享、截图或录屏。"
}

func studentAuditOperator(principal learning.Principal) string {
	return middlewareAuditLabel(principal.Name, principal.UserID)
}

func studentSecurityTarget(principal learning.Principal, req learning.SecurityEventRequest) string {
	target := strings.TrimSpace(req.TargetType)
	if req.TargetID != "" {
		target += ":" + req.TargetID
	}
	if target == "" || target == ":" {
		target = principal.Name
	}
	return target
}

func middlewareAuditLabel(name, id string) string {
	payload, err := json.Marshal(struct {
		Name string `json:"name"`
		ID   string `json:"id"`
	}{Name: strings.TrimSpace(name), ID: strings.TrimSpace(id)})
	if err != nil {
		return strings.TrimSpace(name)
	}
	return "audit:" + base64.RawURLEncoding.EncodeToString(payload)
}

func (s *MemoryStore) learningSpaceEnabled(id string) bool {
	for _, space := range s.learningSpaces {
		if space.ID == id {
			return space.Status == learning.StatusEnabled
		}
	}
	return false
}

func (s *MemoryStore) learningSpaceExists(id string) bool {
	for _, space := range s.learningSpaces {
		if space.ID == id {
			return true
		}
	}
	return false
}

// studentActiveOpenings uses the same grant/access validity rules as course access.
func (s *MemoryStore) studentActiveOpenings(studentID string) []learning.StudentActiveOpening {
	out := make([]learning.StudentActiveOpening, 0)
	seen := make(map[learning.StudentActiveOpening]bool)
	for _, grant := range s.grants {
		if grant.StudentID != studentID || !grantActive(grant) {
			continue
		}
		for _, id := range s.learningSpaceIDsForGrant(grant.ID) {
			space, ok := s.findLearningSpace(id)
			if !ok {
				continue
			}
			subject := subjectEnglishName(space.Subject)
			scope := learning.StudentActiveOpening{Grade: space.Grade, Subject: subject, Level: strings.TrimSpace(space.Level)}
			if !seen[scope] {
				seen[scope] = true
				out = append(out, scope)
			}
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Grade != out[j].Grade {
			return out[i].Grade < out[j].Grade
		}
		if out[i].Subject != out[j].Subject {
			return out[i].Subject < out[j].Subject
		}
		return out[i].Level < out[j].Level
	})
	return out
}
