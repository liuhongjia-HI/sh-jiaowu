package store

import (
	"errors"
	"strings"
)

const customerDDL = `CREATE TABLE IF NOT EXISTS mini_program_customers (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`

func (s *MemoryStore) ensureCustomerSchema() error {
	if _, err := s.db.Exec(customerDDL); err != nil {
		return err
	}
	var columns, indexes, check, engine string
	if err := s.db.QueryRow(`SELECT GROUP_CONCAT(CONCAT(column_name,':',column_type,':',is_nullable,':',COALESCE(column_default,'-'),':',COALESCE(IF(column_name='id',collation_name,NULL),'-')) ORDER BY ordinal_position)
 FROM information_schema.columns WHERE table_schema=database() AND table_name='mini_program_customers'`).Scan(&columns); err != nil {
		return err
	}
	if err := s.db.QueryRow(`SELECT GROUP_CONCAT(CONCAT(index_name,':',column_name,':',non_unique,':',collation) ORDER BY index_name,seq_in_index)
 FROM information_schema.statistics WHERE table_schema=database() AND table_name='mini_program_customers'`).Scan(&indexes); err != nil {
		return err
	}
	if err := s.db.QueryRow(`SELECT c.check_clause,t.engine FROM information_schema.check_constraints c JOIN information_schema.table_constraints k ON k.constraint_schema=c.constraint_schema AND k.constraint_name=c.constraint_name JOIN information_schema.tables t ON t.table_schema=k.table_schema AND t.table_name=k.table_name WHERE k.table_schema=database() AND k.table_name='mini_program_customers' AND k.enforced='YES' AND c.constraint_name='chk_mpc_admin'`).Scan(&check, &engine); err != nil {
		return err
	}
	normalized := strings.NewReplacer(" ", "", "`", "", "(", "", ")", "").Replace(strings.ToLower(check))
	if columns != "id:varchar(64):NO:-:ascii_bin,app_id:varbinary(64):NO:-:-,open_id:varbinary(128):NO:-:-,verified_guardian_id:varchar(64):YES:-:-,is_course_admin:tinyint unsigned:NO:0:-,first_login_at:datetime(3):NO:-:-,last_login_at:datetime(3):NO:-:-,updated_at:datetime(3):NO:-:-" ||
		indexes != "idx_mpc_recent:app_id:1:A,idx_mpc_recent:last_login_at:1:D,idx_mpc_recent:id:1:A,PRIMARY:id:0:A,uk_mpc_wechat:app_id:0:A,uk_mpc_wechat:open_id:0:A" || engine != "InnoDB" || normalized != "is_course_admin=0oris_course_admin=1andverified_guardian_idisnotnullandchar_lengthtrimverified_guardian_id>0" {
		return errors.New("mini_program_customers schema mismatch")
	}
	return nil
}
