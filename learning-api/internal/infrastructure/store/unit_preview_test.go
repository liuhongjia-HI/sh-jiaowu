package store

import (
	"encoding/json"
	"testing"
	"time"

	"starline/learning-api/internal/domain/learning"
)

func TestUnitHandoutPreview(t *testing.T) {
	for _, tc := range []struct{ grade, level string }{{"四年级", "S"}, {"六年级", "S+"}, {"八年级", "H"}} {
		t.Run(tc.grade+tc.level, func(t *testing.T) {
			s := NewMemoryStore()
			p, err := s.PrincipalByUserID("user-student-001")
			if err != nil {
				t.Fatal(err)
			}
			for i := range s.students {
				if s.students[i].ID == p.StudentID {
					s.students[i].Grade = tc.grade
					s.students[i].EnrollmentGrade = tc.grade
				}
			}
			now := time.Now().In(studentCalendarZone)
			date := func(days int) string { return now.AddDate(0, 0, days).Format(time.DateOnly) }
			raw, err := json.Marshal([]academicCalendarTerm{{Semester: "S1", AcademicYear: currentAcademicYear(), StartDate: date(-30), MidtermDate: date(-1), EndDate: date(30)}})
			if err != nil {
				t.Fatal(err)
			}
			s.settings["academicCalendar"] = string(raw)
			s.grants, s.spaceAccess = nil, nil
			space := learningSpace{ID: "target", Grade: tc.grade, Subject: "英文", Semester: "S1", Phase: "Q2", Level: tc.level, Status: learning.StatusEnabled}
			s.learningSpaces = []learningSpace{space}
			course := learning.Course{ID: "english", Name: "English", Grade: tc.grade, Subject: "英文", LearningSpaceID: space.ID, Status: learning.StatusEnabled, Curriculum: []learning.CurriculumNode{
				{ID: "later", Name: "Grammar", Type: learning.CurriculumUnit, SortOrder: 2},
				{ID: "first", Name: "Reading", Type: learning.CurriculumUnit, SortOrder: 1},
			}}
			s.courses = []learning.Course{course}
			first := learning.Material{ID: "one", LearningSpaceID: space.ID, CourseID: course.ID, LessonID: "first", FileID: "file", Status: learning.StatusEnabled, PublishStatus: "已发布", TagCode: "HD", AllowDownload: true, DownloadURL: "stale"}
			second, later, draft, other, wrong, hidden := first, first, first, first, first, first
			second.ID, second.TagCode = "two", ""
			later.ID, later.LessonID = "later", "later"
			draft.ID, draft.PublishStatus = "draft", "草稿"
			other.ID, other.CourseID, other.LearningSpaceID = "other", "Eng", "other"
			wrong.ID, wrong.LearningSpaceID = "wrong", "other"
			hidden.ID, hidden.TagCode = "hidden", "internal"
			s.materials = []learning.Material{first, second, later, draft, other, wrong, hidden}
			s.fileAssets["file"] = learning.FileAsset{ID: "file", PreviewStatus: "可预览", PreviewPath: "preview.pdf"}
			s.homework = []learning.Homework{{ID: "exercise", CourseID: course.ID, LearningSpaceID: space.ID, LessonID: "first", Status: "启用"}}
			board, err := s.StudentStudy(p)
			if err != nil {
				t.Fatal(err)
			}
			found := false
			for _, card := range board.Subjects {
				if card.Subject == "英文" {
					found = card.AccessState == "preview" && card.CanOpen && card.EntryCourseID == course.ID && card.MaterialNum == 2 && card.HomeworkNum == 0
				}
			}
			if !found {
				t.Fatal("missing first Unit preview or incorrect counts")
			}
			detail, err := s.StudentCourseDetail(p, course.ID)
			if err != nil || len(detail.Materials) != 2 || len(detail.Homework) != 0 {
				t.Fatalf("detail: materials=%d homework=%d err=%v", len(detail.Materials), len(detail.Homework), err)
			}
			for _, id := range []string{"one", "two"} {
				m, err := s.StudentMaterial(p, id)
				if err != nil || m.DownloadURL != "" || m.PreviewURL == "" {
					t.Fatalf("invalid preview for %s: %v", id, err)
				}
				if asset, err := s.StudentMaterialPreviewFile(p, id); err != nil || asset.WatermarkStampText == "" {
					t.Fatalf("missing watermarked preview: %v", err)
				}
			}
			for _, id := range []string{"later", "draft", "other", "wrong", "hidden"} {
				if _, err := s.StudentMaterialPreviewFile(p, id); err == nil {
					t.Fatalf("unexpected access to %s", id)
				}
			}
			if _, err := s.StudentHomework(p, "exercise"); err == nil {
				t.Fatal("exercise exposed")
			}
			s.packageSpaces = []packageSpace{{PackageID: "past", LearningSpaceID: space.ID}}
			s.grants = []packageGrant{{ID: "expired", PackageID: "past", StudentID: p.StudentID, Status: "active", StartsAt: date(-10), EndsAt: date(-2)}}
			if _, err := s.StudentMaterial(p, "one"); err == nil {
				t.Fatal("Unit preview bypassed expired grant")
			}
			s.grants = nil
			s.materials = s.materials[2:]
			if _, err := s.StudentCourseDetail(p, course.ID); err == nil {
				t.Fatal("empty first Unit must not skip to later content")
			}
			s.materials = []learning.Material{first}
			s.courses[0].Curriculum = append(course.Curriculum, learning.CurriculumNode{ID: "child", ParentID: "first", Type: learning.CurriculumChapter})
			if _, err := s.StudentMaterial(p, "one"); err == nil {
				t.Fatal("parent Unit exposed despite child chapter")
			}
		})
	}
}
