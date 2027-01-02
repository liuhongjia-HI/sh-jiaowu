package store

import (
	"strings"
	"testing"

	"starline/learning-api/internal/domain/learning"
)

func trialLearningFamily(t *testing.T) (*MemoryStore, learning.Principal, learning.Principal) {
	t.Helper()
	s := NewMemoryStore()
	useS1Q1Calendar(t, s)
	s.grants, s.spaceAccess = nil, nil
	p, err := s.PrincipalByUserID("user-student-001")
	if err != nil {
		t.Fatal(err)
	}
	parent := func(id string) learning.Principal {
		g := learning.Guardian{ID: id, OpenID: "openid-" + id, AccountStatus: "正常"}
		s.guardians = append(s.guardians, g)
		s.guardianStudents = append(s.guardianStudents, learning.GuardianStudent{GuardianID: id, StudentID: p.StudentID, Status: learning.GuardianStudentActive})
		v := p
		v.AuthMethod, v.GuardianID, v.CustomerID = "wechat", id, s.wechatCustomerID(g.OpenID)
		return v
	}
	mother, father := parent("mother"), parent("father")
	// S 班仍提供首节体验，H 班只授权第二节。复制出的其他课程共用目录和学习空间。
	space := learningSpace{ID: "space-trial-h", Grade: "五年级", Subject: "英文", Semester: "S1", Phase: "Q1", Level: "H", Status: learning.StatusEnabled}
	s.learningSpaces = append(s.learningSpaces, space)
	course := learning.Course{ID: "trial-h", Grade: space.Grade, Subject: space.Subject, LearningSpaceID: space.ID, Name: "英文 H", Status: learning.StatusEnabled, Curriculum: []learning.CurriculumNode{
		{ID: "one", Type: learning.CurriculumLesson, Name: "第一节", SortOrder: 1},
		{ID: "two", Type: learning.CurriculumLesson, Name: "第二节", SortOrder: 2},
	}}
	other := course
	other.ID = "trial-copy"
	s.courses = append(s.courses, course, other)
	s.trialLessons = []learning.TrialLesson{{CustomerID: mother.CustomerID, GuardianID: mother.GuardianID, StudentID: mother.StudentID, CourseID: course.ID, LessonID: "two", GrantID: "version-1"}}
	s.materials = append(s.materials,
		learning.Material{ID: "first", CourseID: course.ID, LearningSpaceID: space.ID, LessonID: "one", Status: learning.StatusEnabled},
		learning.Material{ID: "copy", CourseID: other.ID, LearningSpaceID: space.ID, LessonID: "two", Status: learning.StatusEnabled},
		learning.Material{ID: "legacy", LearningSpaceID: space.ID, LessonID: "two", Status: learning.StatusEnabled},
		learning.Material{ID: "draft", CourseID: course.ID, LearningSpaceID: space.ID, LessonID: "two", Status: learning.StatusEnabled, PublishStatus: "草稿"},
	)
	h := learning.Homework{ID: "trial-hw", Title: "阅读理解", PackageName: "英文题", CourseID: course.ID, Course: course.Name, LearningSpaceID: space.ID, LessonID: "two", Status: string(learning.StatusEnabled), FileID: "hw-file", AllowDownload: true,
		Questions: []learning.Question{{ID: "a", Type: "single", Answer: "A"}, {ID: "b", Type: "text"}}}
	duplicate, draft := h, h
	duplicate.ID, duplicate.CourseID = "copy-hw", other.ID
	draft.ID, draft.PublishStatus = "draft-hw", "草稿"
	s.homework = append(s.homework, h, duplicate, draft)
	return s, mother, father
}

