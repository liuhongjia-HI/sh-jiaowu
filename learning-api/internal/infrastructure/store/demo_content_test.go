package store

import (
	"bytes"
	"encoding/json"
	"fmt"
	"image/jpeg"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"starline/learning-api/internal/application/learningapp"
	"starline/learning-api/internal/domain/learning"
	"starline/learning-api/internal/interfaces/http/handler"
	"starline/learning-api/internal/interfaces/http/middleware"
)

// Keep the identity fixture local to these content tests. The router's real
// authentication and customer lifecycle are tested separately.
type demoContentFixture struct {
	*MemoryStore
	allowed      bool
	denyNextFile bool
	checks       int
}

func (f *demoContentFixture) DemoStatus(p learning.Principal) (learning.DemoStatus, error) {
	f.checks++
	return learning.DemoStatus{CanDemo: p.CustomerID == "fixture" && f.allowed && !(f.denyNextFile && f.checks > 1)}, nil
}

func demoFixture() *demoContentFixture {
	s := NewMemoryStore()
	s.learningSpaces = nil
	s.courses = nil
	s.homework = nil
	s.materials = nil
	for _, sp := range []learningSpace{
		{ID: "four", Grade: "四年级", Subject: "英文", Semester: "S1", Phase: "Q2", Level: "S", Status: learning.StatusEnabled},
		{ID: "six", Grade: "六年级", Subject: "英文", Semester: "S2", Phase: "Q1", Level: "S+", Status: learning.StatusEnabled},
		{ID: "seven", Grade: "七年级", Subject: "科学", Semester: "S2", Phase: "Q2", Level: "H", Status: learning.StatusEnabled},
		{ID: "chinese", Grade: "四年级", Subject: "语文", Semester: "S1", Phase: "Q2", Level: "S", Status: learning.StatusEnabled},
	} {
		s.learningSpaces = append(s.learningSpaces, sp)
		if sp.ID == "chinese" {
			continue
		}
		c := learning.Course{ID: "course-" + sp.ID, Name: "Same name", LearningSpaceID: sp.ID, Subject: sp.Subject, Grade: sp.Grade, Status: learning.StatusEnabled, Curriculum: []learning.CurriculumNode{{ID: "same", Type: learning.CurriculumUnit, Name: "Reading"}, {ID: "second", Type: learning.CurriculumUnit, Name: "Grammar"}}}
		s.courses = append(s.courses, c)
		s.materials = append(s.materials, learning.Material{ID: "m-" + sp.ID, LearningSpaceID: sp.ID, CourseID: c.ID, LessonID: "second", Status: learning.StatusEnabled, PublishStatus: "已发布", Type: "课程讲义", FileID: "file", AllowDownload: true, DownloadURL: "/api/files/internal", PreviewURL: "/api/files/internal", OwnerTeacherName: "private", ViewCount: 54})
	}
	s.homework = []learning.Homework{{ID: "hw", CourseID: "course-four", LearningSpaceID: "four", LessonID: "second", Status: "启用", PublishStatus: "已发布", DeadlineAt: "2020-01-01T00:00:00Z", FileID: "file", AllowDownload: true, Questions: []learning.Question{
		{ID: "q1", Type: "single", Options: []string{"A", "B"}, Answer: "B"},
		{ID: "q2", Type: "text"},
		{ID: "q3", Type: "multiple", Options: []string{"A", "B", "C"}, Answers: []string{"B", "A"}},
	}}}
	s.fileAssets = map[string]learning.FileAsset{"file": {ID: "file", FileName: "test.pdf", PreviewPath: "/private/path", PreviewStatus: "可预览", PreviewPageCount: 1}}
	return &demoContentFixture{MemoryStore: s, allowed: true}
}

func (f *demoContentFixture) router() *gin.Engine {
	r := gin.New()
	r.Use(func(c *gin.Context) {
		c.Set(middleware.PrincipalKey, learning.Principal{CustomerID: "fixture", StudentID: "stu-001", Name: "hidden-child"})
	})
	h := handler.NewLearningHandler(learningapp.NewService(f), nil, nil, false, false)
	h.RegisterDemoContent(r.Group("/api/student/demo"))
	return r
}

