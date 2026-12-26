package store

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"log"
	"os"

	"starline/learning-api/internal/domain/learning"
	"strings"
	"time"
)

const customerAction = "小程序客户权限"
const customerTime = "2006-01-02 15:04:05.000"

type customer struct {
	id, app, open, guardian, first, last string
	admin                                bool
	tag, changedBy, changedAt            string
}

func demoEnabled() bool {
	return strings.EqualFold(os.Getenv("MINI_PROGRAM_DEMO_ENABLED"), "true") || os.Getenv("MINI_PROGRAM_DEMO_ENABLED") == "1"
}

// Read UTC as text so the existing application's DSN location never changes it.
const customerColumns = `SELECT id,app_id,open_id,COALESCE(verified_guardian_id,''),is_course_admin,CAST(first_login_at AS CHAR),CAST(last_login_at AS CHAR) FROM mini_program_customers `

type rowScanner interface{ Scan(...any) error }

func scanCustomer(row rowScanner) (customer, error) {
	var c customer
	err := row.Scan(&c.id, &c.app, &c.open, &c.guardian, &c.admin, &c.first, &c.last)
	if errors.Is(err, sql.ErrNoRows) {
		err = learning.ErrCustomerMissing
	}
	return c, err
}

func (s *MemoryStore) customerByID(tx *sql.Tx, id string) (customer, error) {
	if id == "" || s.miniAppID == "" {
		return customer{}, learning.ErrCustomerMissing
	}
	const q = customerColumns + "WHERE app_id=? AND id=?"
	if tx != nil {
		return scanCustomer(tx.QueryRow(q+" FOR UPDATE", s.miniAppID, id))
	}
	if s.db != nil {
		return scanCustomer(s.db.QueryRow(q, s.miniAppID, id))
	}
	c, ok := s.localCustomers[id]
	if !ok || c.app != s.miniAppID {
		return customer{}, learning.ErrCustomerMissing
	}
	return c, nil
}

