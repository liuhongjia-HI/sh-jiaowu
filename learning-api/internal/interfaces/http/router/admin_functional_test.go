package router_test

import (
	"bytes"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"starline/learning-api/internal/domain/learning"
)

func TestAdminStudentManagementLifecycleThroughAPI(t *testing.T) {
	app := newTestApp(t)
	defer app.close()
	token := app.loginAdmin(t, "13800000002")

	var created learning.Student
	app.doJSON(t, http.MethodPost, "/api/students", token, learning.StudentUpsertRequest{
		Name:   "接口测试学生",
		Phone:  "13900001001",
		Grade:  "五年级",
		Remark: "接口测试新增",
	}, http.StatusOK, &created)
	if created.ID == "" || created.AccountStatus != "正常" || created.BindStatus != "待绑定" || created.CreatedAt == "" {
		t.Fatalf("unexpected created student: %#v", created)
	}

	var filtered []learning.Student
	app.doJSON(t, http.MethodGet, "/api/students?keyword=接口测试学生", token, nil, http.StatusOK, &filtered)
	if len(filtered) != 1 || filtered[0].ID != created.ID || filtered[0].CreatedAt != created.CreatedAt {
		t.Fatalf("expected keyword search to find created student, got %#v", filtered)
	}

	var detail learning.StudentDetail
	app.doJSON(t, http.MethodGet, "/api/students/"+created.ID, token, nil, http.StatusOK, &detail)
	if detail.Student.ID != created.ID || detail.Student.CreatedAt != created.CreatedAt {
		t.Fatalf("unexpected student detail: %#v", detail)
	}

	var updated learning.Student
	app.doJSON(t, http.MethodPut, "/api/students/"+created.ID, token, learning.StudentUpsertRequest{
		Name:          "接口测试学生-已停用",
		Phone:         "13900001001",
		Grade:         "五年级",
		AccountStatus: "停用",
		Remark:        "接口测试编辑",
	}, http.StatusOK, &updated)
	if updated.AccountStatus != "停用" || updated.Name != "接口测试学生-已停用" {
		t.Fatalf("unexpected updated student: %#v", updated)
	}

	var remind learning.StudentRemindResult
	app.doJSON(t, http.MethodPost, "/api/students/"+created.ID+"/remind", token, map[string]string{}, http.StatusOK, &remind)
	if remind.NoticeID == "" || remind.Message == "" {
		t.Fatalf("unexpected remind result: %#v", remind)
	}

	time.Sleep(1100 * time.Millisecond)
	var imported learning.StudentImportResult
	doMultipart(t, app, http.MethodPost, "/api/students/import", token, map[string]string{}, "file", "students.csv", []byte(strings.Join([]string{
		"name,phone,grade,remark",
		"CSV导入学生,13900001002,五年级,导入成功",
		"缺手机号,,五年级,导入失败",
	}, "\n")), http.StatusOK, &imported)
	if imported.SuccessCount != 1 || imported.FailedCount != 1 || len(imported.Errors) != 1 {
		t.Fatalf("unexpected import result: %#v", imported)
	}

	app.doJSON(t, http.MethodGet, "/api/students/"+created.ID+"/grants", token, nil, http.StatusOK, nil)
	app.doJSON(t, http.MethodGet, "/api/students/"+created.ID+"/learning-records", token, nil, http.StatusOK, nil)

	var assignment learning.TutoringAssignment
	app.doJSON(t, http.MethodPost, "/api/students/stu-001/tutoring-assignments", token, learning.TutoringAssignmentCreateRequest{
		TeacherID: "user-teacher", SubjectID: "english", LevelCode: "S", StartsAt: "2026-08-30",
	}, http.StatusOK, &assignment)
	if assignment.ID == "" || assignment.Status != learning.TutoringAssignmentActive || assignment.TeacherID != "user-teacher" {
		t.Fatalf("unexpected tutoring assignment: %#v", assignment)
	}
	var assignments []learning.TutoringAssignment
	app.doJSON(t, http.MethodGet, "/api/students/stu-001/tutoring-assignments", token, nil, http.StatusOK, &assignments)
	if len(assignments) != 1 || assignments[0].ID != assignment.ID {
		t.Fatalf("expected student tutoring assignment, got %#v", assignments)
	}
}

