CREATE TABLE IF NOT EXISTS customer_trial_lessons (
  customer_id VARCHAR(64) NOT NULL,
  guardian_id VARCHAR(64) NOT NULL,
  student_id VARCHAR(64) NOT NULL,
  course_id VARCHAR(64) NOT NULL,
  lesson_id VARCHAR(64) NOT NULL,
  grant_id VARCHAR(64) NOT NULL,
  created_at DATETIME(3) NOT NULL,
  PRIMARY KEY (customer_id,guardian_id,student_id,course_id,lesson_id),
  UNIQUE KEY uk_trial_grant (grant_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
