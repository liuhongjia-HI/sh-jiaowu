package store

import (
	"net/url"
	"strings"

	"starline/learning-api/internal/domain/learning"
)

// 仅匹配原始记录的课程和课节 ID。历史资料在展示时可能根据学习空间推断课程，
// 该推断不能成为定向授权依据。
type trialScope map[string]map[string]string

func (t trialScope) materialGrant(m learning.Material) string {
	if !materialVisibleToStudents(m) {
		return ""
	}
	return t[m.CourseID][m.LessonID]
}

func (s *MemoryStore) trialMaterialGrant(p learning.Principal, m learning.Material) string {
	return trialScope(s.trialGrants(p)).materialGrant(m)
}

func (t trialScope) homeworkGrant(h learning.Homework) string {
	published := strings.TrimSpace(h.PublishStatus)
	if normalizeMaterialStatus(learning.Status(h.Status)) != learning.StatusEnabled || (published != "" && published != "已发布") {
		return ""
	}
	return t[h.CourseID][h.LessonID]
}

// 原有权益优先。仅由定向授权提供的链接携带版本，撤销再开通不复用旧链接。
// 预览和下载分别判断，兼容正式授权只能预览、定向授权同时允许下载的场景。
func (s *MemoryStore) trialMaterial(p learning.Principal, raw, regular learning.Material, grant string) learning.Material {
	onlyTrial := regular.ID == ""
	query := "?trialGrant=" + url.QueryEscape(grant)
	if onlyTrial {
		regular = s.decorateStudentMaterial(p, raw)
		regular.DownloadURL = ""
		if raw.FileID != "" {
			regular.PreviewURL += query
		}
	}
	if regular.DownloadURL == "" && raw.FileID != "" && raw.AllowDownload {
		regular.DownloadURL = "/api/student/materials/" + raw.ID + "/download" + query
	}
	return regular
}

func (s *MemoryStore) trialHomework(p learning.Principal, raw, regular learning.Homework, grant string) learning.Homework {
	if regular.ID == "" {
		regular = s.decorateStudentHomework(p, raw)
		regular.DownloadURL = ""
		regular.PreviewURL = ""
	}
	if regular.DownloadURL == "" && raw.FileID != "" && raw.AllowDownload {
		regular.DownloadURL = "/api/student/homework/" + raw.ID + "/download?trialGrant=" + url.QueryEscape(grant)
	}
	return regular
}

func (s *MemoryStore) addTrialMaterials(p learning.Principal, grants trialScope, regular []learning.Material, courseID string) []learning.Material {
	if len(grants) == 0 {
		return regular
	}
	positions := make(map[string]int, len(regular))
	for i, m := range regular {
		positions[m.ID] = i
	}
	for _, raw := range s.materials {
		grant := grants.materialGrant(raw)
		if grant == "" || courseID != "" && raw.CourseID != courseID {
			continue
		}
		if i, ok := positions[raw.ID]; ok {
			regular[i] = s.trialMaterial(p, raw, regular[i], grant)
		} else {
			regular = append(regular, s.trialMaterial(p, raw, learning.Material{}, grant))
		}
	}
	return orderMaterialsByCourse(regular)
}

func (s *MemoryStore) addTrialHomework(p learning.Principal, grants trialScope, regular []learning.Homework, courseID string) []learning.Homework {
	if len(grants) == 0 {
		return regular
	}
	positions := make(map[string]int, len(regular))
	for i, h := range regular {
		positions[h.ID] = i
	}
	for _, raw := range s.homework {
		grant := grants.homeworkGrant(raw)
		if grant == "" || courseID != "" && raw.CourseID != courseID {
			continue
		}
		if i, ok := positions[raw.ID]; ok {
			regular[i] = s.trialHomework(p, raw, regular[i], grant)
		} else {
			regular = append(regular, s.trialHomework(p, raw, learning.Homework{}, grant))
		}
	}
	return regular
}

// 不走当前学期/年级筛选。卡片只统计所选节点，点击后详情合并该课全部有效权益。
func (s *MemoryStore) trialCourseCards(p learning.Principal, grants trialScope) []learning.StudentCourseCard {
	cards := make([]learning.StudentCourseCard, 0, len(grants))
	if len(grants) == 0 {
		return cards
	}
	materials := make(map[string][]learning.Material)
	homework := make(map[string][]learning.Homework)
	for _, m := range s.materials {
		if grants.materialGrant(m) != "" {
			materials[m.CourseID] = append(materials[m.CourseID], m)
		}
	}
	for _, h := range s.homework {
		if grants.homeworkGrant(h) != "" {
			homework[h.CourseID] = append(homework[h.CourseID], h)
		}
	}
	for _, course := range s.courses {
		count := len(grants[course.ID])
		if count == 0 {
			continue
		}
		display := course
		display.Grade = gradeEnglishName(course.Grade)
		display.MaterialNum = len(materials[course.ID])
		display.HomeworkNum = len(homework[course.ID])
		space, _ := s.findLearningSpace(course.LearningSpaceID)
		cards = append(cards, learning.StudentCourseCard{
			TrialLevel: space.Level, TrialSemester: space.Semester, TrialPhase: space.Phase,
			Course: display, DisplayName: s.catalogDisplayNameForCourse(course),
			TrialLessonCount: count,
			Progress:         stationProgress(s.buildStations(p.StudentID, materials[course.ID], homework[course.ID])),
		})
	}
	return cards
}