func TestAdminTeachingContentAndFeedbackThroughAPI(t *testing.T) {
	app := newTestApp(t)
	defer app.close()
	defer os.RemoveAll(filepath.Join("uploads"))
	token := app.loginAdmin(t, "13800000004")

	var course learning.Course
	app.doJSON(t, http.MethodPost, "/api/courses", token, learning.CourseUpsertRequest{
		Name:            "接口测试英语课程",
		LearningSpaceID: "space-g05-english-s1-q1",
		Curriculum:      apiTestCurriculum("api-course"),
		Status:          learning.StatusEnabled,
	}, http.StatusOK, &course)
	if course.ID == "" || course.Grade != "五年级" || course.Subject != "英文" {
		t.Fatalf("unexpected course: %#v", course)
	}

	var updatedCourse learning.Course
	app.doJSON(t, http.MethodPut, "/api/courses/"+course.ID, token, learning.CourseUpsertRequest{
		Name:            "接口测试英语课程-已编辑",
		LearningSpaceID: "space-g05-english-s1-q1",
		Curriculum:      apiTestCurriculum("api-course"),
		Status:          learning.StatusEnabled,
	}, http.StatusOK, &updatedCourse)
	if updatedCourse.Name != "接口测试英语课程-已编辑" || updatedCourse.LessonCount != 1 {
		t.Fatalf("unexpected updated course: %#v", updatedCourse)
	}

	var material learning.Material
	doMultipart(t, app, http.MethodPost, "/api/materials", token, map[string]string{
		"title":           "接口测试学习资料",
		"courseId":        course.ID,
		"learningSpaceId": "space-g05-english-s1-q1",
		"lessonId":        "api-course-lesson-1",
	}, "file", "material.pdf", []byte("%PDF-1.4 test material"), http.StatusOK, &material)
	if material.ID == "" || material.FileID == "" || material.PreviewStatus != "待转换" {
		t.Fatalf("unexpected material: %#v", material)
	}

	req, err := http.NewRequest(http.MethodGet, app.server.URL+material.PreviewURL, nil)
	if err != nil {
		t.Fatalf("new preview request: %v", err)
	}
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("preview request: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("preview status = %d", resp.StatusCode)
	}

	downloadReq, err := http.NewRequest(http.MethodGet, app.server.URL+material.DownloadURL, nil)
	if err != nil {
		t.Fatalf("new download request: %v", err)
	}
	downloadReq.Header.Set("Authorization", "Bearer "+token)
	downloadResp, err := http.DefaultClient.Do(downloadReq)
	if err != nil {
		t.Fatalf("download request: %v", err)
	}
	downloadBody, err := io.ReadAll(downloadResp.Body)
	downloadResp.Body.Close()
	if err != nil {
		t.Fatalf("read download response: %v", err)
	}
	if downloadResp.StatusCode != http.StatusOK || !bytes.Equal(downloadBody, []byte("%PDF-1.4 test material")) {
		t.Fatalf("download status=%d body=%q", downloadResp.StatusCode, string(downloadBody))
	}

	var updatedMaterial learning.Material
	app.doJSON(t, http.MethodPut, "/api/materials/"+material.ID, token, learning.MaterialUpdateRequest{
		Title:           "接口测试学习资料-草稿",
		CourseID:        course.ID,
		LearningSpaceID: "space-g05-english-s1-q1",
		LessonID:        "api-course-lesson-1",
		Status:          learning.StatusDraft,
	}, http.StatusOK, &updatedMaterial)
	if updatedMaterial.PublishStatus != "草稿" || updatedMaterial.LessonID != "api-course-lesson-1" {
		t.Fatalf("unexpected updated material: %#v", updatedMaterial)
	}

	var homework learning.Homework
	doMultipart(t, app, http.MethodPost, "/api/homework", token, map[string]string{
		"title":           "接口测试练习",
		"courseId":        course.ID,
		"learningSpaceId": "space-g05-english-s1-q1",
		"lessonId":        "api-course-lesson-1",
		"deadline":        "2026-07-31",
	}, "file", "homework.pdf", []byte("%PDF-1.4 test homework"), http.StatusOK, &homework)
	if homework.ID == "" || homework.FileID == "" || homework.LessonID != "api-course-lesson-1" {
		t.Fatalf("unexpected homework: %#v", homework)
	}

	var updatedHomework learning.Homework
	app.doJSON(t, http.MethodPut, "/api/homework/"+homework.ID, token, learning.HomeworkUpdateRequest{
		Title:           "接口测试练习-停用",
		CourseID:        course.ID,
		LearningSpaceID: "space-g05-english-s1-q1",
		LessonID:        "api-course-lesson-1",
		Deadline:        "2026-08-01",
		Status:          string(learning.StatusDisabled),
	}, http.StatusOK, &updatedHomework)
	if updatedHomework.PublishStatus != "停用" || updatedHomework.Deadline != "2026-08-01" || updatedHomework.LessonID != "api-course-lesson-1" {
		t.Fatalf("unexpected updated homework: %#v", updatedHomework)
	}

	var reviews []learning.Review
	app.doJSON(t, http.MethodGet, "/api/reviews/pending", token, nil, http.StatusOK, &reviews)
	if len(reviews) == 0 {
		t.Fatal("expected seeded pending reviews")
	}
	var submission learning.Submission
	app.doJSON(t, http.MethodPost, "/api/reviews/"+reviews[0].ID+"/complete", token, learning.ReviewCompleteRequest{
		Score:          96,
		TeacherComment: "接口测试批改反馈",
		Reward:         "接口测试星章",
	}, http.StatusOK, &submission)
	if submission.Status != "已批改" || submission.Score != 96 {
		t.Fatalf("unexpected review completion: %#v", submission)
	}

	var notice learning.Notice
	app.doJSON(t, http.MethodPost, "/api/notices", token, learning.NoticeCreateRequest{
		Type:    "练",
		Title:   "英语接口测试通知",
		Target:  "五年级英语班",
		Summary: "请完成接口测试练习。",
	}, http.StatusOK, &notice)
	if notice.ID == "" || notice.Status != "已发送" {
		t.Fatalf("unexpected notice: %#v", notice)
	}
}