// Read the previous event under the customer lock, before writing this mutation's log.
func (s *MemoryStore) readCustomerAudit(tx *sql.Tx, c *customer) error {
	if tx == nil && s.db == nil {
		return nil
	}
	const q = `SELECT external_id,operator_name,DATE_FORMAT(created_at,'%Y-%m-%d %H:%i:%s') FROM operation_logs WHERE target=? AND action=? ORDER BY id DESC LIMIT 1`
	var row *sql.Row
	if tx != nil {
		row = tx.QueryRow(q+" FOR UPDATE", c.id, customerAction)
	} else {
		row = s.db.QueryRow(q, c.id, customerAction)
	}
	err := row.Scan(&c.tag, &c.changedBy, &c.changedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	return err
}

func (s *MemoryStore) saveCustomerState(tx *sql.Tx, c customer, operator, detail string) error {
	s.prependLogDetail(operator, customerAction, c.id, detail)
	if tx == nil {
		l := s.logs[0]
		c.tag, c.changedBy, c.changedAt = l.ID, l.Operator, l.Time
		s.localCustomers[c.id] = c
		return nil
	}
	result, err := tx.Exec(`UPDATE mini_program_customers SET verified_guardian_id=NULLIF(?,''),is_course_admin=?,updated_at=UTC_TIMESTAMP(3) WHERE id=? AND app_id=?`, c.guardian, c.admin, c.id, c.app)
	if err != nil {
		return err
	}
	if n, e := result.RowsAffected(); e != nil || n != 1 {
		return learning.ErrCustomerConflict
	}
	return nil
}

func (s *MemoryStore) customerFamily(open string) (learning.Guardian, []learning.Student, bool) {
	var g learning.Guardian
	var children []learning.Student
	if open == "" {
		return g, nil, false
	}
	for _, v := range s.guardians {
		if v.OpenID != open {
			continue
		}
		if g.ID != "" {
			return learning.Guardian{}, nil, false
		}
		g = v
	}
	if g.ID == "" || g.AccountStatus != "正常" || g.Phone == "" {
		return g, nil, false
	}
	for _, r := range s.guardianStudents {
		if r.GuardianID != g.ID || r.Status != learning.GuardianStudentActive {
			continue
		}
		var child learning.Student
		for _, student := range s.students {
			if student.ID == r.StudentID {
				child = student
				break
			}
		}
		ok := child.ID != ""
		u, found := s.findUserByStudentID(r.StudentID)
		if ok && found && child.AccountStatus == "正常" && u.AccountStatus == "正常" && hasRole(u.Roles, learning.RoleStudent) {
			children = append(children, child)
		}
	}
	return g, children, len(children) > 0
}

func (s *MemoryStore) customerMatches(c customer, p learning.Principal, phone string) bool {
	g, children, ok := s.customerFamily(c.open)
	if !ok || g.ID != p.GuardianID || p.AuthMethod != "wechat" || !hasRole(p.Roles, learning.RoleStudent) || (phone != "" && g.Phone != phone) {
		return false
	}
	for _, child := range children {
		if child.ID == p.StudentID {
			u, _ := s.findUserByStudentID(child.ID)
			return u.ID == p.UserID && u.TokenVersion == p.TokenVersion
		}
	}
	return false
}

// Also check persisted bindings for requests served by an instance with older in-memory data.
func (s *MemoryStore) liveCustomerLink(tx *sql.Tx, c customer, p *learning.Principal) bool {
	if tx == nil && s.db == nil {
		return true
	}
	g, _, ok := s.customerFamily(c.open)
	if !ok || g.ID != c.guardian {
		return false
	}
	q := `SELECT g.id FROM guardians g JOIN guardian_students gs ON gs.guardian_id=g.id
 JOIN students st ON st.id=gs.student_id JOIN users u ON u.student_id=st.id
 JOIN user_roles ur ON ur.user_id=u.id AND ur.role_code='student'
 WHERE g.id=? AND BINARY g.open_id=? AND g.phone=? AND g.account_status='正常' AND gs.status='在读'
 AND st.account_status='正常' AND u.account_status='正常'
 AND NOT EXISTS (SELECT 1 FROM guardians other WHERE BINARY other.open_id=? AND other.id<>g.id)`
	args := []any{g.ID, c.open, g.Phone, c.open}
	if p != nil {
		q += " AND st.id=? AND u.id=? AND u.token_version=?"
		args = append(args, p.StudentID, p.UserID, p.TokenVersion)
	}
	var id string
	if tx != nil {
		return tx.QueryRow(q+" LIMIT 1 FOR SHARE", args...).Scan(&id) == nil
	}
	q += " AND EXISTS (SELECT 1 FROM mini_program_customers mc WHERE mc.id=? AND mc.app_id=? AND mc.open_id=? AND mc.verified_guardian_id=g.id AND mc.is_course_admin=1)"
	args = append(args, c.id, c.app, c.open)
	return s.db.QueryRow(q+" LIMIT 1", args...).Scan(&id) == nil
}

type familyProof struct {
	open, phone     string
	active, matched bool
}

// Compare only identity facts in a single pass over each store snapshot.
// Edits to courses, teachers, student grades or login timestamps do not lock customers.
func (s *MemoryStore) familyProofs() map[string]familyProof {
	proofs := make(map[string]familyProof, len(s.guardians))
	if len(s.guardians) == 0 {
		return proofs
	}
	counts := map[string]int{}
	for _, g := range s.guardians {
		counts[g.OpenID]++
	}
	for _, g := range s.guardians {
		if g.OpenID != "" && counts[g.OpenID] == 1 && g.AccountStatus == "正常" && g.Phone != "" {
			proofs[g.ID] = familyProof{open: g.OpenID, phone: g.Phone}
		}
	}
	accounts := map[string]bool{}
	for _, u := range s.users {
		if u.AccountStatus == "正常" && hasRole(u.Roles, learning.RoleStudent) {
			accounts[u.StudentID] = true
		}
	}
	phones := map[string]string{}
	for _, child := range s.students {
		if child.AccountStatus == "正常" && accounts[child.ID] {
			phones[child.ID] = child.Phone
		}
	}
	for _, link := range s.guardianStudents {
		f, found := proofs[link.GuardianID]
		phone, ok := phones[link.StudentID]
		if found && ok && link.Status == learning.GuardianStudentActive {
			f.active = true
			f.matched = f.matched || phone == f.phone
			proofs[link.GuardianID] = f
		}
	}
	return proofs
}
func (s *MemoryStore) invalidatedGuardians(after *MemoryStore) map[string]bool {
	if len(s.guardians) == 0 {
		return nil
	}
	ids := map[string]bool{}
	previous, current := s.familyProofs(), after.familyProofs()
	for _, g := range s.guardians {
		if g.OpenID == "" {
			continue
		}
		a, b := previous[g.ID], current[g.ID]
		if a.active != b.active || (a.active && (a.open != b.open || a.phone != b.phone || a.matched && !b.matched)) {
			ids[g.ID] = true
		}
	}
	return ids
}

func (s *MemoryStore) invalidateCustomers(tx *sql.Tx, after *MemoryStore) error {
	ids := s.invalidatedGuardians(after)
	if len(ids) == 0 {
		return nil
	}
	var customers []customer
	if tx != nil {
		args := make([]any, 0, len(ids))
		for id := range ids {
			args = append(args, id)
		}
		rows, err := tx.Query(customerColumns+"WHERE verified_guardian_id IN (?"+strings.Repeat(",?", len(args)-1)+") ORDER BY id FOR UPDATE", args...)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			c, e := scanCustomer(rows)
			if e != nil {
				return e
			}
			customers = append(customers, c)
		}
		if err = rows.Err(); err != nil {
			return err
		}
	} else {
		for _, c := range s.localCustomers {
			if ids[c.guardian] {
				customers = append(customers, c)
			}
		}
	}
	for _, c := range customers {
		c.admin = false
		c.guardian = ""
		if err := after.saveCustomerState(tx, c, "系统", "绑定或账号失效，清除核验及演示权限"); err != nil {
			return err
		}
	}
	return nil
}

