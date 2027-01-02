package store

import (
	"errors"
	"slices"
	"sort"
	"strings"
	"time"

	"starline/learning-api/internal/domain/learning"

	_ "github.com/go-sql-driver/mysql"
)

func (s *MemoryStore) studentHomeUnlocked(principal learning.Principal) (learning.StudentHome, error) {
	if principal.StudentID == "" {
		return learning.StudentHome{}, errors.New("student account is not bound")
	}
	student, ok := s.findStudent(principal.StudentID)
	if !ok {
		return learning.StudentHome{}, errors.New("student not found")
	}
	if student.AccountStatus == "停用" {
		return learning.StudentHome{}, errors.New("账号已停用，请联系老师或管理员")
	}
	stage := s.studentCourseStage()
	grants := s.trialGrants(principal)
	courses, _ := s.splitStudentCourses(student.ID, stage)
	courseCards := make([]learning.StudentCourseCard, 0, len(courses))
	for _, course := range courses {
		access := s.courseAccessForStudent(student.ID, course)
		courseCards = append(courseCards, learning.StudentCourseCard{
			Course:         course,
			Progress:       s.courseProgress(student.ID, course.ID),
			OpenedAt:       access.OpenedAt,
			AvailableAt:    access.AvailableAt,
			HighlightUntil: access.HighlightUntil,
			IsNew:          access.IsNew,
		})
	}
	materials := s.studentStageMaterials(principal, stage, grants)
	pendingHomework := slices.DeleteFunc(s.pendingHomeworkForPrincipal(principal, grants), func(item learning.Homework) bool {
		rank := s.courseStageRank(item.CourseID, item.LearningSpaceID)
		return rank != 0 && !stage.isCurrent(rank)
	})
	continueCourse := learning.Course{}
	if len(courses) > 0 {
		continueCourse = courses[0]
	}
	if len(pendingHomework) == 0 {
		pendingHomework = []learning.Homework{}
	}
	notices := s.noticesForStudent(student)
	feedback := s.classroomFeedbackForStudent(student.ID)
	subscriptionReminder := s.subscriptionReminder(student.ID)
	trial := s.studentTrialUnlocked(student)
	guardian := learning.Guardian{}
	if principal.GuardianID != "" {
		for _, item := range s.guardians {
			if item.ID == principal.GuardianID {
				guardian = item
				break
			}
		}
	}
	return learning.StudentHome{
		Student:              student,
		Guardian:             guardian,
		Courses:              courseCards,
		ContinueCourse:       continueCourse,
		ContinueProgress:     s.courseProgress(student.ID, continueCourse.ID),
		PendingHomework:      pendingHomework,
		Notices:              notices,
		Materials:            materials,
		TodayTodos:           s.todayTodosForStudent(student, pendingHomework, feedback, subscriptionReminder),
		ClassroomFeedback:    feedback,
		SubscriptionReminder: subscriptionReminder,
		Trial:                trial,
	}, nil
}

