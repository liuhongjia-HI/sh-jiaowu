package store

import (
	"database/sql"
	"errors"
	"sort"
	"starline/learning-api/internal/domain/learning"
	"strings"
	"time"
)

func beijingLogin(value string) string {
	t, err := time.Parse(customerTime, value)
	if err != nil || value == unknownLogin {
		return ""
	}
	return t.In(time.FixedZone("CST", 8*3600)).Format("2006-01-02 15:04:05")
}

func (s *MemoryStore) customerView(c customer, keyword string) (learning.Customer, bool) {
	g, children, ok := s.customerFamily(c.open)
	item := learning.Customer{CustomerID: c.id, Nickname: g.Nickname, Students: []learning.CustomerStudent{}, FirstLoginAt: beijingLogin(c.first), LastLoginAt: beijingLogin(c.last), IsCourseAdmin: c.admin, StateTag: s.customerDigest("customer-state-v1", c.app, c.id, c.open, g.ID, g.Phone, c.guardian, c.tag), ChangedBy: c.changedBy, ChangedAt: c.changedAt}
	if item.Nickname == "" {
		item.Nickname = g.Name
	}
	if len(g.Phone) == 11 && strings.Trim(g.Phone, "0123456789") == "" {
		item.MaskedPhone = maskPhone(g.Phone)
	} else if len(g.Phone) > 4 && strings.Trim(g.Phone, "0123456789") == "" {
		item.MaskedPhone = "****" + g.Phone[len(g.Phone)-4:]
	}
	keyword = strings.ToLower(strings.TrimSpace(keyword))
	match := keyword == "" || strings.Contains(strings.ToLower(item.Nickname), keyword) || strings.Contains(c.id, keyword) || keyword == g.Phone || len(keyword) == 4 && strings.HasSuffix(g.Phone, keyword)
	for _, child := range children {
		applyDerivedGrade(&child, s.configuredAcademicYear())
		item.Students = append(item.Students, learning.CustomerStudent{Name: child.Name, Grade: child.Grade})
		match = match || strings.Contains(strings.ToLower(child.Name), keyword)
	}
	switch {
	case !ok || len(c.open) > 128 || len(c.app) > 64 || (c.guardian != "" && (c.guardian != g.ID || c.tag == "")):
		item.Reason = "暂无有效的在读学生关联"
	case !demoEnabled():
		item.Reason = "课程演示功能未开启"
	default:
		item.CanGrant = !c.admin
	}
	return item, match
}

func (s *MemoryStore) customerList(source, id string) ([]customer, error) {
	var list []customer
	if s.miniAppID == "" {
		return list, nil
	}
	if s.db != nil {
		q := `SELECT c.id,c.open_id,COALESCE(c.verified_guardian_id,''),c.is_course_admin,CAST(c.first_login_at AS CHAR),CAST(c.last_login_at AS CHAR),
 COALESCE(l.external_id,''),COALESCE(l.operator_name,''),COALESCE(DATE_FORMAT(l.created_at,'%Y-%m-%d %H:%i:%s'),'')
 FROM mini_program_customers c LEFT JOIN operation_logs l ON l.id=(SELECT MAX(a.id) FROM operation_logs a WHERE a.target=c.id AND a.action=?)
 WHERE c.app_id=?`
		args := []any{customerAction, s.miniAppID}
		if id != "" {
			q += " AND c.id=?"
			args = append(args, id)
		}
		rows, err := s.db.Query(q, args...)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		for rows.Next() {
			var c customer
			c.app = s.miniAppID
			if err = rows.Scan(&c.id, &c.open, &c.guardian, &c.admin, &c.first, &c.last, &c.tag, &c.changedBy, &c.changedAt); err != nil {
				return nil, err
			}
			list = append(list, c)
		}
		if err = rows.Err(); err != nil {
			return nil, err
		}
	} else {
		for _, c := range s.localCustomers {
			if c.app == s.miniAppID && (id == "" || c.id == id) {
				list = append(list, c)
			}
		}
	}
	if source == "" || source == "all" || source == "history" {
		seen := map[string]bool{"": true}
		for _, c := range list {
			seen[c.open] = true
		}
		if source == "history" {
			history := list[:0]
			for _, c := range list {
				if c.last == unknownLogin {
					history = append(history, c)
				}
			}
			list = history
		}
		add := func(open string) {
			if !seen[open] && !strings.HasPrefix(open, "demo-") && open != "bootstrap-super" {
				seen[open] = true
				list = append(list, customer{id: s.wechatCustomerID(open), app: s.miniAppID, open: open, first: unknownLogin, last: unknownLogin})
			}
		}
		for _, g := range s.guardians {
			add(g.OpenID)
		}
		for _, u := range s.users {
			add(u.OpenID)
		}
	}
	sort.Slice(list, func(i, j int) bool {
		a, b := list[i], list[j]
		if a.last == unknownLogin && b.last == unknownLogin {
			return a.open < b.open
		}
		if a.last == b.last {
			return a.id < b.id
		}
		return a.last > b.last
	})
	return list, nil
}

