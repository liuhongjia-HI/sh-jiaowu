package handler

import (
	"fmt"
	"net/http"
	"os"
	"strconv"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"starline/learning-api/internal/application/learningapp"
	"starline/learning-api/internal/domain/learning"
	"starline/learning-api/internal/interfaces/http/middleware"
)

type demoEndpoint func(*gin.Context, learning.Principal, learningapp.DemoContentRepository)

func (h *LearningHandler) RegisterDemoContent(g *gin.RouterGroup) {
	// Only these routes receive demo access. Never attach it to ordinary student routes.
	guard := func(run demoEndpoint) gin.HandlerFunc {
		return func(c *gin.Context) {
			c.Header("Cache-Control", "private, no-store")
			p, ok := middleware.CurrentPrincipal(c)
			if !ok {
				Unauthorized(c, "请先登录")
				return
			}
			repo, ok := h.service.DemoContent()
			if !ok || !h.service.DemoAllowed(p) {
				Forbidden(c, "演示权限已结束")
				return
			}
			run(c, p, repo)
		}
	}
	g.GET("/options", guard(func(c *gin.Context, p learning.Principal, repo learningapp.DemoContentRepository) {
		OK(c, repo.DemoOptions(p.StudentID))
	}))
	g.GET("/study", guard(func(c *gin.Context, p learning.Principal, repo learningapp.DemoContentRepository) {
		var scope learning.DemoScope
		if c.ShouldBindQuery(&scope) != nil {
			BadRequest(c, "请选择年级、学期、阶段和班型")
			return
		}
		result, ok := repo.DemoStudy(scope)
		if !ok {
			BadRequest(c, "该课程范围暂不可用")
			return
		}
		OK(c, result)
	}))
	g.GET("/study/:courseId", guard(func(c *gin.Context, p learning.Principal, repo learningapp.DemoContentRepository) {
		result, ok := repo.DemoCourse(p.CustomerID, c.Param("courseId"))
		if !ok {
			demoNotFound(c)
			return
		}
		OK(c, result)
	}))
	g.GET("/materials/:id", guard(h.demoResource("material", "detail")))
	g.GET("/materials/:id/preview", guard(h.demoResource("material", "preview")))
	g.GET("/materials/:id/preview/pages", guard(h.demoResource("material", "pages")))
	g.GET("/materials/:id/preview/pages/:page", guard(h.demoResource("material", "page")))
	g.GET("/materials/:id/download", guard(h.demoResource("material", "download")))
	g.GET("/homework/:id", guard(h.demoResource("homework", "detail")))
	g.GET("/homework/:id/download", guard(h.demoResource("homework", "download")))
	g.POST("/homework/:id/check", guard(h.demoResource("homework", "check")))
	g.POST("/security/events", guard(h.demoSecurityEvents()))
}

func demoNotFound(c *gin.Context) {
	c.JSON(http.StatusNotFound, gin.H{"code": 404, "message": "演示内容不存在或已下架", "data": nil})
}

func (h *LearningHandler) demoResource(kind, action string) demoEndpoint {
	return func(c *gin.Context, p learning.Principal, repo learningapp.DemoContentRepository) {
		id, courseID := c.Param("id"), c.Query("courseId")
		result, ok := repo.DemoResource(p.CustomerID, kind, id, courseID)
		if !ok {
			demoNotFound(c)
			return
		}
		switch action {
		case "detail":
			if result.Material != nil {
				OK(c, result.Material)
			} else {
				OK(c, result.Homework)
			}
			return
		case "check":
			var req learning.SubmissionRequest
			c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 256<<10)
			if c.ShouldBindJSON(&req) != nil || (req.HomeworkID != "" && req.HomeworkID != id) {
				BadRequest(c, "试答参数不正确")
				return
			}
			check, err := repo.DemoCheck(*result.Homework, req.Answers)
			if err != nil {
				BadRequest(c, err.Error())
				return
			}
			OK(c, check)
			return
		case "pages":
			OK(c, studentPreviewPagesMetadataWithPDFFallback(c.Request.Context(), result.Asset))
			return
		}
		if action == "download" && !demoDownloadable(result) {
			demoNotFound(c)
			return
		}
		a := result.Asset
		if a.PreviewStatus != "可预览" || a.PreviewPath == "" || a.WatermarkStampText == "" {
			BadRequest(c, "正在准备预览，请稍后重试")
			return
		}
		if _, err := os.Stat(a.PreviewPath); err != nil {
			BadRequest(c, "正在准备预览，请稍后重试")
			return
		}
		path, err := demoWatermarkedFile(c, a, action)
		if err != nil {
			if !c.Writer.Written() {
				secureWatermarkFailure(c, err)
			}
			return
		}
		defer os.Remove(path)
		// Rendering can take seconds. Re-resolve both the document and the session.
		current, ok := repo.DemoResource(p.CustomerID, kind, id, courseID)
		if !ok || current.Asset.ID != a.ID || current.Asset.PreviewStatus != "可预览" || current.Asset.PreviewPath != a.PreviewPath || (action == "download" && !demoDownloadable(current)) {
			demoNotFound(c)
			return
		}
		if !h.service.DemoAllowed(p) {
			Forbidden(c, "演示权限已结束")
			return
		}
		if action == "download" {
			name := studentWatermarkedFileName(a.FileName)
			if kind == "homework" {
				name = studentWatermarkedHomeworkFileName(a.FileName)
			}
			c.FileAttachment(path, name)
			return
		}
		if action == "preview" {
			c.Header("Content-Disposition", "inline; filename=\"secure-preview.pdf\"")
		}
		c.File(path)
	}
}