// StudentRecommendations 返回本年级尚未开通的学科，每个学科一条。
func (s *MemoryStore) studentRecommendationsUnlocked(principal learning.Principal) ([]learning.StudentPackageRecommendation, error) {
	if principal.StudentID == "" {
		return nil, errors.New("student account is not bound")
	}
	student, ok := s.findStudent(principal.StudentID)
	if !ok {
		return nil, errors.New("student not found")
	}
	if student.AccountStatus == "停用" {
		return nil, errors.New("账号已停用，请联系老师或管理员")
	}

	// 学习空间跨学年复用；以学生年级聚合，不用套餐学年筛掉目录。
	stage := s.studentCourseStage()
	opened := map[string]bool{}
	spaces := map[string][]string{}
	for _, space := range s.learningSpaces {
		if space.Grade != student.Grade || space.Status != learning.StatusEnabled || !stage.isCurrent(spaceStage(space)) {
			continue
		}
		if _, reason := s.subjectAvailability(space.Subject); reason != "" {
			continue
		}
		spaces[space.Subject] = appendUnique(spaces[space.Subject], space.ID)
		for _, code := range []string{"course", "handout", "question"} {
			if s.studentHasActiveContentGrantForLearningSpace(student.ID, space.ID, code) {
				opened[space.Subject] = true
			}
		}
	}
	out := []learning.StudentPackageRecommendation{}
	for subject, ids := range spaces {
		if opened[subject] {
			continue
		}
		item := learning.StudentPackageRecommendation{Subject: subject, Grade: student.Grade, RecommendationReason: "本年级未开通学科"}
		courses, materials, questions, homework := map[string]bool{}, map[string]bool{}, map[string]bool{}, map[string]bool{}
		for _, course := range s.courses {
			if containsString(ids, course.LearningSpaceID) && course.Status == learning.StatusEnabled {
				courses[course.ID] = true
			}
		}
		for _, material := range s.materials {
			if containsString(ids, material.LearningSpaceID) && materialPublished(material.Status) && (material.PublishStatus == "" || material.PublishStatus == "已发布") {
				materials[material.ID] = true
			}
		}
		for _, task := range s.homework {
			if containsString(ids, task.LearningSpaceID) && task.Status == string(learning.StatusEnabled) && (task.PublishStatus == "" || task.PublishStatus == "已发布") {
				homework[task.ID] = true
			}
		}
		for _, question := range s.questionBank {
			if question.Grade == student.Grade && question.Subject == subject && question.Status == string(learning.StatusEnabled) {
				questions[question.ID] = true
			}
		}
		item.CourseCount, item.MaterialCount, item.QuestionCount, item.HomeworkCount = len(courses), len(materials), len(questions), len(homework)
		if item.CourseCount+item.MaterialCount+item.QuestionCount+item.HomeworkCount == 0 {
			continue
		}
		names := []string{}
		for _, user := range s.users {
			teacher := false
			for _, role := range user.Roles {
				if role == learning.RoleTeacher {
					teacher = true
				}
			}
			if teacher && user.AccountStatus == "正常" && overlaps(ids, user.LearningSpaceIDs) {
				names = appendUnique(names, user.Name)
			}
		}
		sort.Strings(names)
		item.TeacherName = strings.Join(names, "、")
		if len(names) > 0 {
			item.TeacherIntro = "教学范围：" + student.Grade + " · " + subject
		}
		out = append(out, item)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Subject < out[j].Subject })
	return out, nil
}

func (s *MemoryStore) recommendationContentForPackage(pkg learning.Package, openedCourseIDs, openedMaterialIDs map[string]bool) ([]string, []string) {
	courses := make([]string, 0)
	materials := make([]string, 0)
	spaceIDs := s.learningSpaceIDsForPackage(pkg.ID)
	contentTypes := s.contentTypesForPackage(pkg.ID)
	if containsString(contentTypes, "course") {
		for _, course := range s.courses {
			if course.Status == learning.StatusEnabled && containsString(spaceIDs, course.LearningSpaceID) && !openedCourseIDs[course.ID] {
				courses = appendUnique(courses, course.Name)
			}
		}
	}
	if containsString(contentTypes, "handout") {
		for _, material := range s.materials {
			if materialPublished(material.Status) && containsString(spaceIDs, material.LearningSpaceID) && !openedMaterialIDs[material.ID] {
				materials = appendUnique(materials, material.Title)
			}
		}
	}
	return courses, materials
}

func containsRecommendationContent(contentTypes []string) bool {
	return containsString(contentTypes, "course") || containsString(contentTypes, "handout")
}

// sameRecommendationTerm 不比较学年，理由同 learningSpaceMatches：
// 学习空间是跨学年复用的目录，学年只属于套餐。
func sameRecommendationTerm(pkg learning.Package, spaces []learningSpace) bool {
	pkgLevel := strings.TrimSpace(pkg.Level)
	if pkgLevel == "" {
		pkgLevel = "S"
	}
	for _, space := range spaces {
		spaceLevel := strings.TrimSpace(space.Level)
		if spaceLevel == "" {
			spaceLevel = "S"
		}
		if space.Grade == pkg.Grade && space.Semester == pkg.Semester && spaceLevel == pkgLevel {
			return true
		}
	}
	return false
}

