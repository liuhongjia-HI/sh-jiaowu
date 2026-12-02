package router_test

import (
	"fmt"
	"net/http"
	"reflect"
	"slices"
	"testing"
	"time"

	"starline/learning-api/internal/domain/learning"
)

func useS1Q1Calendar(t *testing.T, app *testApp, admin string) {
	t.Helper()
	now := time.Now().In(time.FixedZone("Asia/Shanghai", 8*60*60))
	startYear := now.AddDate(0, -6, 0).Year()
	calendar := fmt.Sprintf(`[{"academicYear":"%d.%d学年","semester":"S1","startDate":%q,"midtermDate":%q,"endDate":%q}]`,
		startYear, startYear+1, now.AddDate(0, 0, -30).Format(time.DateOnly), now.AddDate(0, 0, 30).Format(time.DateOnly), now.AddDate(0, 0, 60).Format(time.DateOnly))
	app.doJSON(t, http.MethodPut, "/api/settings", admin, learning.SettingUpdateRequest{Key: "academicCalendar", Value: calendar}, http.StatusOK, nil)
}

func TestCurrentTermOpeningPreservesOldGrantAndDates(t *testing.T) {
	app := newTestApp(t)
	defer app.close()
	admin := app.loginAdmin(t, "13800000002")
	now := time.Now().In(time.FixedZone("Asia/Shanghai", 8*60*60))
	date := func(offset int) string { return now.AddDate(0, 0, offset).Format(time.DateOnly) }
	const oldSpace = "space-g05-english-s1-q1"
	const newSpace = "space-g05-english-s1-q2"
	calendar := fmt.Sprintf(`[{"academicYear":"test","semester":"S1","startDate":%q,"midtermDate":%q,"endDate":%q}]`, date(-30), date(-2), date(60))
	app.doJSON(t, http.MethodPut, "/api/settings", admin, learning.SettingUpdateRequest{Key: "academicCalendar", Value: calendar}, http.StatusOK, nil)
	var term learning.DirectGrantPeriodDefault
	app.doJSON(t, http.MethodGet, "/api/grants/direct/default", admin, nil, http.StatusOK, &term)
	if term.CurrentTerm == nil || *term.CurrentTerm != (learning.GrantOpeningTerm{Semester: "S1", Phase: "Q2"}) || term.EndsAt != date(60) {
		t.Fatalf("unexpected opening defaults: %+v", term)
	}

	var student learning.Student
	app.doJSON(t, http.MethodPost, "/api/students", admin, learning.StudentUpsertRequest{Name: "本期开通测试", Phone: "18600009877", Grade: "五年级", AccountStatus: "正常"}, http.StatusOK, &student)
	app.doJSON(t, http.MethodPost, "/api/grants/direct", admin, learning.DirectGrantCreateRequest{
		StudentID: student.ID, LearningSpaceIDs: []string{oldSpace}, ContentTypeCodes: []string{"course"}, StartsAt: date(-24), EndsAt: date(12),
	}, http.StatusOK, nil)
	app.doJSON(t, http.MethodPost, "/api/grants/direct", admin, learning.DirectGrantCreateRequest{
		StudentID: student.ID, LearningSpaceIDs: []string{newSpace}, ContentTypeCodes: []string{"course"}, StartsAt: date(-24), EndsAt: date(-10),
	}, http.StatusOK, nil)
	findGrant := func(space string) learning.StudentGrant {
		t.Helper()
		var detail learning.StudentDetail
		app.doJSON(t, http.MethodGet, "/api/students/"+student.ID, admin, nil, http.StatusOK, &detail)
		for _, grant := range detail.Grants {
			if grant.IsDirect && len(grant.LearningSpaceIDs) == 1 && grant.LearningSpaceIDs[0] == space {
				return grant
			}
		}
		t.Fatalf("missing direct grant for %s", space)
		return learning.StudentGrant{}
	}
	old := findGrant(oldSpace)
	if expired := findGrant(newSpace); expired.PermissionState != "已到期" {
		t.Fatalf("current-term grant should be expired before reopening: %+v", expired)
	}
	app.doJSON(t, http.MethodPut, "/api/grants/direct", admin, learning.DirectGrantReplaceRequest{
		StudentID: student.ID, Selections: []learning.DirectGrantSelection{
			{LearningSpaceID: oldSpace, ContentTypeCodes: []string{"course"}},
			{LearningSpaceID: newSpace, ContentTypeCodes: []string{"course"}},
		},
	}, http.StatusOK, nil)
	if got := findGrant(oldSpace); !reflect.DeepEqual(got, old) {
		t.Fatalf("old grant changed: before %+v, after %+v", old, got)
	}
	if opened := findGrant(newSpace); opened.PermissionState != "生效中" || opened.StartsAt != term.StartsAt || opened.EffectiveUntil != term.EndsAt {
		t.Fatalf("current grant not active with expected date: %+v", opened)
	}
	token := app.login(t, "/api/auth/demo-student-login", map[string]string{"phone": student.Phone, "password": "123456"})
	var study learning.StudentStudyBoard
	app.doJSON(t, http.MethodGet, "/api/student/study", token, nil, http.StatusOK, &study)
	matches := func(space string) func(learning.StudentCourseCard) bool {
		return func(card learning.StudentCourseCard) bool { return card.Course.LearningSpaceID == space }
	}
	if !slices.ContainsFunc(study.Courses, matches(newSpace)) || !slices.ContainsFunc(study.HistoryCourses, matches(oldSpace)) {
		t.Fatalf("unexpected student course lists: current %+v, history %+v", study.Courses, study.HistoryCourses)
	}
}