func TestTrialLearningOnlyGrantedLesson(t *testing.T) {
	s, mother, father := trialLearningFamily(t)
	board, err := s.StudentStudy(mother)
	if err != nil || len(board.TrialCourses) != 1 {
		t.Fatalf("trial cards = %+v, err = %v", board.TrialCourses, err)
	}
	card := board.TrialCourses[0]
	if card.TrialLevel != "H" || card.TrialSemester != "S1" || card.TrialPhase != "Q1" ||
		card.TrialLessonCount != 1 || card.ID != "trial-h" || card.HomeworkNum != 1 || card.MaterialNum != 0 {
		t.Fatalf("trial card = %+v", card)
	}
	d, err := s.StudentCourseDetail(mother, "trial-h")
	if err != nil || len(d.TrialLessonIDs) != 1 || d.TrialLessonIDs[0] != "two" || len(d.Materials) != 0 ||
		len(d.Homework) != 1 || d.Homework[0].ID != "trial-hw" || !strings.HasSuffix(d.Homework[0].DownloadURL, "?trialGrant=version-1") {
		t.Fatalf("homework only detail = %+v, err = %v", d, err)
	}
	if len(d.Stations) != 1 || d.Stations[0].MaterialID != "" || d.Stations[0].Status != "未开通" {
		t.Fatalf("first handout should remain locked, got %+v", d.Stations)
	}
	for _, id := range []string{"first", "copy", "legacy", "draft"} {
		if _, err := s.StudentMaterial(mother, id); err == nil {
			t.Fatalf("unexpected access to %s", id)
		}
	}
	for _, id := range []string{"copy-hw", "draft-hw"} {
		if _, err := s.StudentHomework(mother, id); err == nil {
			t.Fatalf("unexpected access to %s", id)
		}
	}
	nonWechat, sibling := mother, mother
	nonWechat.AuthMethod = "password"
	sibling.StudentID = "stu-002"
	s.guardianStudents = append(s.guardianStudents, learning.GuardianStudent{GuardianID: mother.GuardianID, StudentID: sibling.StudentID, Status: learning.GuardianStudentActive})
	for _, other := range []learning.Principal{father, nonWechat, sibling} {
		if _, err := s.StudentCourseDetail(other, "trial-h"); err == nil {
			t.Fatal("wrong identity obtained course")
		}
		if _, err := s.StudentHomework(other, "trial-hw"); err == nil {
			t.Fatal("wrong identity obtained homework")
		}
	}
	if _, err := s.StudentMaterial(mother, "mat-g05-english-s1-q1"); err != nil {
		t.Fatalf("free S preview must remain available: %v", err)
	}
}

func TestTrialLearningLiveContentAndRevocation(t *testing.T) {
	s, p, _ := trialLearningFamily(t)
	s.learningSpaces[len(s.learningSpaces)-1].Phase = "Q2"
	s.materials = append(s.materials, learning.Material{ID: "new", CourseID: "trial-h", LearningSpaceID: "space-trial-h", LessonID: "two", Status: learning.StatusEnabled, FileID: "new-file", AllowDownload: true})
	s.fileAssets["new-file"] = learning.FileAsset{ID: "new-file", PreviewStatus: "可预览", PreviewPath: "new.pdf"}
	board, err := s.StudentStudy(p)
	if err != nil || len(board.TrialCourses) != 1 || board.TrialCourses[0].MaterialNum != 1 {
		t.Fatalf("cross-term trial = %+v, err = %v", board.TrialCourses, err)
	}
	m, err := s.StudentMaterial(p, "new")
	if err != nil || !strings.HasSuffix(m.DownloadURL, "?trialGrant=version-1") || !strings.HasSuffix(m.PreviewURL, "?trialGrant=version-1") {
		t.Fatalf("links = %+v, err = %v", m, err)
	}
	if file, err := s.StudentMaterialPreviewFile(p, m.ID); err != nil || file.WatermarkStampText == "" {
		t.Fatalf("watermark missing: %v", err)
	}
	s.materials[len(s.materials)-1].AllowDownload = false
	if m, err := s.StudentMaterial(p, "new"); err != nil || m.DownloadURL != "" || m.PreviewURL == "" {
		t.Fatalf("download switch ignored: %+v, %v", m, err)
	}
	s.trialLessons = nil
	if _, err := s.StudentMaterialPreviewFile(p, "new"); err == nil {
		t.Fatal("granted preview survived revocation")
	}
}