func overlaps(left, right []string) bool {
	for _, value := range left {
		if containsString(right, value) {
			return true
		}
	}
	return false
}

func recommendationSamples(courses, materials []string) []string {
	samples := append([]string{}, courses...)
	samples = append(samples, materials...)
	if len(samples) > 3 {
		return samples[:3]
	}
	return samples
}

func (s *MemoryStore) todayTodosForStudent(student learning.Student, pendingHomework []learning.Homework, feedback []learning.ClassroomFeedback, subscriptionReminder learning.SubscriptionReminder) []learning.StudentTodo {
	out := make([]learning.StudentTodo, 0)
	for index, item := range pendingHomework {
		if index >= 3 {
			break
		}
		out = append(out, learning.StudentTodo{
			ID:         "todo-homework-" + item.ID,
			Type:       "homework",
			Title:      item.Title,
			Summary:    homeworkTodoSummary(item),
			ActionText: "去完成",
			Path:       "/pages/answer/index?id=" + item.ID,
			Priority:   100 - index,
			Status:     "待完成",
		})
	}
	if class, ok := s.nextScheduleTodoClass(student.ID); ok {
		out = append(out, learning.StudentTodo{
			ID:         "todo-schedule-" + class.ID,
			Type:       "schedule",
			Title:      "下一节课",
			Summary:    class.CourseName + " · " + weekLabelCN(class.DayOfWeek) + " " + class.StartTime + "-" + class.EndTime + " · " + class.TeacherName,
			ActionText: "看课表",
			Path:       "/pages/schedule/index",
			Priority:   80,
			Status:     class.Status,
		})
	}
	if len(feedback) > 0 {
		item := feedback[0]
		out = append(out, learning.StudentTodo{
			ID:         "todo-feedback-" + item.ID,
			Type:       "feedback",
			Title:      "查看课堂反馈",
			Summary:    item.CourseName + " · " + item.Performance,
			ActionText: "查看反馈",
			Path:       "/pages/result/index?id=" + item.RelatedSubmissionID,
			Priority:   70,
			Status:     "待查看",
		})
	}
	if !subscriptionReminder.Enabled {
		out = append(out, learning.StudentTodo{
			ID:         "todo-subscribe-learning",
			Type:       "subscribe",
			Title:      subscriptionReminder.Title,
			Summary:    subscriptionReminder.Summary,
			ActionText: subscriptionReminder.ActionText,
			Priority:   50,
			Status:     subscriptionTodoStatus(subscriptionReminder),
		})
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Priority > out[j].Priority })
	return out
}

func subscriptionTodoStatus(reminder learning.SubscriptionReminder) string {
	if reminder.TemplateConfigured {
		return "建议开启"
	}
	return "开通中"
}

func homeworkTodoSummary(item learning.Homework) string {
	parts := []string{item.Course}
	if item.Deadline != "" {
		parts = append(parts, "截止 "+item.Deadline)
	}
	if item.QuestionNum > 0 {
		parts = append(parts, itoa(item.QuestionNum)+" 道题")
	}
	out := make([]string, 0, len(parts))
	for _, part := range parts {
		if strings.TrimSpace(part) != "" {
			out = append(out, part)
		}
	}
	return strings.Join(out, " · ")
}

func (s *MemoryStore) nextScheduleTodoClass(studentID string) (learning.ScheduleClass, bool) {
	for _, item := range s.scheduleClasses {
		// 与学生课表同一道闸门：待审核的课不能从「下一节课」待办漏出去。
		if !scheduleVisibleToStudent(item) {
			continue
		}
		for _, student := range item.Students {
			if student.ID == studentID {
				return item, true
			}
		}
	}
	return learning.ScheduleClass{}, false
}

