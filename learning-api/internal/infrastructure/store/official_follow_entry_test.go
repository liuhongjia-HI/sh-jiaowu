package store

import (
	"testing"
	"time"

	"starline/learning-api/internal/domain/learning"
)

func TestStudentAccountFollowEntry(t *testing.T) {
	s := NewMemoryStoreWithOptions(Options{SkipBaseData: true})
	s.settings[wechatOfficialOriginal] = "gh_starline"
	s.settings[wechatOfficialAppIDKey] = "wx_test"
	s.students = []learning.Student{{ID: "a", AccountStatus: "正常"}, {ID: "b", AccountStatus: "正常"}}
	s.guardians = []learning.Guardian{{ID: "g", OpenID: "mini", UnionID: "mine", AccountStatus: "正常"}}
	s.guardianStudents = []learning.GuardianStudent{{GuardianID: "g", StudentID: "a", Status: learning.GuardianStudentActive}, {GuardianID: "g", StudentID: "b", Status: learning.GuardianStudentActive}}
	p := learning.Principal{GuardianID: "g", StudentID: "a", AuthMethod: "wechat"}
	check := func(want string) {
		t.Helper()
		rows, err := s.StudentAccounts(p)
		if err != nil || len(rows) != 2 {
			t.Fatalf("accounts %v %v", rows, err)
		}
		for _, row := range rows {
			expected := ""
			if row.StudentID == p.StudentID {
				expected = want
			}
			if row.OfficialAccountToFollow != expected {
				t.Fatalf("expected %q, got %+v", expected, row)
			}
		}
	}
	check("")
	s.officialFollowerSyncer = func() ([]learning.OfficialFollower, error) {
		return []learning.OfficialFollower{{OpenID: "other", UnionID: "other", Subscribed: true}}, nil
	}
	if _, err := s.SyncOfficialFollowers("test"); err != nil {
		t.Fatal(err)
	}
	check("gh_starline")
	if err := s.HandleOfficialCallback("oa", "subscribe", 0); err != nil {
		t.Fatal(err)
	}
	check("")
	s.officialFollowerInfo = func(id string) (learning.OfficialFollower, error) {
		return learning.OfficialFollower{OpenID: id, Subscribed: true, UnionID: "mine"}, nil
	}
	if err := s.RefreshOfficialFollower("oa"); err != nil {
		t.Fatal(err)
	}
	check("")
	p.StudentID = "b"
	check("")
	if err := s.HandleOfficialCallback("oa", "unsubscribe", 0); err != nil {
		t.Fatal(err)
	}
	check("gh_starline")
	p.CustomerID = "c"
	s.miniAppID = "app"
	s.localCustomers = map[string]customer{"c": {id: "c", app: "app", open: "different"}}
	check("")
	s.localCustomers["c"] = customer{id: "c", app: "app", open: "mini"}
	check("gh_starline")
	s.guardians[0].UnionID = ""
	check("")
	s.guardians[0].UnionID = "mine"
	p.AuthMethod = "password"
	check("")
	p.AuthMethod = "wechat"
	s.logs[0].Time = time.Now().Add(-49 * time.Hour).Format(time.DateTime)
	check("")
	s.logs[0].Time = time.Now().Format(time.DateTime)
	s.prependLog("test", "修改微信配置", "test")
	check("")
}
