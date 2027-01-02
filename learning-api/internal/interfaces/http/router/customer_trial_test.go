package router_test

import (
	"io"
	"net/http"
	"starline/learning-api/internal/domain/learning"
	"strings"
	"testing"
)

type trialWechatTransport struct{}

func (trialWechatTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	if r.URL.Path != "/sns/jscode2session" {
		return nil, http.ErrNotSupported
	}
	return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"openid":"wx-trial-parent"}`))}, nil
}

func TestCustomerTrialLifecycle(t *testing.T) {
	app := newTestApp(t)
	defer app.close()
	old := http.DefaultTransport
	http.DefaultTransport = trialWechatTransport{}
	defer func() { http.DefaultTransport = old }()
	if err := app.store.UseWechatAPI("test-app", "test-only"); err != nil {
		t.Fatal(err)
	}
	admin := app.loginAdmin(t, "13800000001")
	var session authResponse
	app.doJSON(t, "POST", "/api/auth/wechat-login", "", map[string]string{"code": "test", "phone": "18900008021", "studentName": "体验学生", "grade": "一年级"}, 200, &session)
	if session.User.CustomerID == "" {
		t.Fatal("missing WeChat customer")
	}
	var status struct {
		CustomerID string `json:"customerId"`
		CanDemo    bool   `json:"canDemo"`
	}
	app.doJSON(t, "GET", "/api/student/demo/status", session.Token, nil, 200, &status)
	if status.CustomerID != session.User.CustomerID || status.CanDemo {
		t.Fatal("invalid customer status")
	}
	app.doJSON(t, "POST", "/api/customers/trial-search", session.Token, nil, 403, nil)
	var page learning.TrialPage
	app.doJSON(t, "POST", "/api/customers/trial-search", admin, map[string]string{"keyword": "8021"}, 200, &page)
	if page.Total != 1 || page.Items[0].CustomerID != session.User.CustomerID || len(page.Items[0].Students) != 1 {
		t.Fatalf("customer count %d", page.Total)
	}
	url := "/api/customers/" + session.User.CustomerID + "/trial"
	var d learning.CustomerTrial
	var picks []learning.TrialSelection
	for i, space := range []string{"space-g05-english-s1-q1", "space-g05-math-s1-q1"} {
		name := []string{"跨年级英语", "跨年级数学"}[i]
		var c learning.Course
		app.doJSON(t, "POST", "/api/courses", admin, learning.CourseUpsertRequest{Name: name, LearningSpaceID: space, Curriculum: apiTestCurriculum(name), Status: learning.StatusEnabled}, 200, &c)
		picks = append(picks, learning.TrialSelection{CourseID: c.ID, LessonID: name + "-lesson-1"})
	}
	app.doJSON(t, "GET", url, admin, nil, 200, &d)
	req := learning.TrialChange{Version: d.Version, StudentID: session.User.StudentID, Lessons: picks}
	app.doJSON(t, "PUT", url, admin, req, 200, &d)
	if len(d.Selected) != 2 || len(d.Logs) != 1 || d.Customer.CourseCount != 2 {
		t.Fatal("missing chapter selection or audit")
	}
	app.doJSON(t, "PUT", url, admin, req, 409, nil)
	check := func(want int) {
		var b learning.StudentStudyBoard
		app.doJSON(t, "GET", "/api/student/study", session.Token, nil, 200, &b)
		if len(b.TrialCourses) != want {
			t.Fatalf("trial courses %d, want %d", len(b.TrialCourses), want)
		}
	}
	check(2)
	app.doJSON(t, "GET", "/api/student/study/"+picks[1].CourseID, session.Token, nil, 200, nil)
	req.Version = d.Version
	req.Lessons = picks[:1]
	app.doJSON(t, "PUT", url, admin, req, 200, &d)
	check(1)
	app.doJSON(t, "GET", "/api/student/study/"+picks[1].CourseID, session.Token, nil, 400, nil)
	app.doJSON(t, "PUT", url, admin, learning.TrialChange{Version: d.Version, ClearAll: true}, 200, &d)
	check(0)
	if len(d.Selected) != 0 || len(d.Logs) != 3 {
		t.Fatal("clear or log history failed")
	}
}

func TestCustomerTrialSessionUpgrade(t *testing.T) {
	app := newTestApp(t)
	defer app.close()
	// The local WeChat stub, like a legacy login, has no verified customer key.
	legacy := app.login(t, "/api/auth/wechat-login", map[string]string{"code": "trial-upgrade", "phone": "18900008022", "studentName": "旧会话学生", "grade": "一年级"})
	var status map[string]any
	app.doJSON(t, "GET", "/api/student/demo/status", legacy, nil, 200, &status)
	if status["customerId"] != "" || status["canDemo"] != false {
		t.Fatal("expected a silent WeChat renewal")
	}
	status = nil
	app.doJSON(t, "GET", "/api/student/demo/status", app.loginStudent(t), nil, 200, &status)
	if _, found := status["customerId"]; found {
		t.Fatal("demo session must not request WeChat renewal")
	}
}