func (s *MemoryStore) classroomFeedbackForStudent(studentID string) []learning.ClassroomFeedback {
	out := make([]learning.ClassroomFeedback, 0)
	for _, submission := range s.submissions {
		if submission.StudentID != studentID || submission.Status != "已批改" {
			continue
		}
		homework, ok := s.findHomework(submission.HomeworkID)
		if !ok {
			continue
		}
		out = append(out, learning.ClassroomFeedback{
			ID:                  "feedback-" + submission.ID,
			CourseName:          homework.Course,
			LessonTitle:         homework.Title,
			TeacherName:         homework.OwnerTeacherName,
			Performance:         performanceForScore(submission.FinalScore),
			Focus:               strings.TrimSpace(submission.TeacherComment),
			NextStep:            nextStepForFeedback(submission.FinalScore, homework.Title),
			Score:               submission.FinalScore,
			CreatedAt:           submission.CreatedAt,
			RelatedSubmissionID: submission.ID,
		})
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].CreatedAt > out[j].CreatedAt })
	if len(out) > 3 {
		return out[:3]
	}
	return out
}

func (s *MemoryStore) subscriptionReminder(studentID string) learning.SubscriptionReminder {
	templateIDs := compactStrings(s.miniProgramSubscribeTemplateIDs)
	configured := len(templateIDs) > 0
	enabled := false
	if pref, ok := s.subscriptionPreferences[studentID]; ok && pref.Enabled {
		enabled = true
	}
	summary := "开启后可接收上课、作业和批改完成提醒。"
	actionText := "开启提醒"
	if !configured {
		summary = "提醒服务开通中，可先在通知消息查看学习安排。"
		actionText = "查看通知"
	}
	if enabled {
		summary = "已开启学习提醒，上课、作业和批改结果会及时通知你。"
		actionText = "已开启"
	}
	return learning.SubscriptionReminder{
		Enabled:            enabled,
		TemplateConfigured: configured,
		TemplateIDs:        templateIDs,
		Title:              "学习提醒",
		Summary:            summary,
		ActionText:         actionText,
	}
}

func compactStrings(values []string) []string {
	out := make([]string, 0, len(values))
	for _, value := range values {
		value = strings.TrimSpace(value)
		if value != "" {
			out = append(out, value)
		}
	}
	return out
}

func (s *MemoryStore) confirmStudentSubscriptionUnlocked(operator string, principal learning.Principal, req learning.StudentSubscriptionRequest) (learning.SubscriptionReminder, error) {
	if s.db != nil {
		return persistentMutation(s, func(work *MemoryStore) (learning.SubscriptionReminder, error) {
			return work.confirmStudentSubscriptionUnlocked(operator, principal, req)
		})
	}
	if principal.StudentID == "" {
		return learning.SubscriptionReminder{}, errors.New("student account is not bound")
	}
	student, ok := s.findStudent(principal.StudentID)
	if !ok {
		return learning.SubscriptionReminder{}, errors.New("学生不存在")
	}
	configuredIDs := compactStrings(s.miniProgramSubscribeTemplateIDs)
	if len(configuredIDs) == 0 {
		return learning.SubscriptionReminder{}, errors.New("学习提醒服务正在开通，请先查看通知消息")
	}
	acceptedIDs := compactStrings(req.TemplateIDs)
	if len(acceptedIDs) == 0 {
		return learning.SubscriptionReminder{}, errors.New("请先允许学习提醒")
	}
	configuredSet := map[string]bool{}
	for _, id := range configuredIDs {
		configuredSet[id] = true
	}
	for _, id := range acceptedIDs {
		if !configuredSet[id] {
			return learning.SubscriptionReminder{}, errors.New("订阅模板不匹配，请重新进入页面后再试")
		}
	}
	preference := learning.StudentSubscriptionPreference{
		StudentID:   student.ID,
		Enabled:     true,
		TemplateIDs: acceptedIDs,
		UpdatedAt:   time.Now().Format("2006-01-02 15:04:05"),
	}
	s.subscriptionPreferences[student.ID] = preference
	s.prependLog(operator, "开启小程序订阅消息", student.Name)
	return s.subscriptionReminder(student.ID), nil
}