func (s *MemoryStore) SearchCustomers(q learning.CustomerSearch) (learning.CustomerPage, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := learning.CustomerPage{Items: []learning.Customer{}}
	list, err := s.customerList(q.Source, "")
	if err != nil {
		return out, err
	}
	if q.Page < 1 {
		q.Page = 1
	}
	if q.PageSize < 1 || q.PageSize > 100 {
		q.PageSize = 20
	}
	for _, c := range list {
		if q.Identity == "admin" && !c.admin || q.Identity == "normal" && c.admin {
			continue
		}
		item, match := s.customerView(c, q.Keyword)
		if !match || q.Source == "registered" && c.last == unknownLogin {
			continue
		}
		if out.Total >= (q.Page-1)*q.PageSize && len(out.Items) < q.PageSize {
			out.Items = append(out.Items, item)
		}
		out.Total++
	}
	return out, nil
}
func (s *MemoryStore) CustomerDetail(id string) (learning.Customer, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.customerDetailLocked(id)
}
func (s *MemoryStore) customerDetailLocked(id string) (learning.Customer, error) {
	if id == "" {
		return learning.Customer{}, learning.ErrCustomerMissing
	}
	rows, err := s.customerList("registered", id)
	if err != nil {
		return learning.Customer{}, err
	}
	if len(rows) == 0 {
		if c, ok := s.historicalCustomer(id); ok {
			v, _ := s.customerView(c, "")
			return v, nil
		}
	}
	if len(rows) != 1 {
		return learning.Customer{}, learning.ErrCustomerMissing
	}
	v, _ := s.customerView(rows[0], "")
	return v, nil
}

// Only a guardian binding can become an administrator. A users-only
// historical entry remains visible but cannot be granted access.
func (s *MemoryStore) historicalCustomer(id string) (customer, bool) {
	for _, g := range s.guardians {
		open := g.OpenID
		if s.miniAppID != "" && open != "" && !strings.HasPrefix(open, "demo-") && open != "bootstrap-super" && s.wechatCustomerID(open) == id {
			return customer{id: id, app: s.miniAppID, open: open, first: unknownLogin, last: unknownLogin}, true
		}
	}
	return customer{}, false
}

func (s *MemoryStore) SetCourseAdmin(operator, id, tag string, enabled bool) (learning.Customer, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	err := persistentMutationError(s, func(w *MemoryStore) error {
		w.customerWrite = func(tx *sql.Tx) error {
			c, e := w.customerByID(tx, id)
			historical := errors.Is(e, learning.ErrCustomerMissing)
			if historical && enabled {
				if candidate, ok := w.historicalCustomer(id); ok {
					c, e = candidate, nil
				}
			}
			if e != nil {
				return e
			}
			if e = w.readCustomerAudit(tx, &c); e != nil {
				return e
			}
			if c.admin == enabled {
				return nil
			}
			view, _ := w.customerView(c, "")
			if view.StateTag != tag {
				return learning.ErrCustomerConflict
			}
			detail := "取消小程序管理员，恢复普通学习权限"
			if enabled {
				g, _, _ := w.customerFamily(c.open)
				c.guardian = g.ID
				if !view.CanGrant || !w.liveCustomerLink(tx, c, nil) {
					return learning.ErrCustomerDenied
				}
				if historical && tx != nil {
					// A concurrent login may have created the same identity. Never
					// overwrite a different ID or binding using an old confirmation.
					_, err := tx.Exec(`INSERT INTO mini_program_customers (id,app_id,open_id,first_login_at,last_login_at,updated_at)
 VALUES (?,?,?,?,?,UTC_TIMESTAMP(3)) ON DUPLICATE KEY UPDATE id=id`, c.id, c.app, c.open, unknownLogin, unknownLogin)
					if err != nil {
						return err
					}
					stored, err := w.customerByID(tx, id)
					if err != nil || stored.open != c.open || stored.admin || stored.guardian != "" {
						return learning.ErrCustomerConflict
					}
				}
				detail = "设为小程序管理员，开放已发布课程演示"
			}
			c.admin = enabled
			return w.saveCustomerState(tx, c, operator, detail)
		}
		return nil
	})
	if err != nil && !errors.Is(err, learning.ErrCustomerConflict) {
		return learning.Customer{}, err
	}
	item, e := s.customerDetailLocked(id)
	if e != nil {
		return item, e
	}
	return item, err
}
