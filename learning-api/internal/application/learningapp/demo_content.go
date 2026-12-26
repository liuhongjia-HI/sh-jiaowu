package learningapp

import "starline/learning-api/internal/domain/learning"

type DemoContentRepository interface {
	DemoOptions(studentID string) learning.DemoOptions
	DemoStudy(learning.DemoScope) (learning.DemoStudy, bool)
	DemoCourse(customerID, courseID string) (learning.StudentCourseDetail, bool)
	DemoResource(customerID, kind, id, courseID string) (learning.DemoResource, bool)
	DemoCheck(learning.Homework, []learning.SubmissionAnswer) (learning.DemoCheckResult, error)
}

// DemoContent is only used by the dedicated authenticated demo routes.
func (s *Service) DemoContent() (DemoContentRepository, bool) {
	repo, ok := s.student.(DemoContentRepository)
	return repo, ok
}