func performanceForScore(score int) string {
	if score >= 90 {
		return "本次掌握扎实，表达和准确率表现稳定。"
	}
	if score >= 75 {
		return "本次完成情况良好，部分细节还需要巩固。"
	}
	return "本次基础点还需要加强，建议按老师反馈完成订正。"
}

func nextStepForFeedback(score int, title string) string {
	if score >= 90 {
		return "保持当前节奏，复盘 " + title + " 中的关键方法。"
	}
	if score >= 75 {
		return "订正易错点，再完成一次同类题巩固。"
	}
	return "先回看本节重点，再请老师确认订正情况。"
}

// StudentStudy 返回学习页聚合数据：可学课程（带真实进度）与资料。
func (s *MemoryStore) studentStudyUnlocked(principal learning.Principal) (learning.StudentStudyBoard, error) {
	if principal.StudentID == "" {
		return learning.StudentStudyBoard{}, errors.New("student account is not bound")
	}
	student, ok := s.findStudent(principal.StudentID)
	if !ok {
		return learning.StudentStudyBoard{}, errors.New("student not found")
	}
	if student.AccountStatus == "停用" {
		return learning.StudentStudyBoard{}, errors.New("账号已停用，请联系老师或管理员")
	}
	stage := s.studentCourseStage()
	grants := s.trialGrants(principal)
	courses, history := s.splitStudentCourses(student.ID, stage)
	return learning.StudentStudyBoard{
		Student:        student,
		Courses:        s.studyCourseCards(student.ID, courses),
		HistoryCourses: s.studyCourseCards(student.ID, history),
		TrialCourses:   s.trialCourseCards(principal, grants),
		Materials:      s.studentStageMaterials(principal, stage, grants),
		Trial:          s.studentTrialUnlocked(student),
		Subjects:       s.studentSubjectCards(student, stage, courses),
	}, nil
}

func (s *MemoryStore) studyCourseCards(studentID string, courses []learning.Course) []learning.StudentCourseCard {
	cards := make([]learning.StudentCourseCard, 0, len(courses))
	for _, course := range courses {
		access := s.courseAccessForStudent(studentID, course)
		display := course
		display.Grade = gradeEnglishName(course.Grade)
		cards = append(cards, learning.StudentCourseCard{
			Course:         display,
			DisplayName:    s.catalogDisplayNameForCourse(course),
			Progress:       s.courseProgress(studentID, course.ID),
			OpenedAt:       access.OpenedAt,
			AvailableAt:    access.AvailableAt,
			HighlightUntil: access.HighlightUntil,
			IsNew:          access.IsNew,
		})
	}
	return cards
}

func (s *MemoryStore) studentStageMaterials(principal learning.Principal, stage studentCourseStage, grants trialScope) []learning.Material {
	visible := s.addTrialMaterials(principal, grants, s.studentMaterialsForPrincipal(principal), "")
	materials := slices.DeleteFunc(visible, func(item learning.Material) bool {
		rank := s.courseStageRank(item.CourseID, item.LearningSpaceID)
		return rank != 0 && !stage.isCurrent(rank)
	})
	if len(materials) == 0 {
		return []learning.Material{}
	}
	return materials
}

// StudentTasks 返回任务列表，studentStatus 由提交记录派生（已完成/待完成）。
func (s *MemoryStore) studentTasksUnlocked(principal learning.Principal) ([]learning.StudentTask, error) {
	if principal.StudentID == "" {
		return nil, errors.New("student account is not bound")
	}
	homework := s.addTrialHomework(principal, s.trialGrants(principal), s.studentHomeworkForPrincipal(principal), "")
	tasks := make([]learning.StudentTask, 0, len(homework))
	for _, item := range homework {
		task := learning.StudentTask{Homework: item, StudentStatus: "待完成"}
		if sub, ok := s.latestSubmission(principal.StudentID, item.ID); ok {
			if sub.Status == "待批改" {
				task.StudentStatus = "批改中"
			} else {
				task.StudentStatus = "已完成"
			}
			task.Score = sub.Score
			task.SubmissionID = sub.ID
		}
		tasks = append(tasks, task)
	}
	return tasks, nil
}

