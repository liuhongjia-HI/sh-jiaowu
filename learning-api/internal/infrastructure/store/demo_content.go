package store

import (
	"crypto/sha256"
	"fmt"
	"net/url"
	"slices"
	"sort"
	"strings"
	"time"

	"starline/learning-api/internal/domain/learning"
)

// Build a request-local index under the store lock. Recheck publication and
// ownership for every request, including individual pages and downloads.
type demoIndex struct {
	spaces    map[string]learningSpace
	courses   map[string]learning.Course
	bySpace   map[string][]string
	materials map[string][]learning.Material
	homework  map[string][]learning.Homework
}

func demoScope(space learningSpace) learning.DemoScope {
	stage := spaceStage(space)
	return learning.DemoScope{Grade: space.Grade, Semester: "S" + itoa((stage+1)/2), Phase: "Q" + itoa(2-stage%2), Level: learningLevelOrDefault(space.Level)}
}

type demoFilter struct {
	scope                      *learning.DemoScope
	courseID, kind, resourceID string
}

func (s *MemoryStore) demoIndex(filter demoFilter) demoIndex {
	idx := demoIndex{spaces: map[string]learningSpace{}, courses: map[string]learning.Course{}, bySpace: map[string][]string{}, materials: map[string][]learning.Material{}, homework: map[string][]learning.Homework{}}
	for _, sp := range s.learningSpaces {
		if sp.Status != learning.StatusEnabled || spaceStage(sp) == 0 || gradeIndexOf(sp.Grade) < 0 || !slices.Contains(advancedLevels, learningLevelOrDefault(sp.Level)) {
			continue
		}
		if filter.scope != nil && demoScope(sp) != *filter.scope {
			continue
		}
		if _, reason := s.subjectAvailability(sp.Subject); reason == "" {
			idx.spaces[sp.ID] = sp
		}
	}
	for _, c := range s.courses {
		// Count all courses, including disabled ones, before assigning legacy rows.
		idx.bySpace[c.LearningSpaceID] = append(idx.bySpace[c.LearningSpaceID], c.ID)
		if filter.courseID != "" && filter.courseID != c.ID {
			continue
		}
		sp, ok := idx.spaces[c.LearningSpaceID]
		if !ok || c.Status != learning.StatusEnabled || c.Grade != sp.Grade || !subjectsMatch(c.Subject, sp.Subject) {
			continue
		}
		idx.courses[c.ID] = c
	}
	owner := func(id, space string) string {
		if id == "" && len(idx.bySpace[space]) == 1 {
			id = idx.bySpace[space][0]
		}
		c, ok := idx.courses[id]
		if !ok || space != "" && c.LearningSpaceID != space {
			return ""
		}
		return id
	}
	for _, m := range s.materials {
		if filter.kind == "homework" {
			break
		}
		if filter.resourceID != "" && filter.resourceID != m.ID {
			continue
		}
		id := owner(m.CourseID, m.LearningSpaceID)
		if id == "" || !materialVisibleToStudents(m) || !materialTagIn(contentTagCodeOrInferred(m.TagCode, m.Title, m.FileName), materialHandoutTags...) {
			continue
		}
		switch strings.TrimSpace(m.Type) {
		case "", "课程讲义", "讲义", "课件", "课程资料", "学习资料":
		default:
			continue
		}
		m.CourseID = id
		m.LearningSpaceID = idx.courses[id].LearningSpaceID
		idx.materials[id] = append(idx.materials[id], m)
	}
	for _, h := range s.homework {
		if filter.kind == "material" {
			break
		}
		if filter.resourceID != "" && filter.resourceID != h.ID {
			continue
		}
		id := owner(h.CourseID, h.LearningSpaceID)
		if id == "" || !homeworkTagIn(h.TagCode, homeworkQuestionTags...) || !homeworkVisible(h.Status) || (h.PublishStatus != "" && h.PublishStatus != "已发布") || normalizeMaterialStatus(learning.Status(h.Status)) != learning.StatusEnabled {
			continue
		}
		if len(h.QuestionIDs) > 0 {
			questions, err := s.questionsForHomework(idx.courses[id], h.QuestionIDs)
			if err != nil {
				continue
			}
			h.Questions = questions
		}
		h.CourseID = id
		h.LearningSpaceID = idx.courses[id].LearningSpaceID
		idx.homework[id] = append(idx.homework[id], h)
	}
	return idx
}