// The real router/auth/service runs against a disposable store, without MySQL writes.
func TestCoursePermissionActivationAndRevocationFlow(t *testing.T) {
	app := newTestApp(t)
	defer app.close()
	admin := app.loginAdmin(t, "13800000002")
	useS1Q1Calendar(t, app, admin)
	var student learning.Student
	app.doJSON(t, http.MethodPost, "/api/students", admin, learning.StudentUpsertRequest{Name: "权限闭环测试", Phone: "18600009876", Grade: "五年级", SchoolName: "测试学校", AccountStatus: "正常"}, http.StatusOK, &student)
	token := app.login(t, "/api/auth/demo-student-login", map[string]string{"phone": student.Phone, "password": "123456"})
	principal, err := app.store.PrincipalByUserID("user-teacher")
	if err != nil {
		t.Fatal(err)
	}
	courseID := "course-g05-english-s1-q1"
	nodes := apiTestCurriculum(courseID)
	nodes = append(nodes, learning.CurriculumNode{ID: courseID + "-lesson-2", ParentID: courseID + "-chapter-1", Type: learning.CurriculumLesson, Name: "第一章第二节", SortOrder: 2}, learning.CurriculumNode{ID: courseID + "-chapter-2", ParentID: courseID + "-unit-1", Type: learning.CurriculumChapter, Name: "第二章", SortOrder: 2}, learning.CurriculumNode{ID: courseID + "-lesson-3", ParentID: courseID + "-chapter-2", Type: learning.CurriculumLesson, Name: "第二章第一节", SortOrder: 1})
	app.doJSON(t, http.MethodPut, "/api/courses/"+courseID, admin, learning.CourseUpsertRequest{Name: "英文权限验收", LearningSpaceID: "space-g05-english-s1-q1", Curriculum: nodes, Status: learning.StatusEnabled}, http.StatusOK, nil)
	materialIDs, homeworkIDs := []string{}, []string{}
	for _, lesson := range []string{"-lesson-1", "-lesson-2", "-lesson-3"} {
		material, err := app.store.CreateMaterial("测试", principal, learning.MaterialUploadRequest{Title: lesson + "讲义", CourseID: courseID, LessonID: courseID + lesson, TagCode: "HD"})
		if err != nil {
			t.Fatal(err)
		}
		materialIDs = append(materialIDs, material.ID)
		homework, err := app.store.CreateHomework("测试", principal, learning.HomeworkUploadRequest{Title: lesson + "习题", CourseID: courseID, LessonID: courseID + lesson, TagCode: "TK", Status: string(learning.StatusEnabled)})
		if err != nil {
			t.Fatal(err)
		}
		homeworkIDs = append(homeworkIDs, homework.ID)
	}
	check := func(t *testing.T, full bool) {
		t.Helper()
		var study learning.StudentStudyBoard
		app.doJSON(t, http.MethodGet, "/api/student/study", token, nil, http.StatusOK, &study)
		if len(study.Subjects) != 5 {
			t.Fatalf("subject catalog count=%d", len(study.Subjects))
		}
		for _, subject := range study.Subjects {
			if !subject.CanOpen {
				t.Fatalf("subject should be browsable: %#v", subject)
			}
			if subject.Subject != "英文" && subject.AccessState != "preview" {
				t.Fatalf("English grant must not unlock another subject: %#v", subject)
			}
		}
		var detail learning.StudentCourseDetail
		app.doJSON(t, http.MethodGet, "/api/student/study/"+courseID, token, nil, http.StatusOK, &detail)
		locks := 0
		for _, station := range detail.Stations {
			if station.Status == "未开通" {
				locks++
				if station.Icon != "🔒" || station.MaterialID != "" || station.HomeworkID != "" {
					t.Fatalf("unsafe lock: %#v", station)
				}
			}
		}
		if (!full && locks != 2) || (full && locks != 0) {
			t.Fatalf("full=%v locked lessons=%d", full, locks)
		}
		for i := range materialIDs {
			status := http.StatusOK
			if i > 0 && !full {
				status = http.StatusBadRequest
				for _, material := range detail.Materials {
					if material.ID == materialIDs[i] {
						t.Fatal("locked material leaked into readable list")
					}
				}
				for _, homework := range detail.Homework {
					if homework.ID == homeworkIDs[i] {
						t.Fatal("locked homework leaked into readable list")
					}
				}
			}
			app.doJSON(t, http.MethodGet, "/api/student/materials/"+materialIDs[i], token, nil, status, nil)
			app.doJSON(t, http.MethodGet, "/api/student/homework/"+homeworkIDs[i], token, nil, status, nil)
			if i > 0 && !full {
				for _, suffix := range []string{"/preview", "/download"} {
					deniedStatus := http.StatusBadRequest
					if suffix == "/download" {
						deniedStatus = http.StatusForbidden
					}
					app.doJSON(t, http.MethodGet, "/api/student/materials/"+materialIDs[i]+suffix, token, nil, deniedStatus, nil)
				}
			}
		}
	}
	t.Run("unopened", func(t *testing.T) { check(t, false) })
	grant := learning.DirectGrantCreateRequest{StudentID: student.ID, LearningSpaceIDs: []string{"space-g05-english-s1-q1"}, ContentTypeCodes: []string{"course"}}
	app.doJSON(t, http.MethodPost, "/api/grants/direct", token, grant, http.StatusForbidden, nil)
	app.doJSON(t, http.MethodPost, "/api/grants/direct", admin, grant, http.StatusOK, nil)
	t.Run("opened_same_student_token", func(t *testing.T) { check(t, true) })
	app.doJSON(t, http.MethodPut, "/api/grants/direct", admin, learning.DirectGrantReplaceRequest{StudentID: student.ID, Selections: []learning.DirectGrantSelection{}}, http.StatusOK, nil)
	t.Run("revoked_same_student_token", func(t *testing.T) { check(t, false) })
}
