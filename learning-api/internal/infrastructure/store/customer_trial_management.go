package store

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"sort"
	"starline/learning-api/internal/domain/learning"
	"strings"
)

const trialAction = "调整体验权限"

// Historical WeChat users also have a guardian record. Use the same customer
// key as customer management without requiring a second login registry.
func (s *MemoryStore) trialCustomers(keyword string, active bool) []learning.TrialCustomer {
	keyword = strings.ToLower(strings.TrimSpace(keyword))
	out := []learning.TrialCustomer{}
	students := map[string]learning.Student{}
	for _, v := range s.students {
		if v.AccountStatus != "停用" {
			students[v.ID] = v
		}
	}
	children := map[string][]learning.TrialStudent{}
	for _, r := range s.guardianStudents {
		if v, ok := students[r.StudentID]; ok && r.Status == learning.GuardianStudentActive {
			applyDerivedGrade(&v, s.configuredAcademicYear())
			children[r.GuardianID] = append(children[r.GuardianID], learning.TrialStudent{ID: v.ID, Name: v.Name, Grade: v.Grade})
		}
	}
	counts := map[string]int{}
	courses := map[string]map[string]bool{}
	for _, v := range s.trialLessons {
		counts[v.CustomerID]++
		if courses[v.CustomerID] == nil {
			courses[v.CustomerID] = map[string]bool{}
		}
		courses[v.CustomerID][v.CourseID] = true
	}
	seen := map[string]bool{}
	for _, g := range s.guardians {
		if g.OpenID == "" {
			continue
		}
		id := s.wechatCustomerID(g.OpenID)
		if seen[id] {
			continue
		}
		seen[id] = true
		if active && counts[id] == 0 {
			continue
		}
		c := learning.TrialCustomer{CustomerID: id, Nickname: g.Nickname, Students: []learning.TrialStudent{}, LessonCount: counts[id], CourseCount: len(courses[id])}
		if g.AccountStatus != "停用" {
			c.Students = append(c.Students, children[g.ID]...)
		}
		if c.Nickname == "" {
			c.Nickname = g.Name
		}
		if len(g.Phone) == 11 && strings.Trim(g.Phone, "0123456789") == "" {
			c.MaskedPhone = maskPhone(g.Phone)
		}
		match := strings.Contains(strings.ToLower(c.Nickname), keyword) || strings.Contains(id, keyword) || keyword == g.Phone || len(keyword) == 4 && strings.HasSuffix(g.Phone, keyword)
		for _, v := range c.Students {
			match = match || strings.Contains(strings.ToLower(v.Name), keyword)
		}
		if match {
			out = append(out, c)
		}
	}
	for id, n := range counts {
		if !seen[id] && strings.Contains(id, keyword) {
			out = append(out, learning.TrialCustomer{CustomerID: id, Nickname: "已解绑微信", Students: []learning.TrialStudent{}, CourseCount: len(courses[id]), LessonCount: n})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].CustomerID < out[j].CustomerID })
	return out
}

func (s *MemoryStore) TrialCustomers(keyword string, active bool, page, size int) learning.TrialPage {
	s.mu.Lock()
	defer s.mu.Unlock()
	list := s.trialCustomers(keyword, active)
	if size < 1 || size > 100 {
		size = 20
	}
	start := (min(max(page, 1), len(list)/size+2) - 1) * size
	return learning.TrialPage{Total: len(list), Items: list[min(start, len(list)):min(start+size, len(list))]}
}

func (s *MemoryStore) TrialDetail(id string) (learning.CustomerTrial, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	d, _, err := s.trialDetail(id)
	return d, err
}

func (s *MemoryStore) trialSelection(v learning.TrialLesson) learning.TrialSelection {
	t := learning.TrialSelection{StudentID: v.StudentID, CourseID: v.CourseID, LessonID: v.LessonID, StudentName: v.StudentID, CourseName: v.CourseID, LessonName: v.LessonID}
	if st, ok := s.findStudent(v.StudentID); ok {
		t.StudentName = st.Name
	}
	if c, ok := s.findCourse(v.CourseID); ok {
		t.CourseName = c.Name
		if path, err := curriculumPathForLesson(c, v.LessonID); err == nil {
			t.LessonName = strings.Trim(strings.Join([]string{path.Unit, path.Chapter, path.Lesson}, " / "), " /")
		}
	}
	return t
}

func (s *MemoryStore) trialDetail(id string) (learning.CustomerTrial, string, error) {
	d := learning.CustomerTrial{Courses: []learning.TrialCourse{}, Selected: []learning.TrialSelection{}, Logs: []learning.TrialLog{}}
	for _, c := range s.trialCustomers(id, false) {
		if c.CustomerID == id {
			d.Customer = c
			break
		}
	}
	if id == "" || d.Customer.CustomerID == "" {
		return d, "", errors.New("客户不存在")
	}
	guardian := ""
	for _, g := range s.guardians {
		if g.OpenID != "" && s.wechatCustomerID(g.OpenID) == id {
			if guardian != "" {
				return d, "", errors.New("微信关联不唯一，请核对家长信息")
			}
			guardian = g.ID
		}
	}
	stage := s.studentCourseStage()
	for _, course := range s.courses {
		if course.Status != learning.StatusEnabled || len(course.Curriculum) == 0 {
			continue
		}
		space, _ := s.findLearningSpace(course.LearningSpaceID)
		if stage.current != 0 && spaceStage(space) == stage.current {
			d.Semester, d.Phase = space.Semester, space.Phase
		}
		d.Courses = append(d.Courses, learning.TrialCourse{Course: course, Semester: space.Semester, Phase: space.Phase, Level: space.Level})
	}
	var grants []string
	for _, v := range s.trialLessons {
		if v.CustomerID == id {
			grants = append(grants, v.GrantID)
			d.Selected = append(d.Selected, s.trialSelection(v))
		}
	}
	for _, v := range s.logs {
		if v.Action == trialAction && v.Target == id {
			d.Logs = append(d.Logs, learning.TrialLog{OperatorName: v.Operator, CreatedAt: v.Time, Detail: v.Detail})
		}
	}
	slices.Sort(grants)
	h := sha256.New()
	_ = json.NewEncoder(h).Encode([]any{guardian, d.Customer, d.Courses, grants})
	d.Version = fmt.Sprintf("%x", h.Sum(nil))
	return d, guardian, nil
}