func (s *MemoryStore) pendingHomeworkForStudent(studentID string) []learning.Homework {
	homework := s.homeworkForStudent(studentID)
	out := make([]learning.Homework, 0, len(homework))
	for _, item := range homework {
		if _, ok := s.latestSubmission(studentID, item.ID); ok {
			continue
		}
		out = append(out, item)
	}
	return out
}

func (s *MemoryStore) pendingHomeworkForPrincipal(principal learning.Principal, grants trialScope) []learning.Homework {
	homework := s.addTrialHomework(principal, grants, s.studentHomeworkForPrincipal(principal), "")
	out := make([]learning.Homework, 0, len(homework))
	for _, item := range homework {
		if _, ok := s.latestSubmission(principal.StudentID, item.ID); ok {
			continue
		}
		out = append(out, item)
	}
	// 待办按课程目录逐课节推进：同一课程只暴露最先未完成的课节，
	// 避免学生完成 1.1.1 后直接跳到更后面的练习。一个课节可以有多份练习，
	// 这些练习仍全部保留；当该课节全部提交后，下一次请求自然推进到下一课节。
	return s.firstPendingLessonPerCourse(out)
}

func (s *MemoryStore) firstPendingLessonPerCourse(items []learning.Homework) []learning.Homework {
	if len(items) < 2 {
		return items
	}
	type lessonKey struct{ courseID, lessonID string }
	ranks := make(map[lessonKey]int)
	best := make(map[string]int)
	for _, item := range items {
		key := lessonKey{item.CourseID, item.LessonID}
		if _, ok := ranks[key]; ok {
			continue
		}
		rank := item.SortOrder
		if rank == 0 {
			rank = 1 << 30
		}
		for _, course := range s.courses {
			if course.ID != item.CourseID {
				continue
			}
			for index, node := range course.Curriculum {
				if curriculumLeaf(course.Curriculum, node.ID) && node.ID == item.LessonID {
					rank = index + 1
					break
				}
			}
			break
		}
		ranks[key] = rank
		if current, ok := best[item.CourseID]; !ok || rank < current {
			best[item.CourseID] = rank
		}
	}
	out := make([]learning.Homework, 0, len(items))
	for _, item := range items {
		if ranks[lessonKey{item.CourseID, item.LessonID}] == best[item.CourseID] {
			out = append(out, item)
		}
	}
	return out
}

// courseProgress 复用学习地图站点，计算某课程对当前学生的真实完成度。
func (s *MemoryStore) courseProgress(studentID, courseID string) int {
	if studentID == "" || courseID == "" {
		return 0
	}
	materials := make([]learning.Material, 0)
	for _, material := range s.materialsForStudent(studentID) {
		if material.CourseID == courseID {
			materials = append(materials, material)
		}
	}
	homework := make([]learning.Homework, 0)
	for _, item := range s.homeworkForStudent(studentID) {
		if item.CourseID == courseID {
			homework = append(homework, item)
		}
	}
	return stationProgress(s.buildStations(studentID, materials, homework))
}

// latestSubmission 返回某学生对某小挑战最近一次提交。
func (s *MemoryStore) latestSubmission(studentID, homeworkID string) (learning.Submission, bool) {
	var latest learning.Submission
	found := false
	for _, sub := range s.submissions {
		if sub.StudentID != studentID || sub.HomeworkID != homeworkID {
			continue
		}
		if !found || sub.CreatedAt > latest.CreatedAt {
			latest = sub
			found = true
		}
	}
	return latest, found
}
