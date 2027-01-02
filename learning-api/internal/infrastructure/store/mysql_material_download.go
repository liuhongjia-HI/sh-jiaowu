package store

import (
	"encoding/json"
	"sort"
	"starline/learning-api/internal/domain/learning"
)

type storedDownloadJob struct {
	CustomerID  string                          `json:"customerId,omitempty"`
	AuthMethod  string                          `json:"authMethod,omitempty"`
	TrialGrants map[string]string               `json:"trialGrants,omitempty"`
	GuardianID  string                          `json:"guardianId,omitempty"`
	Job         learning.MaterialDownloadJob    `json:"job"`
	OwnerID     string                          `json:"ownerId"`
	ArchivePath string                          `json:"archivePath"`
	Items       []learning.MaterialDownloadItem `json:"items"`
}

func storeDownloadJob(job learning.MaterialDownloadJob) storedDownloadJob {
	payload := storedDownloadJob{
		GuardianID: job.GuardianID, CustomerID: job.CustomerID, AuthMethod: job.AuthMethod,
		Job: job, OwnerID: job.OwnerID, ArchivePath: job.ArchivePath, Items: job.Items,
	}
	for _, item := range job.Items {
		if item.TrialGrantID != "" {
			if payload.TrialGrants == nil {
				payload.TrialGrants = make(map[string]string)
			}
			payload.TrialGrants[item.MaterialID] = item.TrialGrantID
		}
	}
	return payload
}

func (stored storedDownloadJob) restore() learning.MaterialDownloadJob {
	job := stored.Job
	job.OwnerID, job.ArchivePath, job.Items, job.GuardianID = stored.OwnerID, stored.ArchivePath, stored.Items, stored.GuardianID
	job.CustomerID, job.AuthMethod = stored.CustomerID, stored.AuthMethod
	for i := range job.Items {
		job.Items[i].TrialGrantID = stored.TrialGrants[job.Items[i].MaterialID]
	}
	return job
}

func (s *MemoryStore) loadMaterialDownloadsFromDB() error {
	rows, err := s.db.Query(`SELECT payload FROM material_download_jobs ORDER BY id DESC`)
	if err != nil {
		return err
	}
	defer rows.Close()
	jobs := []learning.MaterialDownloadJob{}
	for rows.Next() {
		var raw []byte
		if err := rows.Scan(&raw); err != nil {
			return err
		}
		var stored storedDownloadJob
		if err := json.Unmarshal(raw, &stored); err != nil {
			return err
		}
		jobs = append(jobs, stored.restore())
	}
	sort.SliceStable(jobs, func(i, j int) bool { return jobs[i].CreatedAt > jobs[j].CreatedAt })
	s.materialDownloads = jobs
	return rows.Err()
}
