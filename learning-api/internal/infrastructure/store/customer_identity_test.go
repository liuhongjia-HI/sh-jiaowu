package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http/httptest"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"

	"starline/learning-api/internal/application/learningapp"
	"starline/learning-api/internal/domain/learning"
	"starline/learning-api/internal/infrastructure/auth"
	"starline/learning-api/internal/infrastructure/config"
	"starline/learning-api/internal/infrastructure/logger"
	"starline/learning-api/internal/interfaces/http/router"
)

func customerTestStore(t *testing.T, dsn, phone, app string) *MemoryStore {
	t.Helper()
	s := NewMemoryStoreWithOptions(Options{BootstrapAdminPhone: "13900000001", BootstrapAdminPassword: "local-testing"})
	if dsn != "" {
		if err := s.ConnectDatabase(dsn); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { s.db.Close() })
	}
	s.miniAppID = app
	s.wechatSessionResolver = func(code string) (string, string, error) { return "openid-" + app + code, "", nil }
	s.phoneResolver = func(code string) (string, error) {
		if code != "verified" {
			return "", errors.New("invalid")
		}
		return phone, nil
	}
	return s
}

func TestCustomerHTTP(t *testing.T) { customerHTTP(t, "") }
func TestCustomerMySQL(t *testing.T) {
	dsn := os.Getenv("STARLINE_TEST_MYSQL_DSN")
	if dsn == "" {
		t.Skip("requires isolated MySQL")
	}
	customerHTTP(t, dsn)
}
func customerHTTP(t *testing.T, dsn string) {
	t.Setenv("MINI_PROGRAM_DEMO_ENABLED", "true")
	nonce := time.Now().Format("150405.000000000")
	phone := "18" + nonce[7:]
	s := customerTestStore(t, dsn, phone, nonce)
	cfg := &config.Config{}
	cfg.Auth.TokenSecret = "customer-integration"
	server := router.New(router.Dependencies{Config: cfg, Logger: logger.New("test"), Service: learningapp.NewService(s)})
	call := func(method, path, token, body string, want int, dest any) {
		t.Helper()
		req := httptest.NewRequest(method, "/api"+path, strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Operator-ID", "not-the-operator")
		rec := httptest.NewRecorder()
		server.ServeHTTP(rec, req)
		if rec.Code != want {
			t.Fatalf("%s %s: %d, want %d", method, path, rec.Code, want)
		}
		if dest != nil {
			var res struct{ Data json.RawMessage }
			if json.Unmarshal(rec.Body.Bytes(), &res) != nil || json.Unmarshal(res.Data, dest) != nil {
				t.Fatal(path, "invalid response")
			}
			if strings.Contains(string(res.Data), "openid-") {
				t.Fatal("leaked OpenID")
			}
		}
	}
	admin, e := s.PrincipalByUserID("user-super")
	if e != nil {
		t.Fatal(e)
	}
	tm := auth.NewTokenManager(cfg.Auth.TokenSecret, time.Hour)
	admin.AuthMethod = "wechat"
	wxSuper, _ := tm.Issue(admin)
	call("POST", "/customers/search", wxSuper, "{}", 403, nil)
	admin.AuthMethod = "password"
	root, _ := tm.Issue(admin)
	var login learning.AuthResult
	call("POST", "/auth/wechat-login", "", "{\"code\":\"a\",\"phoneCode\":\"verified\",\"studentName\":\"小禾\",\"grade\":\"四年级\"}", 200, &login)
	p := login.User
	id := p.CustomerID
	if id == "" {
		t.Fatal("missing customer")
	}
	var page learning.CustomerPage
	call("POST", "/customers/search", login.Token, "{}", 403, nil)
	call("POST", "/customers/search", root, fmt.Sprintf(`{"keyword":"%s"}`, phone), 200, &page)
	if page.Total != 1 || page.Items[0].CustomerID != id || page.Items[0].MaskedPhone == phone || !page.Items[0].CanGrant || page.Items[0].FirstLoginAt == "" {
		t.Fatalf("unexpected list %+v", page)
	}
	initial := page.Items[0]
	path := "/customers/" + id + "/course-admin"
	grant := fmt.Sprintf(`{"stateTag":"%s","isCourseAdmin":true}`, initial.StateTag)
	call("GET", "/student/demo/options", login.Token, "", 403, nil)
	call("PUT", path, login.Token, grant, 403, nil)
	call("PUT", path, root, "{}", 400, nil)
	var granted learning.Customer
	call("PUT", path, root, grant, 200, &granted)
	if !granted.IsCourseAdmin || granted.StateTag == initial.StateTag || s.logs[0].OperatorID != "user-super" {
		t.Fatal("missing audit")
	}
	n := len(s.logs)
	call("PUT", path, root, grant, 200, nil)
	if len(s.logs) != n {
		t.Fatal("duplicate audit")
	}
	call("GET", "/student/demo/options", login.Token, "", 200, nil)
	old := p
	old.CustomerID = ""
	token, _ := tm.Issue(old)
	call("GET", "/student/demo/options", token, "", 403, nil)
	var retry learning.AuthResult
	call("POST", "/auth/wechat-login", "", `{"code":"a"}`, 200, &retry)
	if retry.User.CustomerID != id {
		t.Fatal("duplicate customer")
	}
	var next *MemoryStore
	if dsn != "" {
		next = customerTestStore(t, dsn, phone, nonce)
		status, e := next.DemoStatus(p)
		if e != nil || !status.CanDemo {
			t.Fatal("restart", status, e)
		}
		// A transaction failure must leave both authorities unchanged.
		e = persistentMutationError(next, func(w *MemoryStore) error {

			for i := range w.guardians {
				if w.guardians[i].ID == p.GuardianID {
					w.guardians[i].AccountStatus = "停用"
				}
			}
			w.customerWrite = func(*sql.Tx) error { return errors.New("simulated failure") }
			return nil
		})
		v, _ := next.CustomerDetail(id)
		if e == nil || !v.IsCourseAdmin || v.StateTag != granted.StateTag {
			t.Fatal("rollback failed")
		}
	}
	t.Setenv("MINI_PROGRAM_DEMO_ENABLED", "false")
	call("GET", "/student/demo/options", login.Token, "", 403, nil)
	var revoked learning.Customer
	call("PUT", path, root, fmt.Sprintf(`{"isCourseAdmin":false,"stateTag":"%s"}`, granted.StateTag), 200, &revoked)
	t.Setenv("MINI_PROGRAM_DEMO_ENABLED", "true")
	call("PUT", path, root, grant, 409, nil)
	call("GET", "/student/demo/options", login.Token, "", 403, nil)
	call("GET", "/auth/me", login.Token, "", 200, nil)
	if next != nil {
		if v, err := next.DemoStatus(p); err != nil || v.CanDemo {
			t.Fatal("second instance retained a revoked session")
		}
		result := make(chan error, 2)
		for _, store := range []*MemoryStore{s, next} {
			go func() { _, err := store.SetCourseAdmin("test", id, revoked.StateTag, true); result <- err }()
		}
		for range 2 {
			if e := <-result; e != nil {
				t.Fatal(e)
			}
		}
		var events int
		if e := s.db.QueryRow("SELECT COUNT(*) FROM operation_logs WHERE action=? AND target=?", customerAction, id).Scan(&events); e != nil || events != 3 {
			t.Fatal("concurrent grant was not idempotent", events, e)
		}
	} else if _, e = s.SetCourseAdmin("test", id, revoked.StateTag, true); e != nil {
		t.Fatal(e)
	}
	for _, value := range []string{"other", "openid-" + nonce + "a"} {
		if err := persistentMutationError(s, func(w *MemoryStore) error {
			for i := range w.guardians {
				if w.guardians[i].ID == p.GuardianID {
					w.guardians[i].OpenID = value
				}
			}
			return nil
		}); err != nil {
			t.Fatal(err)
		}
		call("GET", "/student/demo/options", login.Token, "", 403, nil)
	}
	call("GET", "/student/demo/options", login.Token, "", 403, nil)
	if dsn != "" && os.Getenv("STARLINE_CUSTOMER_BROWSER") == "1" {
		// Exercise the original entry with a second, historical binding.
		s.miniAppID = ""
		legacyPhone := "16" + nonce[7:]
		s.phoneResolver = func(string) (string, error) { return legacyPhone, nil }
		var legacy learning.AuthResult
		call("POST", "/auth/wechat-login", "", `{"code":"legacy","phoneCode":"verified","studentName":"小林","grade":"五年级"}`, 200, &legacy)
		s.miniAppID = nonce
		if legacy.User.CustomerID != "" {
			t.Fatal("unexpected registered customer")
		}
		api := httptest.NewServer(server)
		defer api.Close()
		user, _ := json.Marshal(admin)
		cmd := exec.Command("node", "tests/customer-live.mjs")
		cmd.Dir = "../../../../web"
		cmd.Env = []string{"TMPDIR=" + os.TempDir(), "LANG=" + os.Getenv("LANG"), "USER=" + os.Getenv("USER"), "PATH=" + os.Getenv("PATH"), "HOME=" + os.Getenv("HOME"), "CUSTOMER_TEST_API=" + api.URL, "CUSTOMER_TEST_ID=" + id, "CUSTOMER_TEST_ROOT=" + root, "CUSTOMER_TEST_USER=" + string(user), "CUSTOMER_TEST_STUDENT=" + login.Token, "CUSTOMER_TEST_HISTORY=" + legacyPhone}
		if out, e := cmd.CombinedOutput(); e != nil {
			t.Fatalf("customer browser: %v %s", e, out)
		}
	}
}

func TestCustomerUntrustedLogin(t *testing.T) {
	s := customerTestStore(t, "", "18888881111", "local")
	req := learning.WechatLoginRequest{Code: "a", Phone: "18888881111", PhoneCode: "verified", StudentName: "小禾", Grade: "四年级"}
	p, e := s.LoginWithWechatCode(req)
	if e != nil || p.CustomerID == "" {
		t.Fatal(e)
	}
	v, _ := s.CustomerDetail(p.CustomerID)
	if s.localCustomers[p.CustomerID].guardian != "" || v.IsCourseAdmin {
		t.Fatal("untrusted phone verified")
	}
	s.wechatSessionResolver = nil
	req.Code = "mock"
	req.Phone = "18888882222"
	p, e = s.LoginWithWechatCode(req)
	if e != nil || p.CustomerID != "" {
		t.Fatal("mock registration", e)
	}
}

func TestCustomerSiblingSwitchAndLocalBinding(t *testing.T) {
	t.Setenv("MINI_PROGRAM_DEMO_ENABLED", "true")
	s := customerTestStore(t, "", "18888881111", "local")
	req := learning.WechatLoginRequest{Code: "a", PhoneCode: "verified", StudentName: "小禾", Grade: "四年级"}
	p, e := s.LoginWithWechatCode(req)
	if e != nil {
		t.Fatal(e)
	}
	view, e := s.CustomerDetail(p.CustomerID)
	if e != nil || !view.CanGrant {
		t.Fatal(e, view)
	}
	if _, e = s.SetCourseAdmin("test", view.CustomerID, view.StateTag, true); e != nil {
		t.Fatal(e)
	}
	for _, id := range []string{"sibling", "unlinked"} {
		s.students = append(s.students, learning.Student{ID: id, Name: id, Phone: p.Phone, AccountStatus: "正常"})
		s.users = append(s.users, learning.User{ID: "u-" + id, StudentID: id, AccountStatus: "正常", Phone: p.Phone, Roles: []learning.Role{learning.RoleStudent}})
	}
	s.ensureGuardianLink(p.Phone, "", "sibling")
	sibling, e := s.SwitchStudentAccount(p, "sibling")
	if e != nil {
		t.Fatal(e)
	}
	if v, e := s.DemoStatus(sibling); e != nil || !v.CanDemo {
		t.Fatal("sibling lost verified session", v, e)
	}
	fallback, e := s.SwitchStudentAccount(p, "unlinked")
	if e != nil || fallback.CustomerID != "" {
		t.Fatal("phone-only fallback carried demo", e)
	}
	req.Code = "b"
	s.phoneResolver = func(string) (string, error) { return "18888882222", nil }
	other, e := s.LoginWithWechatCode(req)
	if e != nil {
		t.Fatal(e)
	}
	second, e := s.CustomerDetail(other.CustomerID)
	if e != nil || !second.CanGrant || second.IsCourseAdmin {
		t.Fatal("second customer", second, e)
	}
	req.Code = "c"
	req.SignCustomerSession = func(learning.Principal) error { return errors.New("cannot sign") }
	s.phoneResolver = func(string) (string, error) { return "18888883333", nil }
	failed, e := s.LoginWithWechatCode(req)
	if e != nil || failed.CustomerID != "" || len(s.localCustomers) != 2 {
		t.Fatal("failed signing recorded a customer", e)
	}
	history, e := s.SearchCustomers(learning.CustomerSearch{Source: "history", Keyword: "3333"})
	if e != nil || history.Total != 1 || history.Items[0].IsCourseAdmin {
		t.Fatal("invalid history", e, history)
	}
}

func TestCustomerUnchangedInactiveFamilyDoesNotInvalidate(t *testing.T) {
	s := NewMemoryStoreWithOptions(Options{SkipBaseData: true})
	s.guardians = []learning.Guardian{{ID: "old", Phone: "18888880000", OpenID: "open", AccountStatus: "正常"}}
	after := s.cloneForMutation()
	after.students = append(after.students, learning.Student{ID: "new", AccountStatus: "正常"})
	if len(s.invalidatedGuardians(after)) != 0 {
		t.Fatal("unrelated edit attempted to invalidate a stale family")
	}
	after.users = append(after.users, learning.User{ID: "user-new", StudentID: "new", AccountStatus: "正常", Roles: []learning.Role{learning.RoleStudent}})
	after.guardianStudents = []learning.GuardianStudent{{GuardianID: "old", StudentID: "new", Status: learning.GuardianStudentActive}}
	if !s.invalidatedGuardians(after)["old"] || !after.invalidatedGuardians(s)["old"] {
		t.Fatal("restoring/removing the last relation must invalidate the previous grant")
	}
}

func TestCustomerDefaultIncludesHistoryWithoutGranting(t *testing.T) {
	s := customerTestStore(t, "", "18888881111", "local")
	t.Setenv("MINI_PROGRAM_DEMO_ENABLED", "true")
	s.guardians = []learning.Guardian{{ID: "g1", OpenID: "A", Phone: "18888881111", AccountStatus: "正常", Nickname: "小禾家长"}}
	s.guardianStudents = []learning.GuardianStudent{{GuardianID: "g1", StudentID: "s1", Status: learning.GuardianStudentActive}}
	s.students = []learning.Student{{ID: "s1", Name: "小禾", Phone: "18888881111", AccountStatus: "正常"}}
	s.users = append(s.users, learning.User{ID: "u1", OpenID: "A", StudentID: "s1", Phone: "18888881111", AccountStatus: "正常", Roles: []learning.Role{learning.RoleStudent}}, learning.User{OpenID: "a"}, learning.User{OpenID: "demo-ignore"})
	search := func(q learning.CustomerSearch, count int) []learning.Customer {
		t.Helper()
		r, e := s.SearchCustomers(q)
		if e != nil || r.Total != count {
			t.Fatalf("source=%q count=%d want=%d err=%v", q.Source, r.Total, count, e)
		}
		return r.Items
	}
	initial := search(learning.CustomerSearch{}, 2)
	if initial[0].Nickname != "小禾家长" || !initial[0].CanGrant || initial[0].CustomerID == "" || initial[0].LastLoginAt != "" {
		t.Fatal("historical row incorrectly identified")
	}
	search(learning.CustomerSearch{Source: "registered"}, 0)
	search(learning.CustomerSearch{Source: "all", Keyword: "1111"}, 1)
	search(learning.CustomerSearch{Identity: "admin"}, 0)
	if len(s.localCustomers) != 0 {
		t.Fatal("viewing history wrote customer data")
	}
	p, err := s.LoginWithWechatCode(learning.WechatLoginRequest{Code: "real"})
	if err == nil || p.CustomerID != "" {
		t.Fatal("unexpected login")
	}
	s.wechatSessionResolver = func(string) (string, string, error) { return "A", "", nil }
	p, err = s.LoginWithWechatCode(learning.WechatLoginRequest{Code: "login"})
	if err != nil || p.CustomerID == "" {
		t.Fatal(err)
	}
	first := search(learning.CustomerSearch{Source: "all", PageSize: 1}, 2)
	second := search(learning.CustomerSearch{Page: 2, PageSize: 1}, 2)
	if len(first) != 1 || len(second) != 1 || first[0].CustomerID != p.CustomerID || !first[0].CanGrant || first[0].IsCourseAdmin || second[0].CanGrant {
		t.Fatal("invalid merged pagination or unverified login granted access")
	}
	search(learning.CustomerSearch{Source: "history"}, 1)
	search(learning.CustomerSearch{Source: "registered"}, 1)
	search(learning.CustomerSearch{Keyword: "小禾"}, 1)
}

func TestCustomerDirectHistory(t *testing.T) {
	t.Setenv("MINI_PROGRAM_DEMO_ENABLED", "true")
	app := time.Now().Format("150405.000000000")
	phone := "17" + app[7:]
	s := customerTestStore(t, os.Getenv("STARLINE_TEST_MYSQL_DSN"), phone, app)
	// Simulate a binding created before customer tracking was enabled.
	s.miniAppID = ""
	old, err := s.LoginWithWechatCode(learning.WechatLoginRequest{Code: "legacy", PhoneCode: "verified", StudentName: "小禾", Grade: "四年级"})
	if err != nil || old.CustomerID != "" {
		t.Fatal("legacy login", err)
	}
	s.miniAppID = app
	page, err := s.SearchCustomers(learning.CustomerSearch{Keyword: phone})
	if err != nil || page.Total != 1 || !page.Items[0].CanGrant {
		t.Fatal("history", err, page.Total)
	}
	v := page.Items[0]
	if _, err = s.SetCourseAdmin("test", v.CustomerID, "stale", true); !errors.Is(err, learning.ErrCustomerConflict) {
		t.Fatal("stale", err)
	}
	for _, enabled := range []bool{true, false, true} {
		v, err = s.SetCourseAdmin("test", v.CustomerID, v.StateTag, enabled)
		if err != nil || v.IsCourseAdmin != enabled || v.LastLoginAt != "" || v.FirstLoginAt != "" {
			t.Fatal("historical change", err, v)
		}
	}
	if status, _ := s.DemoStatus(old); status.CanDemo {
		t.Fatal("legacy token authorized")
	}
	p, err := s.LoginWithWechatCode(learning.WechatLoginRequest{Code: "legacy"})
	if err != nil || p.CustomerID != v.CustomerID {
		t.Fatal("silent login", err)
	}
	if status, err := s.DemoStatus(p); err != nil || !status.CanDemo {
		t.Fatal("missing grant", err)
	}
	page, err = s.SearchCustomers(learning.CustomerSearch{Keyword: phone})
	if err != nil || page.Total != 1 || page.Items[0].FirstLoginAt == "" || page.Items[0].LastLoginAt == "" {
		t.Fatal("first login", err)
	}
	if _, err = s.SetCourseAdmin("test", v.CustomerID, v.StateTag, false); err != nil {
		t.Fatal(err)
	}
	if status, _ := s.DemoStatus(p); status.CanDemo {
		t.Fatal("revoked session authorized")
	}
}