func demoRequest(t *testing.T, r *gin.Engine, path, body string, status int) []byte {
	t.Helper()
	method := "GET"
	if body != "" {
		method = "POST"
	}
	req := httptest.NewRequest(method, "/api/student/demo"+path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	if w.Code != status {
		t.Fatalf("%s: got %d want %d: %.200s", path, w.Code, status, w.Body.String())
	}
	if w.Header().Get("Cache-Control") != "private, no-store" {
		t.Fatal("missing no-store")
	}
	return w.Body.Bytes()
}

func TestDemoContentCatalogAndReadIsolation(t *testing.T) {
	f := demoFixture()
	r := f.router()
	options := f.DemoOptions("stu-001")
	if len(options.Options) != 3 || options.Current == nil {
		t.Fatalf("invalid options %+v", options)
	}
	for _, o := range options.Options {
		if !o.HasContent {
			t.Fatalf("empty option %+v", o)
		}
		params := url.Values{"grade": {o.Grade}, "semester": {o.Semester}, "phase": {o.Phase}, "level": {o.Level}}
		data := demoRequest(t, r, "/study?"+params.Encode(), "", 200)
		if o.Grade == "四年级" && (!bytes.Contains(data, []byte("Preparing")) || !bytes.Contains(data, []byte("Chinese"))) {
			t.Fatal(string(data))
		}
	}
	demoRequest(t, r, "/study?grade=Grade4", "", 400)
	m := f.materials[0]
	for _, kind := range []string{"draft", "unpublished", "internal", "cross", "legacy"} {
		item := m
		item.ID = kind
		switch kind {
		case "draft":
			item.Status = learning.StatusDraft
		case "unpublished":
			item.PublishStatus = "草稿"
		case "internal":
			item.Type = "内部教案"
		case "cross":
			item.LearningSpaceID = "six"
		case "legacy":
			item.CourseID = ""
		}
		f.materials = append(f.materials, item)
	}
	d, ok := f.DemoCourse("fixture", "course-four")
	if !ok || len(d.Materials) != 2 || len(d.Homework) != 1 || d.Materials[0].ViewCount != 0 || len(d.Homework[0].Questions) > 0 {
		t.Fatalf("detail %+v", d)
	}
	data := demoRequest(t, r, "/study/course-four", "", 200)
	for _, secret := range []string{"hidden-child", "/api/files/", "private", "m-six", "m-seven", "/private/path"} {
		if bytes.Contains(data, []byte(secret)) {
			t.Fatalf("leaked %s", secret)
		}
	}
	for _, id := range []string{"draft", "unpublished", "internal", "cross", "m-six"} {
		demoRequest(t, r, "/materials/"+id+"?courseId=course-four", "", 404)
	}
	demoRequest(t, r, "/materials/legacy", "", 200)
	more := f.courses[0]
	more.ID = "other"
	f.courses = append(f.courses, more)
	demoRequest(t, r, "/materials/legacy", "", 404)
	demoRequest(t, r, "/materials/m-four/preview/pages", "", 200)
	f.materials[0].AllowDownload = false
	demoRequest(t, r, "/materials/m-four/download", "", 404)
	f.homework[0].AllowDownload = false
	demoRequest(t, r, "/homework/hw/download", "", 404)
	f.materials[0].Status = learning.StatusDisabled
	demoRequest(t, r, "/materials/m-four/preview/pages", "", 404)
	f.learningSpaces[0].Status = learning.StatusDisabled
	demoRequest(t, r, "/study/course-four", "", 404)
	for i := range f.subjects {
		if f.subjects[i].Name == "英文" {
			f.subjects[i].Status = "停用"
		}
	}
	demoRequest(t, r, "/study/course-six", "", 404)
	f.allowed = false
	for _, path := range []string{"/options", "/study", "/study/course-seven", "/homework/hw", "/materials/m-seven", "/materials/m-seven/preview/pages/1", "/materials/m-seven/download"} {
		demoRequest(t, r, path, "", 403)
	}
}

func TestDemoContentCheckAndEvents(t *testing.T) {
	f := demoFixture()
	r := f.router()
	snapshot := func() string {
		data, _ := json.Marshal([]any{f.submissions, f.scoreRecords, f.notices, f.reviews, f.grants, f.materials, f.students, f.homework, f.commercialOrders, f.favorites})
		return string(data)
	}
	before := snapshot()
	data := demoRequest(t, r, "/homework/hw", "", 200)
	if bytes.Contains(data, []byte(`"answer`)) || bytes.Contains(data, []byte(`"isOverdue":true`)) {
		t.Fatal(string(data))
	}
	body := `{"answers":[{"questionId":"q1","choice":"A"},{"questionId":"q2","text":"do not log this"},{"questionId":"q3","choices":["A","B"]}]}`
	res := demoRequest(t, r, "/homework/hw/check?courseId=course-four", body, 200)
	if !bytes.Contains(res, []byte(`"correctCount":1`)) || !bytes.Contains(res, []byte(`"subjectiveCount":1`)) || bytes.Contains(res, []byte("submissionId")) {
		t.Fatal(string(res))
	}
	for _, bad := range []string{strings.Replace(body, "q1", "q2", 1), strings.Replace(body, "q3", "foreign", 1), strings.Replace(body, `"A"`, `"D"`, 1), strings.Replace(body, `["A","B"]`, `["A","A"]`, 1)} {
		demoRequest(t, r, "/homework/hw/check", bad, 400)
	}
	demoRequest(t, r, "/security/events", `{"eventType":"screenshot","targetType":"material","targetId":"m-four","detail":"do not log this"}`, 200)
	if !strings.Contains(f.logs[0].Detail, "source=demo") || strings.Contains(f.logs[0].Detail, "do not log this") {
		t.Fatal("unsafe log")
	}
	if before != snapshot() {
		t.Fatal("demo caused formal business writes")
	}
	f.allowed = false
	demoRequest(t, r, "/homework/hw/check", body, 403)
}

func TestDemoContentRealWatermarkedFiles(t *testing.T) {
	for _, tool := range []string{"gs", "qpdf", "pdftotext"} {
		if _, err := exec.LookPath(tool); err != nil {
			t.Skipf("missing %s", tool)
		}
	}
	f := demoFixture()
	r := f.router()
	tmp := t.TempDir()
	path := filepath.Join(tmp, "source.pdf")
	if data, err := exec.Command("gs", "-q", "-dBATCH", "-dNOPAUSE", "-sDEVICE=pdfwrite", "-sOutputFile="+path, "-c", "showpage showpage").CombinedOutput(); err != nil {
		t.Fatalf("fixture: %s %v", data, err)
	}
	a := f.fileAssets["file"]
	a.PreviewPath = path
	a.PreviewPageCount = 2
	f.fileAssets["file"] = a
	for _, p := range []string{"/materials/m-four/preview", "/materials/m-four/download", "/homework/hw/download"} {
		data := demoRequest(t, r, p+"?courseId=course-four", "", 200)
		target := filepath.Join(tmp, "demo.pdf")
		if err := os.WriteFile(target, data, 0600); err != nil {
			t.Fatal(err)
		}
		output, err := exec.Command("pdftotext", "-raw", target, "-").CombinedOutput()
		if err != nil || !bytes.Contains(bytes.Join(bytes.Fields(output), nil), []byte(strings.ReplaceAll(demoStamp("fixture"), " ", ""))) {
			t.Fatalf("watermark missing %s: %v %.120s", p, err, output)
		}
	}
	for _, page := range []string{"1", "2"} {
		image := demoRequest(t, r, "/materials/m-four/preview/pages/"+page, "", 200)
		img, err := jpeg.Decode(bytes.NewReader(image))
		if err != nil {
			t.Fatal(err)
		}
		// The source is blank. Visible ink on both rasterized pages must come from the watermark.
		ink := 0
		for y := 0; y < img.Bounds().Dy(); y += 3 {
			for x := 0; x < img.Bounds().Dx(); x += 3 {
				r, _, _, _ := img.At(x, y).RGBA()
				if r < 230*257 {
					ink++
				}
			}
		}
		if ink < 50 {
			t.Fatalf("blank page %s", page)
		}
	}
	demoRequest(t, r, "/materials/m-four/preview/pages/3", "", 400)
	f.denyNextFile = true
	f.checks = 0
	demoRequest(t, r, "/materials/m-four/preview/pages/2", "", 403)
	if f.checks != 2 {
		t.Fatal("file did not revalidate the customer")
	}
}

// Reproduce the observed G4 S1 Q2 counts with an isolated catalog. The same
// signed-in student keeps the ordinary preview boundary upon leaving demo.
func TestDemoContentFourthGradeOrdinaryBoundary(t *testing.T) {
	s := NewMemoryStore()
	p, err := s.PrincipalByUserID("user-student-001")
	if err != nil {
		t.Fatal(err)
	}
	p.CustomerID = "fixture"
	for i := range s.students {
		if s.students[i].ID == p.StudentID {
			s.students[i].Grade, s.students[i].EnrollmentGrade = "四年级", "四年级"
		}
	}
	now := time.Now().In(studentCalendarZone)
	date := func(days int) string { return now.AddDate(0, 0, days).Format(time.DateOnly) }
	terms, _ := json.Marshal([]academicCalendarTerm{{Semester: "S1", AcademicYear: currentAcademicYear(), StartDate: date(-10), MidtermDate: date(-1), EndDate: date(10)}})
	s.settings["academicCalendar"] = string(terms)
	s.grants, s.spaceAccess, s.learningSpaces, s.courses, s.materials, s.homework = nil, nil, nil, nil, nil, nil
	for _, tc := range []struct {
		subject      string
		total, first int
	}{{"英文", 19, 6}, {"数学", 6, 1}, {"地理", 15, 4}, {"科学", 12, 3}} {
		sp := learningSpace{ID: "sp-" + tc.subject, Grade: "四年级", Subject: tc.subject, Semester: "S1", Phase: "Q2", Level: "S", Status: learning.StatusEnabled}
		s.learningSpaces = append(s.learningSpaces, sp)
		c := learning.Course{ID: "c-" + tc.subject, Name: tc.subject, Subject: tc.subject, Grade: sp.Grade, LearningSpaceID: sp.ID, Status: learning.StatusEnabled, Curriculum: []learning.CurriculumNode{{ID: "a", Type: learning.CurriculumUnit, SortOrder: 1}, {ID: "b", Type: learning.CurriculumUnit, SortOrder: 2}}}
		s.courses = append(s.courses, c)
		for n := 0; n < tc.total; n++ {
			node := "a"
			if n >= tc.first {
				node = "b"
			}
			s.materials = append(s.materials, learning.Material{ID: fmt.Sprintf("%s-%d", tc.subject, n), CourseID: c.ID, LearningSpaceID: sp.ID, LessonID: node, Type: "课程讲义", TagCode: "HD", Status: learning.StatusEnabled, PublishStatus: "已发布"})
		}
		detail, ok := s.DemoCourse(p.CustomerID, c.ID)
		if !ok || len(detail.Materials) != tc.total {
			t.Fatalf("%s demo total %d", tc.subject, len(detail.Materials))
		}
		normal, err := s.StudentCourseDetail(p, c.ID)
		if err != nil || len(normal.Materials) != tc.first {
			t.Fatalf("%s ordinary preview %d err=%v", tc.subject, len(normal.Materials), err)
		}
		if _, err := s.StudentMaterial(p, fmt.Sprintf("%s-%d", tc.subject, tc.total-1)); err == nil {
			t.Fatal("demo leaked to ordinary access")
		}
	}
}