// A successful WeChat exchange alone records login, never phone ownership.
func (s *MemoryStore) recordCustomerLogin(p learning.Principal, open, phone string, sign func(learning.Principal) error) learning.Principal {
	if len(s.miniAppID) > 64 || len(open) > 128 || strings.TrimSpace(open) == "" {
		return p
	}
	raw := make([]byte, 16)
	if _, err := rand.Read(raw); err != nil {
		return p
	}
	id := "wx-" + hex.EncodeToString(raw)
	session := p
	session.AuthMethod = "wechat"
	err := persistentMutationError(s, func(w *MemoryStore) error {
		w.customerWrite = func(tx *sql.Tx) error {
			var c customer
			if tx != nil {
				_, err := tx.Exec(`INSERT INTO mini_program_customers (id,app_id,open_id,first_login_at,last_login_at,updated_at)
 VALUES (?,?,?,UTC_TIMESTAMP(3),UTC_TIMESTAMP(3),UTC_TIMESTAMP(3))
 ON DUPLICATE KEY UPDATE last_login_at=GREATEST(last_login_at,UTC_TIMESTAMP(3)),updated_at=UTC_TIMESTAMP(3)`, id, w.miniAppID, open)
				if err != nil {
					return err
				}
				c, err = scanCustomer(tx.QueryRow(customerColumns+"WHERE app_id=? AND open_id=? FOR UPDATE", w.miniAppID, open))
				if err != nil {
					return err
				}
			} else {
				now := time.Now().UTC().Format(customerTime)
				c = customer{id: id, app: w.miniAppID, open: open, first: now}
				for _, v := range w.localCustomers {
					if v.app == c.app && v.open == open {
						c = v
						break
					}
				}
				c.last = now
				w.localCustomers[c.id] = c
			}
			session.CustomerID = c.id
			if phone != "" && c.guardian == "" && w.customerMatches(c, session, phone) {
				c.guardian = session.GuardianID
				if w.liveCustomerLink(tx, c, &session) {
					if err := w.saveCustomerState(tx, c, "微信用户", "微信手机号核验通过"); err != nil {
						return err
					}
				}
			}
			if sign != nil {
				return sign(session)
			}
			return nil
		}
		return nil
	})
	if err != nil {
		log.Print("event=customer_registration_failed")
		return p
	}
	return session
}

func (s *MemoryStore) DemoStatus(p learning.Principal) (learning.DemoStatus, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var out learning.DemoStatus
	if p.CustomerID == "" || p.AuthMethod != "wechat" {
		return out, nil
	}
	c, err := s.customerByID(nil, p.CustomerID)
	if errors.Is(err, learning.ErrCustomerMissing) {
		return out, nil
	}
	if err != nil {
		return out, err
	}
	out.CustomerID = c.id
	if !s.customerMatches(c, p, "") {
		return out, nil
	}
	out.NeedsVerification = c.guardian == ""
	out.CanDemo = demoEnabled() && c.admin && c.guardian == p.GuardianID && s.liveCustomerLink(nil, c, &p)
	return out, nil
}

func (s *MemoryStore) VerifyCustomer(p learning.Principal, code, phoneCode string) (learning.DemoStatus, error) {
	var empty learning.DemoStatus
	s.mu.Lock()
	app, session, resolve := s.miniAppID, s.wechatSessionResolver, s.phoneResolver
	s.mu.Unlock()
	if app == "" || session == nil || resolve == nil || p.CustomerID == "" || p.AuthMethod != "wechat" || code == "" || phoneCode == "" {
		return empty, learning.ErrCustomerDenied
	}
	open, _, err := session(code)
	if err != nil {
		return empty, learning.ErrCustomerDenied
	}
	phone, err := resolve(phoneCode)
	if err != nil || phone == "" {
		return empty, learning.ErrCustomerDenied
	}
	s.mu.Lock()
	err = persistentMutationError(s, func(w *MemoryStore) error {
		w.customerWrite = func(tx *sql.Tx) error {
			c, e := w.customerByID(tx, p.CustomerID)
			if e != nil {
				return e
			}
			if c.app != app || c.open != open || !w.customerMatches(c, p, phone) {
				return learning.ErrCustomerDenied
			}
			if c.guardian != "" && c.guardian != p.GuardianID {
				return learning.ErrCustomerDenied
			}
			verified := c.guardian != ""
			c.guardian = p.GuardianID
			if !w.liveCustomerLink(tx, c, &p) {
				return learning.ErrCustomerDenied
			}
			if verified {
				return nil
			}
			return w.saveCustomerState(tx, c, "微信用户", "微信手机号核验通过")
		}
		return nil
	})
	s.mu.Unlock()
	if err != nil {
		return empty, err
	}
	return s.DemoStatus(p)
}

// In-memory identity writers can mutate directly without a SQL work copy.
func (s *MemoryStore) watchLocalBindings() func() {
	if s.db != nil || len(s.localCustomers) == 0 {
		return func() {}
	}
	before := s.cloneForMutation()
	return func() { _ = before.invalidateCustomers(nil, s) }
}