func TestAdminSystemManagementThroughAPI(t *testing.T) {
	app := newTestApp(t)
	defer app.close()
	superToken := app.loginAdmin(t, "13800000001")
	campusToken := app.loginAdmin(t, "13800000002")

	var teacher learning.Teacher
	app.doJSON(t, http.MethodPost, "/api/teachers", campusToken, learning.TeacherUpsertRequest{
		Name:              "接口测试教师",
		Phone:             "13900002001",
		LearningSpaceIDs:  []string{"space-g05-english-s1-q1"},
		CanUploadHandout:  true,
		CanUploadQuestion: false,
		CanReview:         true,
		Remark:            "接口测试教师新增",
	}, http.StatusOK, &teacher)
	if teacher.ID == "" || !teacher.CanUploadHandout || teacher.CanUploadQuestion {
		t.Fatalf("unexpected teacher: %#v", teacher)
	}

	var updatedTeacher learning.Teacher
	app.doJSON(t, http.MethodPut, "/api/teachers/"+teacher.ID, campusToken, learning.TeacherUpsertRequest{
		Name:              "接口测试教师-已编辑",
		Phone:             "13900002001",
		LearningSpaceIDs:  []string{"space-g05-english-s1-q1", "space-g05-english-s1-q2"},
		CanUploadHandout:  true,
		CanUploadQuestion: true,
		CanReview:         false,
		AccountStatus:     "停用",
		Remark:            "接口测试教师编辑",
	}, http.StatusOK, &updatedTeacher)
	if updatedTeacher.AccountStatus != "停用" || updatedTeacher.CanReview {
		t.Fatalf("unexpected updated teacher: %#v", updatedTeacher)
	}

	var staff learning.AdminStaff
	app.doJSON(t, http.MethodPost, "/api/admin-staff", superToken, learning.AdminStaffUpsertRequest{
		Name:   "接口测试教务",
		Phone:  "13900003001",
		Role:   learning.RoleOpsStaff,
		Remark: "接口测试管理人员新增",
	}, http.StatusOK, &staff)
	if staff.ID == "" || staff.Role != learning.RoleOpsStaff || staff.AccountStatus != "正常" {
		t.Fatalf("unexpected admin staff: %#v", staff)
	}

	var updatedStaff learning.AdminStaff
	app.doJSON(t, http.MethodPut, "/api/admin-staff/"+staff.ID, superToken, learning.AdminStaffUpsertRequest{
		Name:          "接口测试教务-已编辑",
		Phone:         "13900003001",
		Role:          learning.RoleCampusAdmin,
		CampusID:      "campus-main",
		AccountStatus: "停用",
		Remark:        "接口测试管理人员编辑",
	}, http.StatusOK, &updatedStaff)
	if updatedStaff.Role != learning.RoleCampusAdmin || updatedStaff.CampusID != "campus-main" || updatedStaff.AccountStatus != "停用" {
		t.Fatalf("unexpected updated staff: %#v", updatedStaff)
	}

	var settings map[string]string
	app.doJSON(t, http.MethodPut, "/api/settings", campusToken, learning.SettingUpdateRequest{
		Key:   "watermarkRule",
		Value: "学生专属：姓名/昵称 + STARLINE",
	}, http.StatusOK, &settings)
	if settings["watermarkRule"] != "学生专属：姓名/昵称 + STARLINE" || settings["academicCalendar"] == "" {
		t.Fatalf("unexpected settings: %#v", settings)
	}

	app.doJSON(t, http.MethodGet, "/api/admin-staff", campusToken, nil, http.StatusForbidden, nil)
}