func demoDownloadable(result learning.DemoResource) bool {
	return result.Material != nil && result.Material.AllowDownload || result.Homework != nil && result.Homework.AllowDownload
}

func demoWatermarkedFile(c *gin.Context, a learning.FileAsset, action string) (string, error) {
	if action != "page" {
		return makeWatermarkedPDF(c.Request.Context(), a)
	}
	page, err := strconv.Atoi(c.Param("page"))
	count, countErr := studentPreviewPageCount(c.Request.Context(), a)
	if err != nil || countErr != nil || page < 1 || page > count {
		BadRequest(c, "页码不正确或课件正在生成")
		return "", fmt.Errorf("invalid demo page")
	}
	file, err := os.CreateTemp("", "starline-demo-watermark-*.jpg")
	if err != nil {
		return "", err
	}
	path := file.Name()
	if err = file.Close(); err == nil {
		err = rasterizeWatermarkedPDFPage(c.Request.Context(), a.PreviewPath, path, page, a.WatermarkStampText)
	}
	if err != nil {
		os.Remove(path)
		return "", err
	}
	return path, nil
}

// Collect only recognized capture signals and identifiers resolved by the server.
// Never persist client page URLs, free text or exercise answers.
func (h *LearningHandler) demoSecurityEvents() demoEndpoint {
	var mu sync.Mutex
	var minute int64
	counts := map[string]int{}
	return func(c *gin.Context, p learning.Principal, repo learningapp.DemoContentRepository) {
		mu.Lock()
		if now := time.Now().Unix() / 60; minute != now {
			minute = now
			clear(counts)
		}
		counts[p.CustomerID]++
		exceeded := counts[p.CustomerID] > 120
		mu.Unlock()
		if exceeded {
			c.JSON(429, gin.H{"code": 429, "message": "操作过于频繁", "data": nil})
			return
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4096)
		var req learning.SecurityEventRequest
		if c.ShouldBindJSON(&req) != nil || req.TargetID == "" {
			BadRequest(c, "请选择安全事件和资源")
			return
		}
		switch req.EventType {
		case "screenshot", "content_view", "screen_recording_start", "screen_recording_end", "capture_protection_restore_failed", "capture_protection_unsupported", "capture_protection_enabled", "capture_protection_failed", "recording_detection_enabled", "recording_detection_failed", "recording_detection_unsupported":
		default:
			BadRequest(c, "不支持的安全事件")
			return
		}
		result, ok := repo.DemoResource(p.CustomerID, req.TargetType, req.TargetID, c.Query("courseId"))
		if !ok {
			demoNotFound(c)
			return
		}
		detail := fmt.Sprintf("source=demo; eventType=%s; targetType=%s; targetId=%s; watermark=%s", req.EventType, req.TargetType, req.TargetID, result.Asset.WatermarkStampText)
		if err := h.service.RecordSecurityEvent("演示客户 "+p.CustomerID, "内容防盗版风控", req.TargetID, detail); err != nil {
			c.JSON(503, gin.H{"code": 503, "message": "安全记录暂不可用", "data": nil})
			return
		}
		OK(c, gin.H{"recorded": true})
	}
}
