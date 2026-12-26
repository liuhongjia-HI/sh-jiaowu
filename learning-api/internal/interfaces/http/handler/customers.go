package handler

import (
	"errors"
	"github.com/gin-gonic/gin"
	"starline/learning-api/internal/domain/learning"
	"starline/learning-api/internal/interfaces/http/middleware"
	"strings"
)

func customerResponse(c *gin.Context, v any, err error) {
	c.Header("Cache-Control", "no-store")
	if err == nil {
		OK(c, v)
		return
	}
	code, msg := 500, "客户服务暂不可用"
	switch {
	case errors.Is(err, learning.ErrCustomerConflict):
		code, msg = 409, err.Error()
	case errors.Is(err, learning.ErrCustomerDenied):
		code, msg = 403, err.Error()
	case errors.Is(err, learning.ErrCustomerMissing):
		code, msg = 404, err.Error()
	}
	c.JSON(code, gin.H{"code": code, "message": msg, "data": nil})
}
func (h *LearningHandler) CustomerSearch(c *gin.Context) {
	var req learning.CustomerSearch
	if c.ShouldBindJSON(&req) != nil || len(req.Keyword) > 256 || req.Page < 0 || req.Page > 1000000 || req.PageSize < 0 || req.PageSize > 100 || (req.Source != "" && req.Source != "all" && req.Source != "registered" && req.Source != "history") {
		BadRequest(c, "查询参数无效")
		return
	}
	v, e := h.service.Customers().SearchCustomers(req)
	customerResponse(c, v, e)
}
func (h *LearningHandler) CustomerDetail(c *gin.Context) {
	v, e := h.service.Customers().CustomerDetail(c.Param("id"))
	customerResponse(c, v, e)
}
func (h *LearningHandler) SetCourseAdmin(c *gin.Context) {
	var req struct {
		Enabled *bool   `json:"isCourseAdmin"`
		Tag     *string `json:"stateTag"`
	}
	if c.ShouldBindJSON(&req) != nil || req.Enabled == nil || req.Tag == nil {
		BadRequest(c, "请核对客户身份及状态")
		return
	}
	p, _ := middleware.CurrentPrincipal(c)
	operator := middleware.AuditOperatorLabel(p.Name, p.UserID, c.ClientIP(), c.Request.UserAgent())
	v, e := h.service.Customers().SetCourseAdmin(operator, c.Param("id"), *req.Tag, *req.Enabled)
	if errors.Is(e, learning.ErrCustomerConflict) {
		c.JSON(409, gin.H{"code": 409, "message": e.Error(), "data": v})
		return
	}
	customerResponse(c, v, e)
}
func (h *LearningHandler) DemoStatus(c *gin.Context) {
	p, _ := middleware.CurrentPrincipal(c)
	v, e := h.service.Customers().DemoStatus(p)
	customerResponse(c, v, e)
}
func (h *LearningHandler) VerifyCustomer(c *gin.Context) {
	var req struct {
		Code      string `json:"code"`
		PhoneCode string `json:"phoneCode"`
	}
	if c.ShouldBindJSON(&req) != nil || strings.TrimSpace(req.Code) == "" || strings.TrimSpace(req.PhoneCode) == "" {
		BadRequest(c, "请重新核验微信身份")
		return
	}
	p, _ := middleware.CurrentPrincipal(c)
	v, e := h.service.Customers().VerifyCustomer(p, req.Code, req.PhoneCode)
	customerResponse(c, v, e)
}
