package store

import (
	"strings"
	"testing"

	"starline/learning-api/internal/domain/learning"
)

func TestInactiveSubjectBlocksNewUseAndPreservesExistingContent(t *testing.T) {
	for _, tc := range []struct {
		label   string
		subject string
		meta    learning.SubjectMetadata
		reason  string
	}{
		{label: "missing", subject: "政治", reason: "学科不存在"},
		{label: "disabled alias", subject: "History", meta: learning.SubjectMetadata{ID: "history", Name: "历史", Status: "停用"}, reason: "学科已停用"},
	} {
		t.Run(tc.label, func(t *testing.T) {
			s := NewMemoryStoreWithOptions(Options{SeedDemoData: false})
			// Use an empty calendar so the recommendation fixture is valid every day.
			delete(s.settings, "academicCalendar")
			s.subjects = nil
			if tc.meta.ID != "" {
				s.subjects = append(s.subjects, tc.meta)
			}
			admin := learning.Principal{UserID: "admin", Roles: []learning.Role{learning.RoleSuperAdmin}}
			student := learning.Student{ID: "subject-student", Grade: "五年级", AccountStatus: "正常"}
			s.students = []learning.Student{student}
			space := learningSpace{ID: "legacy-subject-space", Grade: student.Grade, Subject: tc.subject, Semester: "S1", Phase: "Q1", Level: "S", Status: learning.StatusEnabled}
			otherSpace := space
			otherSpace.ID, otherSpace.Level = "legacy-subject-other-level", "S+"
			s.learningSpaces = []learningSpace{space, otherSpace}
			nodes := familyTestCurriculum("legacy-subject")
			s.courseFamilies = []learning.CourseFamily{{ID: "legacy-family", Name: "历史系列", Grade: space.Grade, Subject: space.Subject, Semester: space.Semester, Phase: space.Phase, Curriculum: nodes}}
			oldCourse := learning.Course{ID: "legacy-course", Name: "历史课程", FamilyID: "legacy-family", Grade: space.Grade, Subject: space.Subject, LearningSpaceID: space.ID, Curriculum: nodes, Status: learning.StatusEnabled}
			s.courses = []learning.Course{oldCourse}
			s.questionBank = []learning.QuestionBankItem{{ID: "legacy-question", Grade: space.Grade, Semester: space.Semester, Subject: space.Subject, Stem: "历史题干", Type: "text", Status: "启用"}}
			s.teachingPlans = []learning.TeachingPlan{{ID: "legacy-plan", Grade: space.Grade, Subject: space.Subject, Title: "历史教案"}}

			for _, item := range s.LearningSpaces() {
				if item.SubjectActive || item.Selectable || item.Status != learning.StatusEnabled {
					t.Fatalf("legacy space must remain visible and enabled without being selectable: %+v", item)
				}
			}
			courseRequest := learning.CourseUpsertRequest{Name: "新增课程", LearningSpaceID: space.ID, Curriculum: nodes}
			if _, err := s.CreateCourse("管理员", admin, courseRequest); err == nil {
				t.Error("accepted new course")
			}
			if _, err := s.CopyCourse("管理员", admin, oldCourse.ID, learning.CourseCopyRequest{LearningSpaceID: space.ID}); err == nil {
				t.Error("accepted course copy into inactive scope")
			}
			if _, err := s.CreateCourseFamily("管理员", admin, learning.CourseFamilyCreateRequest{Name: "新增系列", LearningSpaceIDs: []string{space.ID}, Curriculum: nodes}); err == nil {
				t.Error("accepted new course family")
			}
			if _, err := s.AddCourseFamilyCourse("管理员", admin, "legacy-family", learning.CourseFamilyAddCourseRequest{LearningSpaceID: otherSpace.ID}); err == nil {
				t.Error("accepted new course family level")
			}
			if _, err := s.UpdateCourseFamily("管理员", admin, "legacy-family", learning.CourseFamilyUpdateRequest{Name: "修改历史目录", Curriculum: nodes}); err != nil {
				t.Errorf("rejected historical family edit: %v", err)
			}

			question := learning.QuestionBankUpsertRequest{Grade: space.Grade, Semester: space.Semester, Subject: space.Subject, Stem: "编辑历史题目", Type: "text"}
			if _, err := s.CreateQuestion("管理员", admin, question); err == nil || !strings.Contains(err.Error(), tc.reason) {
				t.Errorf("new question error = %v", err)
			}
			if _, err := s.UpdateQuestion("管理员", admin, "legacy-question", question); err != nil {
				t.Errorf("rejected historical question edit: %v", err)
			}
			question.Semester = "S2"
			if _, err := s.UpdateQuestion("管理员", admin, "legacy-question", question); err == nil || !strings.Contains(err.Error(), tc.reason) {
				t.Errorf("question scope change error = %v", err)
			}

			planReq := learning.TeachingPlanUploadRequest{Grade: space.Grade, Subject: space.Subject}
			if _, err := s.CreateTeachingPlan("管理员", admin, planReq); err == nil || !strings.Contains(err.Error(), tc.reason) {
				t.Errorf("new plan error = %v", err)
			}
			plans := s.TeachingPlans(admin)
			if plans.CanUpload || len(plans.UploadScopes) != 1 || plans.UploadScopes[0].SubjectActive || len(plans.Plans) != 1 {
				t.Errorf("historical plan visibility or upload scope changed incorrectly: %+v", plans)
			}
			studentPrincipal := learning.Principal{StudentID: student.ID}
			if recommendations, err := s.StudentRecommendations(studentPrincipal); err != nil || len(recommendations) != 0 {
				t.Errorf("inactive subject recommended: %+v, %v", recommendations, err)
			}

			s.subjects = []learning.SubjectMetadata{{ID: "restored-subject", Name: tc.subject, Status: "启用"}}
			for _, item := range s.LearningSpaces() {
				if !item.SubjectActive || !item.Selectable {
					t.Errorf("re-enabled subject did not restore eligible space: %+v", item)
				}
			}
			if recommendations, err := s.StudentRecommendations(studentPrincipal); err != nil || len(recommendations) != 1 {
				t.Errorf("re-enabled subject recommendations: %+v, %v", recommendations, err)
			}
		})
	}
}
