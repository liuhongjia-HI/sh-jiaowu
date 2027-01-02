package handler

import (
	"errors"
	"github.com/gin-gonic/gin"
	"starline/learning-api/internal/domain/learning"
	"starline/learning-api/internal/interfaces/http/middleware"
)

func (h *LearningHandler) TrialCustomers(c *gin.Context) {
	var req struct {
		Keyword  string `json:"keyword"`
		Trial    string `json:"trial"`
		Page     int    `json:"page"`
		PageSize int    `json:"pageSize"`
	}
	if c.ShouldBindJSON(&req) != nil || len(req.Keyword) > 256 || req.Page < 0 || req.Page > 1000000 || req.PageSize < 0 || req.PageSize > 100 {
		BadRequest(c, "查询参数无效")
		return
	}
	customerResponse(c, h.service.CustomerTrials().TrialCustomers(req.Keyword, req.Trial == "active", req.Page, req.PageSize), nil)
}
func (h *LearningHandler) TrialDetail(c *gin.Context) {
	d, e := h.service.CustomerTrials().TrialDetail(c.Param("id"))
	if e != nil {
		BadRequest(c, "无法加载客户，请核对微信关联")
		return
	}
	customerResponse(c, d, nil)
}
func (h *LearningHandler) SaveTrial(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	var req learning.TrialChange
	if c.ShouldBindJSON(&req) != nil || req.Version == "" {
		BadRequest(c, "请核对选择范围")
		return
	}
	p, _ := middleware.CurrentPrincipal(c)
	operator := middleware.AuditOperatorLabel(p.Name, p.UserID, c.ClientIP(), c.Request.UserAgent())
	d, e := h.service.CustomerTrials().SaveTrial(operator, c.Param("id"), req)
	if errors.Is(e, learning.ErrTrialConflict) {
		c.JSON(409, gin.H{"code": 409, "message": e.Error(), "data": d})
		return
	}
	if e != nil {
		BadRequest(c, "无法确认保存结果，请重新加载并核对学生和章节")
		return
	}
	customerResponse(c, d, nil)
}
