package learning

import "errors"

var ErrCustomerConflict = errors.New("客户状态已变化，请刷新后重新确认")
var ErrCustomerMissing = errors.New("客户不存在")
var ErrCustomerDenied = errors.New("当前微信没有有效学生关联或演示功能未开启")

type CustomerSearch struct {
	Keyword  string `json:"keyword"`
	Source   string `json:"source"`
	Identity string `json:"identity"`
	Page     int    `json:"page"`
	PageSize int    `json:"pageSize"`
}
type CustomerStudent struct {
	Name  string `json:"name"`
	Grade string `json:"grade"`
}
type Customer struct {
	CustomerID    string            `json:"customerId"`
	Nickname      string            `json:"nickname"`
	MaskedPhone   string            `json:"maskedPhone"`
	Students      []CustomerStudent `json:"students"`
	FirstLoginAt  string            `json:"firstLoginAt"`
	LastLoginAt   string            `json:"lastLoginAt"`
	IsCourseAdmin bool              `json:"isCourseAdmin"`
	CanGrant      bool              `json:"canGrant"`
	Reason        string            `json:"reason"`
	StateTag      string            `json:"stateTag"`
	ChangedAt     string            `json:"changedAt"`
	ChangedBy     string            `json:"changedBy"`
}
type CustomerPage struct {
	Items []Customer `json:"items"`
	Total int        `json:"total"`
}
type DemoStatus struct {
	CustomerID string `json:"customerId"`
	CanDemo    bool   `json:"canDemo"`
}