func TestCampusAdminManagesSubjectMetadataThroughAPI(t *testing.T) {
	app := newTestApp(t)
	defer app.close()
	token := app.loginAdmin(t, "13800000002")

	var subjects []learning.SubjectMetadata
	app.doJSON(t, http.MethodGet, "/api/subjects", token, nil, http.StatusOK, &subjects)
	if len(subjects) == 0 || subjects[0].ID == "" || subjects[0].Color == "" {
		t.Fatalf("expected readable subject metadata, got %#v", subjects)
	}
	var settings map[string]string
	app.doJSON(t, http.MethodGet, "/api/settings", token, nil, http.StatusOK, &settings)
	if _, exists := settings["subjectColors"]; exists {
		t.Fatalf("subjectColors should be removed from system settings: %#v", settings)
	}

	var updated learning.SubjectMetadata
	app.doJSON(t, http.MethodPut, "/api/subjects/english", token, learning.SubjectMetadataUpdateRequest{
		ShortLabel: "EN",
		Color:      "#2357B8",
		SortOrder:  12,
		Status:     "启用",
	}, http.StatusOK, &updated)
	if updated.Name != "英文" || updated.ShortLabel != "EN" || updated.Color != "#2357B8" || updated.SortOrder != 12 {
		t.Fatalf("unexpected updated subject: %#v", updated)
	}

	app.doJSON(t, http.MethodPut, "/api/subjects/english", token, learning.SubjectMetadataUpdateRequest{
		ShortLabel: "EN", Color: "blue", SortOrder: 12, Status: "启用",
	}, http.StatusBadRequest, nil)

	denied := app.doJSON(t, http.MethodDelete, "/api/subjects/english", token, nil, http.StatusBadRequest, nil)
	if denied.Message != "系统内置学科不能删除。如不再开设，请改为停用" {
		t.Fatalf("unexpected delete rejection: %#v", denied)
	}
	teacherToken := app.loginAdmin(t, "13800000004")
	app.doJSON(t, http.MethodDelete, "/api/subjects/english", teacherToken, nil, http.StatusForbidden, nil)

	app.store.AppendSubjectMetadata(learning.SubjectMetadata{
		ID: "politics", Name: "政治", ShortLabel: "Pol", Color: "#888888", SortOrder: 0, Status: "启用",
	})
	app.doJSON(t, http.MethodPut, "/api/subjects/politics", token, learning.SubjectMetadataUpdateRequest{
		ShortLabel: "Pol", Color: "#888888", Status: "启用",
	}, http.StatusOK, nil)
	var deleted map[string]string
	app.doJSON(t, http.MethodDelete, "/api/subjects/politics", token, nil, http.StatusOK, &deleted)
	if deleted["id"] != "politics" {
		t.Fatalf("expected deleted subject id, got %#v", deleted)
	}
	app.doJSON(t, http.MethodGet, "/api/subjects", token, nil, http.StatusOK, &subjects)
	for _, item := range subjects {
		if item.ID == "politics" {
			t.Fatalf("deleted leftover subject should not remain: %#v", item)
		}
	}
	var spaces []learning.LearningSpace
	app.doJSON(t, http.MethodGet, "/api/learning-spaces", token, nil, http.StatusOK, &spaces)
	scopes := map[string]bool{}
	for _, space := range spaces {
		if space.Grade == "五年级" && space.Subject == "政治" {
			if space.Selectable || space.SubjectActive || space.Status != learning.StatusEnabled {
				t.Fatalf("unexpected state for historical space: %#v", space)
			}
			scopes[space.Semester+"/"+space.Phase] = true
		}
	}
	if len(scopes) != 4 {
		t.Fatalf("expected four retained legacy scopes, got %v", scopes)
	}
	app.doJSON(t, http.MethodPost, "/api/course-families", token, learning.CourseFamilyCreateRequest{
		Name: "无效学科课程系列", LearningSpaceIDs: []string{"space-g05-politics-s1-q1"}, Curriculum: apiTestCurriculum("inactive-subject"),
	}, http.StatusBadRequest, nil)
}

