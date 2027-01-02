package store

import (
	"database/sql"
	"os"
	"starline/learning-api/internal/domain/learning"
	"testing"
)

func TestCustomerTrialDetachedChild(t *testing.T) {
	s, p, _ := trialLearningFamily(t)
	child := p.StudentID
	other := "second-child"
	s.students = append(s.students, learning.Student{ID: other, Name: "同名学生", AccountStatus: "正常"})
	s.guardianStudents = append(s.guardianStudents, learning.GuardianStudent{StudentID: other, GuardianID: p.GuardianID, Status: learning.GuardianStudentActive})
	d, err := s.TrialDetail(p.CustomerID)
	if err != nil {
		t.Fatal(err)
	}
	change := learning.TrialChange{Version: d.Version, StudentID: other, Lessons: []learning.TrialSelection{{CourseID: "trial-h", LessonID: "one"}}}
	d, err = s.SaveTrial("operator", p.CustomerID, change)
	if err != nil || len(d.Selected) != 2 || len(s.trialGrants(p)["trial-h"]) != 1 {
		t.Fatalf("sibling scope: %v", err)
	}
	for i, r := range s.guardianStudents {
		if r.GuardianID == p.GuardianID && r.StudentID == child {
			s.guardianStudents[i].Status = "停用"
		}
	}
	if len(s.trialGrants(p)) != 0 {
		t.Fatal("unlinked child still active")
	}
	change.StudentID = child
	d, err = s.TrialDetail(p.CustomerID)
	if err != nil {
		t.Fatal(err)
	}
	change.Version = d.Version
	if _, err = s.SaveTrial("operator", p.CustomerID, change); err == nil {
		t.Fatal("allowed new grant for detached child")
	}
	change.Lessons = []learning.TrialSelection{}
	d, err = s.SaveTrial("operator", p.CustomerID, change)
	if err != nil || len(d.Selected) != 1 || d.Selected[0].StudentID != other {
		t.Fatalf("detached removal: %v", err)
	}
}

// This opt-in integration test only writes its own tagged rows in the existing
// development database. Do not run schema bootstrap or load business records.
func TestCustomerTrialMySQLReload(t *testing.T) {
	dsn := os.Getenv("STARLINE_TRIAL_TEST_DSN")
	if dsn == "" {
		t.Skip("local trial database not configured")
	}
	db, err := sql.Open("mysql", dsn)
	if err != nil {
		t.Fatal("cannot open local test database")
	}
	defer db.Close()
	s, p, _ := trialLearningFamily(t)
	s.trialLessons = nil
	id := newOperationLogID()
	g := learning.Guardian{ID: id, OpenID: "trial-test-" + id, Phone: id}
	p.GuardianID = id
	p.CustomerID = s.wechatCustomerID(g.OpenID)
	s.guardians = append(s.guardians, g)
	s.guardianStudents = append(s.guardianStudents, learning.GuardianStudent{GuardianID: id, StudentID: p.StudentID, Status: learning.GuardianStudentActive})
	if _, err = db.Exec("INSERT INTO guardians(id,phone,open_id,avatar_url) VALUES(?,?,?,'')", id, id[4:], g.OpenID); err != nil {
		t.Fatal(err)
	}
	defer func() {
		for _, stmt := range []struct{ q, arg string }{
			{"DELETE FROM customer_trial_lessons WHERE customer_id=?", p.CustomerID},
			{"DELETE FROM operation_logs WHERE target=?", p.CustomerID},
			{"DELETE FROM guardian_students WHERE guardian_id=?", id},
			{"DELETE FROM guardians WHERE id=?", id},
		} {
			if _, err := db.Exec(stmt.q, stmt.arg); err != nil {
				t.Error(err)
			}
		}
	}()
	if _, err = db.Exec("INSERT INTO guardian_students(guardian_id,student_id,status) VALUES(?,?,?)", id, p.StudentID, learning.GuardianStudentActive); err != nil {
		t.Fatal(err)
	}
	s.db = db
	d, err := s.TrialDetail(p.CustomerID)
	if err != nil {
		t.Fatal(err)
	}
	d, err = s.SaveTrial("trial-test", p.CustomerID, learning.TrialChange{Version: d.Version, StudentID: p.StudentID, Lessons: []learning.TrialSelection{{CourseID: "trial-h", LessonID: "two"}}})
	if err != nil {
		t.Fatal(err)
	}
	s.trialLessons = nil
	if err = s.loadTrialLessons(); err != nil || s.trialGrants(p)["trial-h"]["two"] == "" {
		t.Fatalf("reload: %v", err)
	}
	if _, err = s.SaveTrial("trial-test", p.CustomerID, learning.TrialChange{Version: d.Version, ClearAll: true}); err != nil {
		t.Fatal(err)
	}
	if err = s.loadTrialLessons(); err != nil || len(s.trialGrants(p)) != 0 {
		t.Fatalf("revoke: %v", err)
	}
	var n int
	if err = db.QueryRow("SELECT COUNT(*) FROM operation_logs WHERE target=? AND action=?", p.CustomerID, trialAction).Scan(&n); err != nil || n != 2 {
		t.Fatal("audit missing", err, n)
	}
}
