package router_test

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"starline/learning-api/internal/domain/learning"
	"testing"
	"time"
)

// Real React and Go routes, ephemeral memory store, no deployment or external messages.
func TestCustomerTrialRealBrowser(t *testing.T) {
	if os.Getenv("STARLINE_REAL_UI") != "1" {
		t.Skip("opt-in browser integration")
	}
	app := newTestAppWithStorageRoot(t, t.TempDir())
	defer app.close()
	token := app.loginAdmin(t, "13800000001")
	p, _ := app.store.PrincipalByUserID("user-super")
	user, _ := json.Marshal(p)
	app.login(t, "/api/auth/wechat-login", map[string]string{"code": "trial-browser", "phone": "18900008021", "studentName": "体验学生", "grade": "一年级"})
	var course learning.Course
	app.doJSON(t, "POST", "/api/courses", token, learning.CourseUpsertRequest{Name: "联验数学", LearningSpaceID: "space-g05-math-s1-q1", Curriculum: apiTestCurriculum("integration"), Status: learning.StatusEnabled}, 200, &course)
	server := httptest.NewServer(app.server.transport.handler)
	defer server.Close()
	parsed, _ := url.Parse(server.URL)
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	args := []string{"node", "node_modules/@playwright/test/cli.js", "test", "--config=playwright.customer-trial.config.ts", "-g", "真实接口"}
	if cap, _ := exec.Command("/usr/sbin/sysctl", "-n", "hw.optional.arm64").Output(); string(cap) == "1\n" {
		args = append([]string{"/usr/bin/arch", "-arm64"}, args...)
	}
	cmd := exec.CommandContext(ctx, args[0], args[1:]...)
	cmd.Dir = "../../../../../web"
	cmd.Env = append(os.Environ(), "HTTP_PORT="+parsed.Port(), "STARLINE_REAL_TOKEN="+token, "STARLINE_REAL_USER="+string(user))
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("browser: %v %s", err, out)
	}
	result := app.store.TrialCustomers("8021", false, 1, 20)
	if result.Total != 1 || result.Items[0].LessonCount != 0 {
		t.Fatal("not cleared")
	}
	d, err := app.store.TrialDetail(result.Items[0].CustomerID)
	if err != nil || len(d.Logs) != 2 {
		t.Fatal("missing trial changes", err)
	}
}