func TestTrialLearningReviewAndRetry(t *testing.T) {
	s, p, father := trialLearningFamily(t)
	req := learning.SubmissionRequest{HomeworkID: "trial-hw", RequestID: "trial-request", Answers: []learning.SubmissionAnswer{{QuestionID: "a", Choice: "A"}, {QuestionID: "b", Text: "回答"}}}
	sub, err := s.CreateSubmission("学生", p, req)
	if err != nil || sub.Status != "待批改" || sub.ObjectiveScore != 50 {
		t.Fatalf("submission = %+v, err = %v", sub, err)
	}
	if retry, err := s.CreateSubmission("学生", p, req); err != nil || retry.ID != sub.ID {
		t.Fatalf("retry = %+v, err = %v", retry, err)
	}
	board, err := s.StudentStudy(p)
	if err != nil || len(board.TrialCourses) != 1 || board.TrialCourses[0].Progress != 100 {
		t.Fatalf("progress = %+v, err = %v", board.TrialCourses, err)
	}
	if detail, err := s.StudentCourseDetail(p, "trial-h"); err != nil || detail.Progress != 100 {
		t.Fatalf("detail progress = %d, err = %v", detail.Progress, err)
	}
	if growth, err := s.StudentGrowth(p); err != nil || !learningRecordContains(growth, "growth-"+sub.ID) {
		t.Fatalf("submission missing from growth: %v", err)
	}
	teacher := learning.Principal{UserID: "teacher-h", Roles: []learning.Role{learning.RoleTeacher}, LearningSpaceIDs: []string{"space-trial-h"}, CanReview: true}
	reviews := s.Reviews(teacher)
	if len(reviews) == 0 || reviews[0].SubmissionID != sub.ID {
		t.Fatalf("missing review: %+v", reviews)
	}
	s.trialLessons = nil
	if _, err := s.CreateSubmission("学生", p, req); err == nil {
		t.Fatal("idempotent replay after revocation must fail")
	}
	graded, err := s.CompleteReview("老师", teacher, reviews[0].ID, learning.ReviewCompleteRequest{Score: 88, TeacherComment: "思路清楚", FinalStatus: "已批改"})
	if err != nil || graded.ID != sub.ID || graded.FinalScore != 88 {
		t.Fatalf("review = %+v, err = %v", graded, err)
	}
	for _, parent := range []learning.Principal{p, father} {
		if growth, err := s.StudentGrowth(parent); err != nil || !learningRecordContains(growth, "growth-"+sub.ID) {
			t.Fatalf("history missing after revocation: %v", err)
		}
		if _, err := s.StudentHomework(parent, req.HomeworkID); err == nil {
			t.Fatal("score history must not unlock homework")
		}
	}
	if history, err := s.StudentSubmission(father, sub.ID); err != nil || history.FinalScore != 88 || history.TeacherComment != "思路清楚" {
		t.Fatalf("same-student result = %+v, err = %v", history, err)
	}
	father.StudentID = "stu-002"
	if _, err := s.StudentSubmission(father, sub.ID); err == nil {
		t.Fatal("result exposed to another student")
	}
}

func TestTrialLearningRegularAccessPriority(t *testing.T) {
	s, p, _ := trialLearningFamily(t)
	// 用已有 S 班的第二节，依次验证单独预览、开通正式下载和撤销定向授权。
	const courseID = "course-g05-english-s1-q1"
	const spaceID = "space-g05-english-s1-q1"
	for i := range s.courses {
		c := &s.courses[i]
		if c.ID == courseID {
			c.Curriculum = append(c.Curriculum, learning.CurriculumNode{ID: "two", ParentID: courseID + "-chapter-1", Type: learning.CurriculumLesson, Name: "第二节", SortOrder: 2})
		}
	}
	s.trialLessons[0].CourseID = courseID
	s.materials = append(s.materials, learning.Material{ID: "overlap", CourseID: courseID, LearningSpaceID: spaceID, LessonID: "two", TagCode: "HD", Status: learning.StatusEnabled, FileID: "overlap-file", AllowDownload: true})
	open := func(code string) {
		t.Helper()
		_, err := s.CreateDirectGrant("测试", learning.DirectGrantCreateRequest{StudentID: p.StudentID, LearningSpaceIDs: []string{spaceID}, ContentTypeCodes: []string{code}, StartsAt: "2020-01-01", EndsAt: "2099-12-31"})
		if err != nil {
			t.Fatal(err)
		}
	}
	open("handout")
	m, err := s.StudentMaterial(p, "overlap")
	if err != nil || strings.Contains(m.PreviewURL, "trialGrant") || !strings.HasSuffix(m.DownloadURL, "?trialGrant=version-1") {
		t.Fatalf("regular preview + trial download = %+v, err = %v", m, err)
	}
	open("course")
	checkFormal := func() {
		t.Helper()
		d, err := s.StudentCourseDetail(p, courseID)
		if err != nil {
			t.Fatal(err)
		}
		count := 0
		for _, m := range d.Materials {
			if m.ID == "overlap" {
				count++
				if m.DownloadURL != "/api/student/materials/overlap/download" || m.PreviewURL != "/api/student/materials/overlap/preview" {
					t.Fatalf("expected regular access: %+v", m)
				}
			}
		}
		if count != 1 {
			t.Fatalf("expected one material, got %d", count)
		}
	}
	checkFormal()
	s.trialLessons = nil
	checkFormal()
}
