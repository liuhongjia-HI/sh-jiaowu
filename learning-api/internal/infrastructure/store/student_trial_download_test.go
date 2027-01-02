package store

import (
	"archive/zip"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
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

func trialDownloadFixture(t *testing.T) (*MemoryStore, learning.Principal, learning.MaterialDownloadScope) {
	t.Helper()
	s, _, scope := downloadFixture(t)
	p, err := s.PrincipalByUserID("user-student-001")
	if err != nil {
		t.Fatal(err)
	}
	s.grants = nil
	p.GuardianID = s.ensureGuardianLink("", "download-open-id", p.StudentID)
	p.AuthMethod, p.CustomerID = "wechat", s.wechatCustomerID("download-open-id")
	m := &s.materials[1]
	m.AllowDownload = true
	asset := s.fileAssets[m.FileID]
	asset.PreviewPath = filepath.Join(t.TempDir(), "test-preview.pdf")
	asset.PreviewStatus = "可预览"
	if err := os.WriteFile(asset.PreviewPath, []byte("unprotected"), 0600); err != nil {
		t.Fatal(err)
	}
	s.fileAssets[m.FileID] = asset
	scope.MaterialIDs = []string{m.ID}
	if _, err = s.MaterialDownloadSelection(p, scope); err == nil {
		t.Fatal("second chapter already open")
	}
	s.trialLessons = []learning.TrialLesson{{CustomerID: p.CustomerID, GuardianID: p.GuardianID, StudentID: p.StudentID, CourseID: m.CourseID, LessonID: m.LessonID, GrantID: "first-grant"}}
	return s, p, scope
}

func TestStudentTrialDownloadRechecksWorkerAndRetry(t *testing.T) {
	for _, phase := range []string{"queued", "processing", "failed", "unlinked", "legacy"} {
		t.Run(phase, func(t *testing.T) {
			s, p, scope := trialDownloadFixture(t)
			job, err := s.CreateMaterialDownload(p, scope)
			if err != nil {
				t.Fatal(err)
			}
			other := p
			other.CustomerID = "other"
			if len(s.MaterialDownloads(other)) != 0 {
				t.Fatal("another customer sees job")
			}
			if _, err := s.CreateMaterialDownload(other, scope); err == nil {
				t.Fatal("other customer created trial job")
			}
			if phase == "legacy" {
				old := storeDownloadJob(job)
				old.TrialGrants, old.CustomerID, old.AuthMethod = nil, "", ""
				s.materialDownloads[0] = old.restore()
				if _, _, ok, err := s.ClaimMaterialDownload(); ok || err != nil {
					t.Fatal("legacy task gained trial access", err)
				}
				if _, err := s.RetryMaterialDownload(p, job.ID); err == nil {
					t.Fatal("legacy task retried using new access")
				}
				return
			}
			if phase == "queued" || phase == "unlinked" {
				if phase == "queued" {
					s.trialLessons = nil
				} else {
					for i, r := range s.guardianStudents {
						if r.GuardianID == p.GuardianID {
							s.guardianStudents[i].Status = "已解绑"
						}
					}
				}
				if _, _, ok, err := s.ClaimMaterialDownload(); ok || err != nil || s.materialDownloads[0].Status != "失败" {
					t.Fatal("revoked task claimed", err)
				}
				return
			}
			if _, _, ok, err := s.ClaimMaterialDownload(); !ok || err != nil {
				t.Fatal("claim", err)
			}
			if phase == "failed" {
				if err := s.FinishMaterialDownload(job.ID, "", "failed"); err != nil {
					t.Fatal(err)
				}
				next, err := s.RetryMaterialDownload(p, job.ID)
				if err != nil || next.ID == job.ID || next.Items[0].TrialGrantID != "first-grant" {
					t.Fatal("valid retry", err)
				}
				s.trialLessons[0].GrantID = "another-grant"
				if _, err := s.RetryMaterialDownload(p, job.ID); err == nil {
					t.Fatal("retry resurrected revoked grant")
				}
				return
			}
			s.trialLessons = nil
			if err := s.FinishMaterialDownload(job.ID, "/unused.zip", ""); err == nil || s.materialDownloads[0].Status != "失败" {
				t.Fatal("finish did not persist denial")
			}
		})
	}
}

func TestStudentTrialDownloadPickupAfterRecoveryAndRegrant(t *testing.T) {
	s, p, scope := trialDownloadFixture(t)
	m := s.materials[1]
	root := filepath.Dir(s.fileAssets[m.FileID].PreviewPath)
	// Use local stand-ins to verify the protected output is selected. Actual PDF rendering is tested separately.
	for binary, script := range map[string]string{
		"gs": `for arg in "$@"; do case "$arg" in -sOutputFile=*) output=${arg#*=};; esac; done
printf 'stamped' > "$output"`,
		"qpdf": `for arg in "$@"; do source="$target"; target="$arg"; done
test "$(/bin/cat "$source")" = stamped || exit 1
printf 'protected' > "$target"`,
	} {
		if err := os.WriteFile(filepath.Join(root, binary), []byte("#!/bin/sh\n"+script+"\n"), 0700); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("PATH", root)
	job, err := s.CreateMaterialDownload(p, scope)
	if err != nil {
		t.Fatal(err)
	}
	if _, files, ok, err := s.ClaimMaterialDownload(); !ok || err != nil || files[0].WatermarkStampText == "" {
		t.Fatal("missing watermark", err)
	}
	raw, err := json.Marshal(storeDownloadJob(s.materialDownloads[0]))
	if err != nil {
		t.Fatal(err)
	}
	var stored storedDownloadJob
	if err = json.Unmarshal(raw, &stored); err != nil {
		t.Fatal(err)
	}
	s.materialDownloads[0] = stored.restore()
	if err = s.RecoverMaterialDownloads(); err != nil {
		t.Fatal(err)
	}
	svc := learningapp.NewService(s)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { defer close(done); handler.NewMaterialDownloadWorker(svc, root).Run(ctx) }()
	defer func() { cancel(); <-done }()
	deadline := time.Now().Add(3 * time.Second)
	for s.MaterialDownloads(p)[0].Status == "准备中" || s.MaterialDownloads(p)[0].Status == "打包中" {
		if time.Now().After(deadline) {
			t.Fatal("timeout")
		}
		time.Sleep(time.Millisecond * 5)
	}
	cancel()
	<-done
	archive, err := s.MaterialDownloadArchive(p, job.ID)
	if err != nil {
		t.Fatal("recovered job", s.MaterialDownloads(p)[0].Status, err)
	}
	z, err := zip.OpenReader(archive)
	if err != nil {
		t.Fatal(err)
	}
	defer z.Close()
	protected := false
	for _, f := range z.File {
		r, err := f.Open()
		if err != nil {
			t.Fatal(err)
		}
		b, err := io.ReadAll(r)
		r.Close()
		if err != nil {
			t.Fatal(err)
		}
		if strings.Contains(string(b), "first-grant") || strings.Contains(string(b), "unprotected") {
			t.Fatal("private grant or preview leaked")
		}
		if strings.HasSuffix(f.Name, ".pdf") && string(b) == "protected" {
			protected = true
		}
	}
	if !protected {
		t.Fatal("protected PDF missing")
	}
	h := handler.NewLearningHandler(svc, nil, nil, false, false, root)
	engine := gin.New()
	engine.Use(func(c *gin.Context) { c.Set(middleware.PrincipalKey, p) })
	engine.POST("/sessions", h.CreateDownloadPickup)
	engine.POST("/sessions/:challenge/confirm", h.ConfirmDownloadPickup)
	engine.GET("/sessions/:challenge", h.DownloadPickupStatus)
	engine.GET("/sessions/:challenge/archive", h.DownloadPickupArchive)
	engine.GET("/api/student/materials/:id/download", h.StudentMaterialDownload)
	engine.GET("/api/student/materials/:id/preview", h.StudentMaterialPreview)
	engine.GET("/api/student/materials/:id/preview/pages", h.StudentMaterialPreviewPages)
	var session struct {
		Data struct{ Challenge, BrowserKey string }
	}
	call := func(method, path string, want int) []byte {
		req := httptest.NewRequest(method, path, strings.NewReader(`{"jobId":"`+job.ID+`"}`))
		req.Header.Set("Authorization", "Bearer "+session.Data.BrowserKey)
		rec := httptest.NewRecorder()
		engine.ServeHTTP(rec, req)
		if rec.Code != want {
			t.Fatalf("%s: want %d, got %d: %s", path, want, rec.Code, rec.Body.String())
		}
		return rec.Body.Bytes()
	}
	if err = json.Unmarshal(call(http.MethodPost, "/sessions", 200), &session); err != nil {
		t.Fatal(err)
	}
	base := "/sessions/" + session.Data.Challenge
	call(http.MethodPost, base+"/confirm", 200)
	call(http.MethodGet, base, 200)
	call(http.MethodGet, base+"/archive", 200)
	visible, err := s.StudentMaterial(p, m.ID)
	if err != nil {
		t.Fatal(err)
	}
	if string(call(http.MethodGet, visible.DownloadURL, 200)) != "protected" {
		t.Fatal("wrong PDF")
	}
	call(http.MethodGet, strings.Split(visible.DownloadURL, "?")[0], 403)
	call(http.MethodGet, visible.PreviewURL, 200)
	pages := strings.Replace(visible.PreviewURL, "/preview?", "/preview/pages?", 1)
	call(http.MethodGet, pages, 200)
	detail, err := s.TrialDetail(p.CustomerID)
	if err != nil {
		t.Fatal(err)
	}
	empty, err := s.SaveTrial("test", p.CustomerID, learning.TrialChange{Version: detail.Version, ClearAll: true})
	if err != nil {
		t.Fatal(err)
	}
	call(http.MethodGet, base, 403)
	call(http.MethodGet, base+"/archive", 403)
	call(http.MethodGet, visible.DownloadURL, 403)
	_, err = s.SaveTrial("test", p.CustomerID, learning.TrialChange{Version: empty.Version, StudentID: p.StudentID, Lessons: []learning.TrialSelection{{CourseID: m.CourseID, LessonID: m.LessonID}}})
	if err != nil {
		t.Fatal(err)
	}
	call(http.MethodGet, base, 403)
	call(http.MethodGet, base+"/archive", 403)
	call(http.MethodPost, base+"/confirm", 400)
	call(http.MethodGet, visible.DownloadURL, 403)
	call(http.MethodGet, visible.PreviewURL, 403)
	call(http.MethodGet, pages, 403)
	current, err := s.StudentMaterial(p, m.ID)
	if err != nil {
		t.Fatal(err)
	}
	call(http.MethodGet, current.DownloadURL, 200)
	if _, err = s.CreateMaterialDownload(p, scope); err != nil {
		t.Fatal("new access", err)
	}
}

func TestStudentTrialDownloadMixedArchiveKeepsOtherRights(t *testing.T) {
	s, p, scope := trialDownloadFixture(t)
	first, second := s.materials[0], s.materials[1]
	s.materials[0].AllowDownload = true
	a := s.fileAssets[first.FileID]
	a.PreviewStatus, a.PreviewPath = "可预览", "/controlled/first-preview.pdf"
	s.fileAssets[first.FileID] = a
	access := s.trialLessons[0]
	access.GrantID, access.LessonID = "other-grant", first.LessonID
	s.trialLessons = append(s.trialLessons, access)
	scope.MaterialIDs = nil
	mixed, err := s.CreateMaterialDownload(p, scope)
	if err != nil || mixed.Count != 2 {
		t.Fatal("expected two chapters", err)
	}
	scope.MaterialIDs = []string{first.ID}
	kept, err := s.CreateMaterialDownload(p, scope)
	if err != nil {
		t.Fatal(err)
	}
	for _, job := range []learning.MaterialDownloadJob{mixed, kept} {
		claimed, _, ok, err := s.ClaimMaterialDownload()
		if !ok || err != nil || claimed.ID != job.ID {
			t.Fatal("claim", err)
		}
		if err = s.FinishMaterialDownload(job.ID, "/controlled/test.zip", ""); err != nil {
			t.Fatal(err)
		}
	}
	s.trialLessons = s.trialLessons[1:]
	if _, err = s.MaterialDownloadArchive(p, mixed.ID); err == nil {
		t.Fatal("mixed pack survived partial revocation")
	}
	if _, err = s.MaterialDownloadArchive(p, kept.ID); err != nil {
		t.Fatal("other chapter lost", err)
	}
	if _, err = s.CreateDirectGrant("test", learning.DirectGrantCreateRequest{StudentID: p.StudentID, LearningSpaceIDs: []string{first.LearningSpaceID}, ContentTypeCodes: []string{"course", "handout", "download"}, StartsAt: time.Now().AddDate(0, 0, -1).Format("2006-01-02"), EndsAt: time.Now().AddDate(0, 1, 0).Format("2006-01-02")}); err != nil {
		t.Fatal(err)
	}
	if _, err = s.MaterialDownloadArchive(p, mixed.ID); err == nil {
		t.Fatal("purchase revived revoked pack")
	}
	scope.MaterialIDs = []string{first.ID, second.ID}
	regular, err := s.CreateMaterialDownload(p, scope)
	if err != nil || regular.CustomerID != "" || regular.Items[0].TrialGrantID != "" || regular.Items[1].TrialGrantID != "" {
		t.Fatal("purchase did not take precedence", err)
	}
	s.trialLessons = nil
	if _, _, ok, err := s.ClaimMaterialDownload(); !ok || err != nil {
		t.Fatal("ordinary job blocked by trial revocation", err)
	}
}