func doMultipart(t *testing.T, app *testApp, method, path, token string, fields map[string]string, fileField string, fileName string, fileBody []byte, wantStatus int, out any) apiResponse {
	t.Helper()
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	for key, value := range fields {
		if err := writer.WriteField(key, value); err != nil {
			t.Fatalf("write multipart field: %v", err)
		}
	}
	part, err := writer.CreateFormFile(fileField, fileName)
	if err != nil {
		t.Fatalf("create multipart file: %v", err)
	}
	if _, err := part.Write(fileBody); err != nil {
		t.Fatalf("write multipart file: %v", err)
	}
	if err := writer.Close(); err != nil {
		t.Fatalf("close multipart writer: %v", err)
	}

	req, err := http.NewRequest(method, app.server.URL+path, &body)
	if err != nil {
		t.Fatalf("new multipart request: %v", err)
	}
	req.Header.Set("Content-Type", writer.FormDataContentType())
	req.Header.Set("User-Agent", "router-test-agent")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("X-Operator-ID", "test-operator")
		req.Header.Set("X-Operator-Name", "测试操作人")
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("multipart request %s %s: %v", method, path, err)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatalf("read multipart response: %v", err)
	}
	if resp.StatusCode != wantStatus {
		t.Fatalf("%s %s status = %d want %d body=%s", method, path, resp.StatusCode, wantStatus, string(raw))
	}
	var envelope apiResponse
	if err := json.Unmarshal(raw, &envelope); err != nil {
		t.Fatalf("decode multipart response envelope: %v body=%s", err, string(raw))
	}
	if out != nil && envelope.Data != nil && string(envelope.Data) != "null" {
		if err := json.Unmarshal(envelope.Data, out); err != nil {
			t.Fatalf("decode multipart response data: %v body=%s", err, string(envelope.Data))
		}
	}
	return envelope
}

func TestSubjectOpeningAPIProtectsLegacyDirectGrant(t *testing.T) {
	app := newTestApp(t)
	defer app.close()
	token := app.loginAdmin(t, "13800000002")
	var student learning.Student
	app.doJSON(t, http.MethodPost, "/api/students", token, learning.StudentUpsertRequest{Name: "学科来源测试", Phone: "17901234567", Grade: "四年级"}, http.StatusOK, &student)
	const space = "space-g04-english-s1-q1"
	app.doJSON(t, http.MethodPost, "/api/grants/direct", token, learning.DirectGrantCreateRequest{StudentID: student.ID, LearningSpaceIDs: []string{space}, ContentTypeCodes: []string{"question"}}, http.StatusOK, nil)
	app.doJSON(t, http.MethodPut, "/api/subjects/english", token, learning.SubjectMetadataUpdateRequest{ShortLabel: "Eng", Color: "#1A6FD4", SortOrder: 1, Status: "停用"}, http.StatusOK, nil)
	var detail learning.StudentDetail
	app.doJSON(t, http.MethodGet, "/api/students/"+student.ID, token, nil, http.StatusOK, &detail)
	for _, row := range detail.OpeningMatrix {
		if row.SubjectID == "english" {
			t.Fatal("disabled subject remains selectable")
		}
	}
	if len(detail.Grants) != 1 || detail.Grants[0].OpeningBlockedReason == "" {
		t.Fatal("missing historical grant and reason")
	}
	app.doJSON(t, http.MethodPost, "/api/grants/direct", token, learning.DirectGrantCreateRequest{StudentID: student.ID, LearningSpaceIDs: []string{space}, ContentTypeCodes: []string{"course"}}, http.StatusBadRequest, nil)
	app.doJSON(t, http.MethodPut, "/api/grants/direct", token, learning.DirectGrantReplaceRequest{StudentID: student.ID}, http.StatusOK, nil)
	app.doJSON(t, http.MethodGet, "/api/students/"+student.ID, token, nil, http.StatusOK, &detail)
	if len(detail.Grants) != 1 {
		t.Fatal("empty selections removed protected permission")
	}
	teacher := app.loginAdmin(t, "13800000004")
	revoke := learning.DirectGrantReplaceRequest{StudentID: student.ID, RevokeDirectLearningSpaceIDs: []string{space}}
	app.doJSON(t, http.MethodPut, "/api/grants/direct", teacher, revoke, http.StatusForbidden, nil)
	app.doJSON(t, http.MethodPut, "/api/grants/direct", token, revoke, http.StatusOK, nil)
	app.doJSON(t, http.MethodGet, "/api/students/"+student.ID, token, nil, http.StatusOK, &detail)
	if len(detail.Grants) != 0 {
		t.Fatal("explicit revoke not applied")
	}
}