func (s *MemoryStore) SaveTrial(operator, id string, req learning.TrialChange) (learning.CustomerTrial, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	d, g, err := s.trialDetail(id)
	if err != nil {
		return learning.CustomerTrial{}, err
	}
	if req.Version != d.Version {
		return d, learning.ErrTrialConflict
	}
	if req.ClearAll {
		if len(req.Lessons) != 0 || req.StudentID != "" {
			return d, errors.New("请单独确认清空全部体验权限")
		}
	} else {
		linked := slices.ContainsFunc(d.Customer.Students, func(st learning.TrialStudent) bool { return st.ID == req.StudentID })
		removeDetached := len(req.Lessons) == 0 && slices.ContainsFunc(d.Selected, func(v learning.TrialSelection) bool { return v.StudentID == req.StudentID })
		if req.Lessons == nil || (!linked && !removeDetached) {
			return d, errors.New("请确认关联学生及所选章节")
		}
	}
	type key struct{ course, lesson string }
	wanted := map[key]bool{}
	for _, v := range req.Lessons {
		c, ok := s.findCourse(v.CourseID)
		if !ok || c.Status != learning.StatusEnabled || v.LessonID != strings.TrimSpace(v.LessonID) {
			return d, learning.ErrTrialConflict
		}
		if _, err := curriculumPathForLesson(c, v.LessonID); err != nil {
			return d, err
		}
		wanted[key{v.CourseID, v.LessonID}] = true
	}
	var next []learning.TrialLesson
	var changes []string
	note := func(action string, v learning.TrialLesson) {
		t := s.trialSelection(v)
		changes = append(changes, fmt.Sprintf("%s %s（%s） · %s · %s", action, t.StudentName, v.StudentID, t.CourseName, t.LessonName))
	}
	for _, v := range s.trialLessons {
		if v.CustomerID == id && (req.ClearAll || v.StudentID == req.StudentID) {
			k := key{v.CourseID, v.LessonID}
			if v.GuardianID != g || !wanted[k] {
				note("撤销", v)
				continue
			}
			delete(wanted, k)
		}
		next = append(next, v)
	}
	for k := range wanted {
		v := learning.TrialLesson{CustomerID: id, GuardianID: g, StudentID: req.StudentID, CourseID: k.course, LessonID: k.lesson, GrantID: newOperationLogID()}
		note("开通", v)
		next = append(next, v)
	}
	if len(changes) == 0 {
		return d, nil
	}
	slices.Sort(changes)
	work := s.cloneForMutation()
	work.trialLessons = next
	// Bound each operation_logs.detail entry to fit the existing TEXT column.
	for len(changes) > 0 {
		n := 1
		size := len(changes[0])
		for n < len(changes) && size+len(changes[n])+1 < 60000 {
			size += 1 + len(changes[n])
			n++
		}
		work.prependLogDetail(operator, trialAction, id, strings.Join(changes[:n], "\n"))
		changes = changes[n:]
	}
	if s.db != nil {
		tx, e := s.db.Begin()
		if e != nil {
			return d, e
		}
		defer tx.Rollback()
		if g != "" {
			var open string
			if e = tx.QueryRow("SELECT open_id FROM guardians WHERE id=? FOR UPDATE", g).Scan(&open); e != nil || s.wechatCustomerID(open) != id {
				return d, learning.ErrTrialConflict
			}
			if len(req.Lessons) > 0 {
				var status string
				if e = tx.QueryRow("SELECT status FROM guardian_students WHERE guardian_id=? AND student_id=? FOR UPDATE", g, req.StudentID).Scan(&status); e != nil || status != string(learning.GuardianStudentActive) {
					return d, learning.ErrTrialConflict
				}
			}
		}
		rows, e := tx.Query("SELECT grant_id FROM customer_trial_lessons WHERE customer_id=? FOR UPDATE", id)
		if e != nil {
			return d, e
		}
		expected := map[string]bool{}
		for _, v := range s.trialLessons {
			if v.CustomerID == id {
				expected[v.GrantID] = true
			}
		}
		for rows.Next() {
			var grant string
			if e = rows.Scan(&grant); e != nil || !expected[grant] {
				rows.Close()
				return d, learning.ErrTrialConflict
			}
			delete(expected, grant)
		}
		rows.Close()
		if e = rows.Err(); e != nil {
			return d, e
		}
		if len(expected) > 0 {
			return d, learning.ErrTrialConflict
		}
		if e = persistStateDeltaTx(tx, s, work); e != nil {
			return d, e
		}
		if e = tx.Commit(); e != nil {
			return d, e
		}
	}
	s.publishMutation(work)
	result, _, err := s.trialDetail(id)
	return result, err
}
