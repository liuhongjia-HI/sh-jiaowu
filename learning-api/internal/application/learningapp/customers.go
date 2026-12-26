package learningapp

import "starline/learning-api/internal/domain/learning"

type CustomerRepository interface {
	SearchCustomers(learning.CustomerSearch) (learning.CustomerPage, error)
	CustomerDetail(string) (learning.Customer, error)
	SetCourseAdmin(operator, id, tag string, enabled bool) (learning.Customer, error)
	DemoStatus(learning.Principal) (learning.DemoStatus, error)
	VerifyCustomer(learning.Principal, string, string) (learning.DemoStatus, error)
}

func (s *Service) Customers() CustomerRepository { return s.auth.(CustomerRepository) }
func (s *Service) DemoAllowed(p learning.Principal) bool {
	status, err := s.Customers().DemoStatus(p)
	return err == nil && status.CanDemo
}
