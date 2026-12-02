package store

import (
	"os"
	"slices"
	"strings"
	"testing"

	"starline/learning-api/internal/domain/learning"
)

func TestMaterialFileOrderReachesStudentWithoutChangingUploadTime(t *testing.T) {
	store := NewMemoryStore()
	teacher, _ := store.PrincipalByUserID("user-teacher")
	student, _ := store.PrincipalByUserID("user-student-001")
	const courseID = "course-g05-english-s1-q1"
	created := make([]learning.Material, 0, 2)
	for _, tag := range []string{"HD", "HW"} {
		item, err := store.CreateMaterial("英语老师", teacher, learning.MaterialUploadRequest{
			Title: tag + " 阅读资料", CourseID: courseID, LearningSpaceID: "space-g05-english-s1-q1", LessonID: courseID + "-lesson-1", TagCode: tag,
		})
		if err != nil {
			t.Fatal(err)
		}
		created = append(created, item)
	}
	ids := []string{created[1].ID, created[0].ID}
	for _, item := range store.Materials(teacher, learning.MaterialQuery{}) {
		if item.CourseID == courseID && item.ID != created[0].ID && item.ID != created[1].ID {
			ids = append(ids, item.ID)
		}
	}
	if err := store.ReorderMaterials("英语老师", teacher, learning.MaterialReorderRequest{CourseID: courseID, MaterialIDs: ids}); err != nil {
		t.Fatal(err)
	}
	detail, err := store.StudentCourseDetail(student, courseID)
	if err != nil {
		t.Fatal(err)
	}
	var ordered []string
	for _, station := range detail.Stations {
		if station.MaterialID == created[0].ID || station.MaterialID == created[1].ID {
			ordered = append(ordered, station.MaterialID)
		}
	}
	if len(ordered) != 2 || ordered[0] != created[1].ID || ordered[1] != created[0].ID {
		t.Fatalf("student station order differs from saved order: %v", ordered)
	}
	for _, item := range detail.Materials {
		for _, original := range created {
			if item.ID == original.ID && item.CreatedAt != original.CreatedAt {
				t.Fatalf("reorder changed upload time: %s", item.ID)
			}
		}
	}
}

func TestMaterialFileOrderSavesOnlyTheSelectedLesson(t *testing.T) {
	store := NewMemoryStore()
	teacher, err := store.PrincipalByUserID("user-teacher")
	if err != nil {
		t.Fatal(err)
	}
	teacher.TeacherLibrary = &learning.TeacherLibraryPolicy{SpaceIDs: []string{"space-g05-english-s1-q1"}}
	admin, err := store.PrincipalByUserID("user-super")
	if err != nil {
		t.Fatal(err)
	}
	const courseID = "course-g05-english-s1-q1"
	const lessonID = courseID + "-lesson-1"
	var fixtures []learning.Material
	for i, entry := range []struct {
		id       string
		lessonID string
		status   learning.Status
	}{
		{"week-13", lessonID, learning.StatusEnabled},
		{"draft", lessonID, learning.StatusDraft},
		{"sibling", courseID + "-lesson-2", learning.StatusEnabled},
		{"week-9", lessonID, learning.StatusEnabled},
	} {
		fixtures = append(fixtures, learning.Material{
			ID: entry.id, Title: entry.id, CourseID: courseID,
			LearningSpaceID: "space-g05-english-s1-q1", LessonID: entry.lessonID,
			FileID: "file-" + entry.id, Status: entry.status, SortOrder: i + 1,
		})
	}
	store.materials = fixtures
	body := learning.MaterialReorderRequest{CourseID: courseID, LessonID: lessonID}
	for _, invalid := range [][]string{{"week-9"}, {"week-9", "sibling"}, {"week-9", "week-9"}, {"week-9", "draft"}} {
		body.MaterialIDs = invalid
		if err := store.ReorderMaterials("英语老师", teacher, body); err == nil {
			t.Fatalf("accepted invalid scoped request: %v", invalid)
		}
	}
	requireOrder := func(want []string, customized bool) {
		t.Helper()
		var got []string
		for _, material := range store.Materials(admin, learning.MaterialQuery{}) {
			got = append(got, material.ID)
			wantCustom := customized && material.LessonID == lessonID
			if material.CustomOrder != wantCustom {
				t.Errorf("%s customOrder = %v, want %v", material.ID, material.CustomOrder, wantCustom)
			}
		}
		if !slices.Equal(got, want) {
			t.Fatalf("file order = %v, want %v", got, want)
		}
	}
	requireOrder([]string{"week-13", "draft", "sibling", "week-9"}, false)
	body.MaterialIDs = []string{"week-9", "week-13"}
	if err := store.ReorderMaterials("英语老师", teacher, body); err != nil {
		t.Fatal(err)
	}
	requireOrder([]string{"week-9", "draft", "sibling", "week-13"}, true)
}

func TestMaterialFileOrderMySQLReload(t *testing.T) {
	dsn := os.Getenv("STARLINE_TEST_MYSQL_DSN")
	if !strings.Contains(dsn, "/starline_unit_material_test?") {
		t.Skip("dedicated starline_unit_material_test database required")
	}
	openStore := func() *MemoryStore {
		t.Helper()
		store := NewMemoryStore()
		for i := range store.grants {
			store.grants[i].OpenedAt = "2026-12-01 09:00:00"
		}
		if err := store.ConnectDatabase(dsn); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { store.db.Close() })
		return store
	}
	store := openStore()
	admin, err := store.PrincipalByUserID("user-super")
	if err != nil {
		t.Fatal(err)
	}
	const courseID = "course-g05-english-s1-q1"
	const lessonID = courseID + "-lesson-1"
	for _, tag := range []string{"HD", "HW"} {
		if _, err := store.CreateMaterial("管理员", admin, learning.MaterialUploadRequest{
			Title: tag + " 排序重载", CourseID: courseID, LessonID: lessonID, TagCode: tag,
		}); err != nil {
			t.Fatal(err)
		}
	}
	var ids []string
	for _, material := range store.Materials(admin, learning.MaterialQuery{}) {
		if material.CourseID == courseID && material.LessonID == lessonID {
			ids = append(ids, material.ID)
		}
	}
	if len(ids) < 2 {
		t.Fatalf("expected at least 2 materials, got %v", ids)
	}
	slices.Reverse(ids)
	if err := store.ReorderMaterials("管理员", admin, learning.MaterialReorderRequest{
		CourseID: courseID, LessonID: lessonID, MaterialIDs: ids,
	}); err != nil {
		t.Fatal(err)
	}
	reloaded := openStore()
	var got []string
	for _, material := range reloaded.Materials(admin, learning.MaterialQuery{}) {
		if material.CourseID == courseID && material.LessonID == lessonID {
			if !material.CustomOrder {
				t.Fatalf("reloaded material lacks custom order: %s", material.ID)
			}
			got = append(got, material.ID)
		}
	}
	if !slices.Equal(got, ids) {
		t.Fatalf("reloaded order = %v, want %v", got, ids)
	}
}
