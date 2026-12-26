CREATE TABLE IF NOT EXISTS mini_program_customers (
  id                   VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  app_id               VARBINARY(64) NOT NULL,
  open_id              VARBINARY(128) NOT NULL,
  verified_guardian_id VARCHAR(64) NULL,
  is_course_admin      TINYINT UNSIGNED NOT NULL DEFAULT 0,
  first_login_at       DATETIME(3) NOT NULL,
  last_login_at        DATETIME(3) NOT NULL,
  updated_at           DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uk_mpc_wechat (app_id, open_id),
  KEY idx_mpc_recent (app_id, last_login_at DESC, id),
  CONSTRAINT chk_mpc_admin CHECK (
    is_course_admin = 0 OR
    (is_course_admin = 1 AND verified_guardian_id IS NOT NULL
     AND CHAR_LENGTH(TRIM(verified_guardian_id)) > 0)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
