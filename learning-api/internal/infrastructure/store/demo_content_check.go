package store

import (
	"errors"
	"slices"
	"strings"

	"starline/learning-api/internal/domain/learning"
)

// DemoCheck takes a freshly authorized exercise, never an exercise supplied by
// the client. Only the existing pure grader is used; there is no submission.
func (s *MemoryStore) DemoCheck(h learning.Homework, answers []learning.SubmissionAnswer) (learning.DemoCheckResult, error) {
	var out learning.DemoCheckResult
	invalid := errors.New("请核对题目和答案后重新试答")
	if len(h.Questions) == 0 || len(answers) != len(h.Questions) {
		return out, invalid
	}
	byID := make(map[string]learning.SubmissionAnswer, len(answers))
	for _, a := range answers {
		if _, dup := byID[a.QuestionID]; dup || a.QuestionID == "" {
			return out, invalid
		}
		byID[a.QuestionID] = a
	}
	for _, q := range h.Questions {
		a, ok := byID[q.ID]
		if !ok {
			return learning.DemoCheckResult{}, invalid
		}
		delete(byID, q.ID)
		switch q.Type {
		case "single", "judge":
			opts := q.Options
			if q.Type == "judge" && len(opts) == 0 {
				opts = []string{"正确", "错误"}
			}
			if a.Text != "" || len(a.Choices) > 0 || a.Choice == "" || !slices.Contains(opts, a.Choice) {
				return learning.DemoCheckResult{}, invalid
			}
		case "multiple":
			if a.Text != "" || a.Choice != "" || len(a.Choices) == 0 || len(a.Choices) > len(q.Options) {
				return learning.DemoCheckResult{}, invalid
			}
			seen := map[string]bool{}
			for _, val := range a.Choices {
				if seen[val] || !slices.Contains(q.Options, val) {
					return learning.DemoCheckResult{}, invalid
				}
				seen[val] = true
			}
		case "fill", "text":
			if strings.TrimSpace(a.Text) == "" || a.Choice != "" || len(a.Choices) > 0 {
				return learning.DemoCheckResult{}, invalid
			}
		default:
			return learning.DemoCheckResult{}, invalid
		}
		result := learning.DemoAnswerResult{QuestionID: q.ID}
		if q.Type != "text" && len(normalizedQuestionAnswers(q)) > 0 {
			score, _ := gradeSubmission(learning.Homework{Questions: []learning.Question{q}}, []learning.SubmissionAnswer{a})
			correct := score == 100
			result.Objective, result.Correct = true, &correct
			out.ObjectiveCount++
			if correct {
				out.CorrectCount++
			}
		} else {
			out.SubjectiveCount++
		}
		out.Results = append(out.Results, result)
	}
	return out, nil
}