func (s *MemoryStore) DemoOptions(studentID string) learning.DemoOptions {
	s.mu.Lock()
	defer s.mu.Unlock()
	idx := s.demoIndex(demoFilter{})
	scopes := map[learning.DemoScope]bool{}
	for id, c := range idx.courses {
		scope := demoScope(idx.spaces[c.LearningSpaceID])
		scopes[scope] = scopes[scope] || len(idx.materials[id])+len(idx.homework[id]) > 0
	}
	out := learning.DemoOptions{Options: []learning.DemoOption{}}
	for scope, ready := range scopes {
		out.Options = append(out.Options, learning.DemoOption{DemoScope: scope, HasContent: ready})
	}
	sort.Slice(out.Options, func(i, j int) bool {
		a, b := out.Options[i], out.Options[j]
		if a.Grade != b.Grade {
			return gradeIndexOf(a.Grade) < gradeIndexOf(b.Grade)
		}
		if a.Semester+a.Phase != b.Semester+b.Phase {
			return a.Semester+a.Phase < b.Semester+b.Phase
		}
		return slices.Index(advancedLevels, a.Level) < slices.Index(advancedLevels, b.Level)
	})
	student, _ := s.findStudent(studentID)
	grade, stage := effectiveStudentGrade(student), s.studentCourseStage()
	best := -1
	for _, o := range out.Options {
		score := 0
		if o.Grade == grade {
			score += 4
		}
		if stage.isCurrent(spaceStage(learningSpace{Semester: o.Semester, Phase: o.Phase})) {
			score += 2
		}
		if o.Level == "S" {
			score++
		}
		if score > best {
			best = score
			out.Current = &o.DemoScope
		}
	}
	return out
}

func (s *MemoryStore) DemoStudy(scope learning.DemoScope) (learning.DemoStudy, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	idx := s.demoIndex(demoFilter{scope: &scope})
	out := learning.DemoStudy{Courses: []learning.DemoCourseCard{}, EmptyReason: "Preparing"}
	catalog := s.gradeSubjectCatalogUnlocked()
	ranks := map[string]int{}
	found := false
	for _, sp := range idx.spaces {
		if demoScope(sp) != scope {
			continue
		}
		meta, _ := s.subjectAvailability(sp.Subject)
		label, rank, listed := subjectEnglishName(sp.Subject), meta.SortOrder, false
		for _, entry := range catalog {
			if entry.Grade == scope.Grade && subjectsMatch(entry.Subject, sp.Subject) {
				label, rank, listed = entry.DisplayName, entry.SortOrder, entry.Status == "启用"
				break
			}
		}
		ranks[sp.Subject] = rank
		pending := learning.DemoCourseCard{Course: learning.Course{Subject: sp.Subject, Grade: scope.Grade, LearningSpaceID: sp.ID}, DisplayName: label, Level: scope.Level, AccessState: "pending", AccessLabel: "Preparing"}
		if len(idx.bySpace[sp.ID]) == 0 && listed {
			out.Courses = append(out.Courses, pending)
		}
		for _, id := range idx.bySpace[sp.ID] {
			c, ok := idx.courses[id]
			if !ok {
				continue
			}
			found = true
			card := pending
			card.ID, card.Name, card.EntryCourseID, card.Status = id, c.Name, id, c.Status
			card.MaterialNum, card.HomeworkNum = len(idx.materials[id]), len(idx.homework[id])
			if card.MaterialNum+card.HomeworkNum > 0 {
				card.CanOpen, card.AccessState, card.AccessLabel = true, "full", "Ready"
				out.EmptyReason = ""
			}
			out.Courses = append(out.Courses, card)
		}
	}
	sort.Slice(out.Courses, func(i, j int) bool {
		a, b := out.Courses[i], out.Courses[j]
		if ranks[a.Subject] != ranks[b.Subject] {
			return ranks[a.Subject] < ranks[b.Subject]
		}
		if a.DisplayName != b.DisplayName {
			return a.DisplayName < b.DisplayName
		}
		if a.Name != b.Name {
			return a.Name < b.Name
		}
		return a.ID < b.ID
	})
	return out, found
}

func demoStamp(customerID string) string {
	token := sha256.Sum256([]byte(customerID))
	return fmt.Sprintf("STARLINE DEMO %X %s", token[:6], time.Now().In(studentCalendarZone).Format("2006-01-02"))
}

