package router_test

import (
	"net/http"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"starline/learning-api/internal/domain/learning"
)

func TestGradeSubjectLevelsAPI(t *testing.T) {
	app := newTestApp(t)
	defer app.close()
	admin := app.loginAdmin(t, "13800000002")
	student := app.loginStudent(t)
	path := "/api/grade-subjects/g5-science/levels"
	req := learning.GradeSubjectLevelsUpdateRequest{Levels: []string{"S", "S+"}}
	app.doJSON(t, http.MethodPut, path, student, req, http.StatusForbidden, nil)
	for _, levels := range [][]string{nil, {}, {"SS"}, {"S", "S"}} {
		app.doJSON(t, http.MethodPut, path, admin, learning.GradeSubjectLevelsUpdateRequest{Levels: levels}, http.StatusBadRequest, nil)
	}
	var saved learning.GradeSubjectMetadata
	app.doJSON(t, http.MethodPut, path, admin, req, http.StatusOK, &saved)
	if !reflect.DeepEqual(saved.Levels, req.Levels) {
		t.Fatal(saved)
	}
	var spaces []learning.LearningSpace
	app.doJSON(t, http.MethodGet, "/api/learning-spaces", admin, nil, http.StatusOK, &spaces)
	found := 0
	for _, space := range spaces {
		if space.Grade == "五年级" && space.Subject == "科学" && space.Level == "S+" && space.Selectable {
			found++
		}
	}
	if found != 4 {
		t.Fatalf("expected 4 new selectable spaces, got %d", found)
	}
	app.doJSON(t, http.MethodPut, path, admin, learning.GradeSubjectLevelsUpdateRequest{Levels: []string{"S"}}, http.StatusOK, nil)
	app.doJSON(t, http.MethodPost, "/api/courses", admin, learning.CourseUpsertRequest{Name: "禁止新增取消班型", LearningSpaceID: "space-g05-science-s1-q1-splus", Curriculum: apiTestCurriculum("cancelled-level")}, http.StatusBadRequest, nil)
	app.doJSON(t, http.MethodPost, "/api/packages", admin, learning.PackageUpsertRequest{Name: "禁止新增取消方案", Grade: "五年级", Subject: "科学", Semester: "S1", LearningSpaceIDs: []string{"space-g05-science-s1-q1-splus"}, ContentTypeCodes: []string{"handout"}}, http.StatusBadRequest, nil)
}

func TestCancelledGradeFiveMathLevelPreservesStudentGrants(t *testing.T) {
	app := newTestApp(t)
	defer app.close()
	admin := app.loginAdmin(t, "13800000002")
	const hSpace = "space-g05-math-s1-q2-h"
	const sSpace = "space-g05-math-s1-q2"
	const levelsPath = "/api/grade-subjects/g5-math/levels"
	now := time.Now()
	start, end := now.AddDate(0, 0, -2).Format(time.DateOnly), now.AddDate(0, 0, 14).Format(time.DateOnly)
	var student, newStudent learning.Student
	app.doJSON(t, http.MethodPost, "/api/students", admin, learning.StudentUpsertRequest{Name: "已有数学权限", Phone: "18600009871", Grade: "五年级"}, http.StatusOK, &student)
	app.doJSON(t, http.MethodPost, "/api/students", admin, learning.StudentUpsertRequest{Name: "未开通数学", Phone: "18600009872", Grade: "五年级"}, http.StatusOK, &newStudent)
	var pkg learning.Package
	app.doJSON(t, http.MethodPost, "/api/packages", admin, learning.PackageUpsertRequest{
		Name: "五年级数学 H 方案", Grade: "五年级", Subject: "数学", Semester: "S1",
		LearningSpaceIDs: []string{hSpace}, ContentTypeCodes: []string{"handout"},
	}, http.StatusOK, &pkg)
	app.doJSON(t, http.MethodPost, "/api/grants", admin, learning.GrantCreateRequest{StudentID: student.ID, PackageID: pkg.ID, StartsAt: start, EndsAt: end}, http.StatusOK, nil)
	direct := learning.DirectGrantCreateRequest{StudentID: student.ID, LearningSpaceIDs: []string{hSpace}, ContentTypeCodes: []string{"question"}, StartsAt: start, EndsAt: end}
	app.doJSON(t, http.MethodPost, "/api/grants/direct", admin, direct, http.StatusOK, nil)

	detailFor := func(id string) learning.StudentDetail {
		t.Helper()
		var detail learning.StudentDetail
		app.doJSON(t, http.MethodGet, "/api/students/"+id, admin, nil, http.StatusOK, &detail)
		return detail
	}
	before := detailFor(student.ID)
	app.doJSON(t, http.MethodPut, levelsPath, admin, learning.GradeSubjectLevelsUpdateRequest{Levels: []string{"S", "S+"}}, http.StatusOK, nil)
	hasH := func(scope learning.StudentOpeningScope) bool { return scope.LearningSpaceID == hSpace }
	hasS := func(scope learning.StudentOpeningScope) bool { return scope.LearningSpaceID == sSpace }
	for _, id := range []string{student.ID, newStudent.ID} {
		matrix := detailFor(id).OpeningMatrix
		if slices.ContainsFunc(matrix, hasH) || !slices.ContainsFunc(matrix, hasS) {
			t.Fatalf("unexpected enrollment choices for %s", id)
		}
	}
	if !slices.ContainsFunc(before.OpeningMatrix, hasH) || len(before.Grants) != 2 {
		t.Fatal("expected H to be selectable and both grants to exist before cancellation")
	}

	direct.StudentID = newStudent.ID
	app.doJSON(t, http.MethodPost, "/api/grants/direct", admin, direct, http.StatusBadRequest, nil)
	app.doJSON(t, http.MethodPost, "/api/grants", admin, learning.GrantCreateRequest{StudentID: newStudent.ID, PackageID: pkg.ID, StartsAt: start, EndsAt: end}, http.StatusBadRequest, nil)
	app.doJSON(t, http.MethodPut, "/api/grants/direct", admin, learning.DirectGrantReplaceRequest{
		StudentID: student.ID, Selections: []learning.DirectGrantSelection{{LearningSpaceID: hSpace, ContentTypeCodes: []string{"course"}}},
	}, http.StatusBadRequest, nil)
	app.doJSON(t, http.MethodPut, "/api/grants/direct", admin, learning.DirectGrantReplaceRequest{
		StudentID: student.ID, Selections: []learning.DirectGrantSelection{{LearningSpaceID: sSpace, ContentTypeCodes: []string{"course"}}},
		StartsAt: start, EndsAt: now.AddDate(0, 0, 30).Format(time.DateOnly),
	}, http.StatusOK, nil)
	after := detailFor(student.ID)
	for _, original := range before.Grants {
		index := slices.IndexFunc(after.Grants, func(grant learning.StudentGrant) bool { return grant.PackageID == original.PackageID })
		if index < 0 {
			t.Fatalf("existing grant disappeared: %+v", original)
		}
		saved := after.Grants[index]
		if !strings.Contains(saved.OpeningBlockedReason, "已取消开设") {
			t.Fatalf("missing historical grant reason: %+v", saved)
		}
		saved.OpeningBlockedReason = ""
		if !reflect.DeepEqual(saved, original) || saved.PermissionState != "生效中" {
			t.Fatalf("existing grant changed: before %+v, after %+v", original, saved)
		}
	}
}
