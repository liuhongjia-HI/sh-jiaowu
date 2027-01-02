package store

import (
	"slices"
	"starline/learning-api/internal/domain/learning"
)

func (s *MemoryStore) trialGrants(p learning.Principal) map[string]map[string]string {
	if p.CustomerID == "" || p.AuthMethod != "wechat" || !s.guardianStudentActive(p.GuardianID, p.StudentID) {
		return nil
	}
	if !slices.ContainsFunc(s.students, func(st learning.Student) bool { return st.ID == p.StudentID && st.AccountStatus != "停用" }) {
		return nil
	}
	g, ok := s.guardianByID(p.GuardianID)
	if !ok || g.AccountStatus == "停用" || g.OpenID == "" || s.wechatCustomerID(g.OpenID) != p.CustomerID {
		return nil
	}
	out := map[string]map[string]string{}
	for _, v := range s.trialLessons {
		if v.CustomerID != p.CustomerID || v.GuardianID != g.ID || v.StudentID != p.StudentID {
			continue
		}
		c, ok := s.findCourse(v.CourseID)
		if !ok || c.Status != learning.StatusEnabled {
			continue
		}
		if _, err := curriculumPathForLesson(c, v.LessonID); err != nil {
			continue
		}
		if out[c.ID] == nil {
			out[c.ID] = map[string]string{}
		}
		out[c.ID][v.LessonID] = v.GrantID
	}
	return out
}

func (s *MemoryStore) loadTrialLessons() error {
	rows, err := s.db.Query("SELECT customer_id,guardian_id,student_id,course_id,lesson_id,grant_id FROM customer_trial_lessons ORDER BY grant_id")
	if err != nil {
		return err
	}
	defer rows.Close()
	s.trialLessons = nil
	for rows.Next() {
		var v learning.TrialLesson
		if err = rows.Scan(&v.CustomerID, &v.GuardianID, &v.StudentID, &v.CourseID, &v.LessonID, &v.GrantID); err != nil {
			return err
		}
		s.trialLessons = append(s.trialLessons, v)
	}
	return rows.Err()
}

func trialLessonRows(s *MemoryStore) []persistenceRow {
	rows := make([]persistenceRow, 0, len(s.trialLessons))
	for _, v := range s.trialLessons {
		rows = append(rows, simpleRow("customer_trial_lessons", "grant_id", v.GrantID, "INSERT INTO customer_trial_lessons (customer_id,guardian_id,student_id,course_id,lesson_id,grant_id,created_at) VALUES (?,?,?,?,?,?,UTC_TIMESTAMP(3))", v.CustomerID, v.GuardianID, v.StudentID, v.CourseID, v.LessonID, v.GrantID))
	}
	return rows
}