func (s *MemoryStore) demoMaterial(m learning.Material, c learning.Course, stamp string) (learning.Material, learning.FileAsset) {
	m = s.decorateMaterial(m)
	a := s.fileAssets[m.FileID]
	m.FileID, m.PreviewError, m.OwnerTeacherID, m.OwnerTeacherName, m.ViewCount = "", "", "", "", 0
	m.PreviewStatus, m.DownloadURL, m.PreviewURL = a.PreviewStatus, "", ""
	m.Course, m.WatermarkText, m.SecurityNotice = c.Name, stamp, studentSecurityNotice()
	path := "/api/student/demo/materials/" + url.PathEscape(m.ID)
	query := "?courseId=" + url.QueryEscape(c.ID)
	m.PreviewURL = path + "/preview" + query
	if m.AllowDownload && a.PreviewStatus == "可预览" && a.PreviewPath != "" {
		m.DownloadURL = path + "/download" + query
	}
	a.WatermarkStampText, a.WatermarkText = stamp, stamp
	return m, a
}

func (s *MemoryStore) demoHomework(h learning.Homework, c learning.Course, stamp string) (learning.Homework, learning.FileAsset) {
	a := s.fileAssets[h.FileID]
	h = cloneHomework(h)
	h.FileID, h.PreviewError, h.OwnerTeacherID, h.OwnerTeacherName, h.SubmittedNum, h.TotalNum = "", "", "", "", 0, 0
	h.PreviewStatus, h.DownloadURL, h.PreviewURL, h.IsOverdue = a.PreviewStatus, "", "", false
	h.Course, h.WatermarkText, h.SecurityNotice = c.Name, stamp, studentSecurityNotice()
	if h.AllowDownload && a.PreviewStatus == "可预览" && a.PreviewPath != "" {
		h.DownloadURL = "/api/student/demo/homework/" + url.PathEscape(h.ID) + "/download?courseId=" + url.QueryEscape(c.ID)
	}
	a.WatermarkStampText, a.WatermarkText = stamp, stamp
	return h, a
}

func (s *MemoryStore) DemoCourse(customerID, courseID string) (learning.StudentCourseDetail, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	idx := s.demoIndex(demoFilter{courseID: courseID})
	c, ok := idx.courses[courseID]
	if !ok {
		return learning.StudentCourseDetail{}, false
	}
	c.Curriculum = slices.Clone(c.Curriculum)
	c.MaterialNum, c.HomeworkNum = len(idx.materials[c.ID]), len(idx.homework[c.ID])
	out := learning.StudentCourseDetail{Course: c, Materials: []learning.Material{}, Homework: []learning.Homework{}}
	stamp := demoStamp(customerID)
	for _, raw := range orderMaterialsByCourse(idx.materials[c.ID]) {
		m, _ := s.demoMaterial(raw, c, stamp)
		out.Materials = append(out.Materials, m)
	}
	for _, raw := range idx.homework[c.ID] {
		h, _ := s.demoHomework(raw, c, stamp)
		h.Questions, h.QuestionIDs = nil, nil
		out.Homework = append(out.Homework, h)
	}
	sort.SliceStable(out.Homework, func(i, j int) bool { return out.Homework[i].SortOrder < out.Homework[j].SortOrder })
	out.Stations = s.buildMaterialStations(c, out.Materials, out.Materials)
	return out, true
}

func (s *MemoryStore) DemoResource(customerID, kind, id, courseID string) (learning.DemoResource, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	idx := s.demoIndex(demoFilter{courseID: courseID, kind: kind, resourceID: id})
	stamp := demoStamp(customerID)
	for cid, c := range idx.courses {
		if courseID != "" && cid != courseID {
			continue
		}
		switch kind {
		case "material":
			for _, raw := range idx.materials[cid] {
				if raw.ID == id {
					m, a := s.demoMaterial(raw, c, stamp)
					return learning.DemoResource{Material: &m, Asset: a}, true
				}
			}
		case "homework":
			for _, raw := range idx.homework[cid] {
				if raw.ID == id {
					h, a := s.demoHomework(raw, c, stamp)
					return learning.DemoResource{Homework: &h, Asset: a}, true
				}
			}
		}
	}
	return learning.DemoResource{}, false
}
