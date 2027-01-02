package learningapp

import "starline/learning-api/internal/domain/learning"

type TrialRepository interface {
	TrialCustomers(string, bool, int, int) learning.TrialPage
	TrialDetail(string) (learning.CustomerTrial, error)
	SaveTrial(string, string, learning.TrialChange) (learning.CustomerTrial, error)
}

func (s *Service) CustomerTrials() TrialRepository { return s.auth.(TrialRepository) }
