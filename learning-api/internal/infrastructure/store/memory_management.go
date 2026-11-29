package store

import (
	"errors"
	"strings"
	"time"

	"starline/learning-api/internal/domain/learning"

	_ "github.com/go-sql-driver/mysql"
)

func (s *MemoryStore) dashboardUnlocked() learning.DashboardOverview {
	views := 0
	for _, material := range s.materials {
		views += material.ViewCount
	}
	openedStudents := map[string]bool{}
	for _, grant := range s.grants {
		if grantActive(grant) {
			openedStudents[grant.StudentID] = true
		}
	}
	pendingReviews := 0
	for _, review := range s.reviews {
		if review.Status != "已批改" {
			pendingReviews++
		}
	}
	unpublishedFiles := 0
	for _, material := range s.materials {
		if material.PublishStatus != "已发布" && material.Status != learning.StatusEnabled {
			unpublishedFiles++
		}
	}
	for _, homework := range s.homework {
		if homework.PublishStatus != "已发布" && homework.Status != string(learning.StatusEnabled) {
			unpublishedFiles++
		}
	}
	return learning.DashboardOverview{
		OpenedStudents:   len(openedStudents),
		PackageCount:     len(s.packages),
		PendingReviews:   pendingReviews,
		MaterialViews:    views,
		ExpiringStudents: s.expiringStudentCount(30),
		UnpublishedFiles: unpublishedFiles,
	}
}

func (s *MemoryStore) expiringStudentCount(days int) int {
	today := time.Now()
	deadline := today.AddDate(0, 0, days)
	students := map[string]bool{}
	for _, grant := range s.grants {
		if !grantActive(grant) {
			continue
		}
		endsAt, _, err := normalizeGrantTimestamp(grantEndsAt(grant), true)
		if err != nil {
			continue
		}
		if !endsAt.Before(today) && !endsAt.After(deadline) {
			students[grant.StudentID] = true
		}
	}
	return len(students)
}

func (s *MemoryStore) systemReadinessUnlocked() learning.SystemReadiness {
	items := []learning.ReadinessItem{
		readinessFromConfirmedSetting(
			"miniProgramDomainStatus",
			"小程序域名备案",
			s.settings["miniProgramDomainStatus"],
			"已确认小程序业务域名和服务器域名可用于开发、体验和发布。",
			"在微信公众平台完成域名备案和合法域名配置后，把系统设置改为“已完成”。",
		),
		readinessFromDomain(s.settings["productionApiDomain"]),
		readinessFromConfirmedSetting(
			"officialAccountBindingStatus",
			"微信公众号关联",
			s.settings["officialAccountBindingStatus"],
			"已确认小程序主体和公众号关联关系，可用于后续统一触达。",
			"在微信公众平台完成公众号关联后，把系统设置改为“已完成”。",
		),
		readinessFromConfirmedSetting(
			"templateMessageStatus",
			"模板消息审核",
			s.settings["templateMessageStatus"],
			"已确认课程提醒、练习发布、批改完成等模板可用。",
			"在公众号后台完成模板申请/审核后，把系统设置改为“已完成”。",
		),
		s.officialAccountConfigReadiness(),
		s.studentOfficialAccountReadiness(),
	}
	ready := 0
	for _, item := range items {
		if item.Status == "ready" {
			ready++
		}
	}
	return learning.SystemReadiness{ReadyCount: ready, TotalCount: len(items), Items: items}
}

func (s *MemoryStore) packagesUnlocked() []learning.Package {
	out := make([]learning.Package, 0, len(s.packages))
	for _, pkg := range s.packages {
		if isDirectGrantPackage(pkg.ID) {
			continue
		}
		out = append(out, s.decoratePackage(pkg))
	}
	return out
}

func (s *MemoryStore) createPackageUnlocked(operator string, req learning.PackageUpsertRequest) (learning.Package, error) {
	if s.db != nil {
		return persistentMutation(s, func(work *MemoryStore) (learning.Package, error) { return work.createPackageUnlocked(operator, req) })
	}
	return s.saveNewPackageUnlocked(operator, req, "创建学习套餐", "")
}

func (s *MemoryStore) copyPackageUnlocked(operator, id string, req learning.PackageCopyRequest) (learning.Package, error) {
	if s.db != nil {
		return persistentMutation(s, func(work *MemoryStore) (learning.Package, error) {
			return work.copyPackageUnlocked(operator, id, req)
		})
	}
	id = strings.TrimSpace(id)
	src, exists := s.findPackage(id)
	if !exists || isDirectGrantPackage(id) {
		return learning.Package{}, errors.New("学习套餐不存在")
	}
	academicYear := s.copiedPackageAcademicYear(src.AcademicYear, req.AcademicYear)
	name := strings.TrimSpace(req.Name)
	if name == "" {
		name = s.copiedPackageName(src.Name, src.AcademicYear, academicYear)
	} else if s.packageNameExists("", name) {
		return learning.Package{}, errors.New("学习套餐名称已存在")
	}
	status := src.Status
	if strings.TrimSpace(string(req.Status)) != "" {
		status = req.Status
	}
	created, err := s.saveNewPackageUnlocked(operator, learning.PackageUpsertRequest{
		Name:             name,
		AcademicYear:     academicYear,
		Grade:            src.Grade,
		Semester:         src.Semester,
		Subject:          src.Subject,
		Level:            src.Level,
		PhaseScope:       src.PhaseScope,
		PackageType:      src.PackageType,
		Summary:          src.Summary,
		LearningSpaceIDs: append([]string(nil), src.LearningSpaceIDs...),
		ContentTypeCodes: append([]string(nil), src.ContentTypeCodes...),
		TrialEnabled:     src.TrialEnabled,
		Status:           status,
	}, "复制学习套餐", src.Name+" → "+name)
	if err != nil {
		return learning.Package{}, err
	}
	return created, nil
}

func (s *MemoryStore) saveNewPackageUnlocked(operator string, req learning.PackageUpsertRequest, action, detail string) (learning.Package, error) {
	pkg, err := s.packageFromRequest("", req)
	if err != nil {
		return learning.Package{}, err
	}
	if s.packageNameExists("", pkg.Name) {
		return learning.Package{}, errors.New("学习套餐名称已存在")
	}
	pkg.ID = "pkg-custom-" + time.Now().Format("20060102150405.000000000")
	s.packages = append([]learning.Package{pkg}, s.packages...)
	s.replacePackageRelations(pkg.ID, req.LearningSpaceIDs, req.ContentTypeCodes)
	if strings.TrimSpace(detail) != "" {
		s.prependLogDetail(operator, action, pkg.Name, detail)
	} else {
		s.prependLog(operator, action, pkg.Name)
	}
	return s.decoratePackage(pkg), nil
}

func (s *MemoryStore) updatePackageUnlocked(operator string, id string, req learning.PackageUpsertRequest) (learning.Package, error) {
	if s.db != nil {
		return persistentMutation(s, func(work *MemoryStore) (learning.Package, error) {
			return work.updatePackageUnlocked(operator, id, req)
		})
	}
	id = strings.TrimSpace(id)
	pkg, err := s.packageFromRequest(id, req)
	if err != nil {
		return learning.Package{}, err
	}
	if s.packageNameExists(id, pkg.Name) {
		return learning.Package{}, errors.New("学习套餐名称已存在")
	}
	for index := range s.packages {
		if s.packages[index].ID != id {
			continue
		}
		before := s.decoratePackage(s.packages[index])
		s.packages[index] = pkg
		s.replacePackageRelations(id, req.LearningSpaceIDs, req.ContentTypeCodes)
		s.refreshSpaceAccessForPackage(id)
		after := s.decoratePackage(pkg)
		s.prependLogDetail(operator, "编辑学习套餐", pkg.Name, auditChangeDetail(packageAuditSnapshot(before), packageAuditSnapshot(after)))
		return after, nil
	}
	return learning.Package{}, errors.New("学习套餐不存在")
}

func (s *MemoryStore) deletePackageUnlocked(operator string, id string) error {
	if s.db != nil {
		return persistentMutationError(s, func(work *MemoryStore) error {
			return work.deletePackageUnlocked(operator, id)
		})
	}
	id = strings.TrimSpace(id)
	pkg, exists := s.findPackage(id)
	if !exists {
		return errors.New("学习套餐不存在")
	}
	for _, grant := range s.grants {
		if grant.PackageID == id {
			return errors.New("该课程方案已有学生开通记录，不能删除，请改为停用")
		}
	}
	for _, trial := range s.trials {
		if trial.PackageID == id || trial.ConvertedPackageID == id {
			return errors.New("该课程方案已有学生体验记录，不能删除，请改为停用")
		}
	}
	for _, order := range s.commercialOrders {
		if order.PackageID == id {
			return errors.New("该课程方案已有订单记录，不能删除，请改为停用")
		}
	}
	for index := range s.packages {
		if s.packages[index].ID != id {
			continue
		}
		s.packages = append(s.packages[:index], s.packages[index+1:]...)
		s.packageSpaces = filterPackageSpaces(s.packageSpaces, id)
		s.contentTypes = filterPackageContentTypes(s.contentTypes, id)
		s.prependLog(operator, "删除学习套餐", pkg.Name)
		return nil
	}
	return errors.New("学习套餐不存在")
}

func filterPackageSpaces(items []packageSpace, packageID string) []packageSpace {
	result := items[:0]
	for _, item := range items {
		if item.PackageID != packageID {
			result = append(result, item)
		}
	}
	return result
}

func filterPackageContentTypes(items []packageContentType, packageID string) []packageContentType {
	result := items[:0]
	for _, item := range items {
		if item.PackageID != packageID {
			result = append(result, item)
		}
	}
	return result
}

func (s *MemoryStore) learningSpacesUnlocked() []learning.LearningSpace {
	out := make([]learning.LearningSpace, 0, len(s.learningSpaces))
	levelsByScope := map[string][]string{}
	activeBySubject := map[string]bool{}
	for _, space := range s.learningSpaces {
		active, known := activeBySubject[space.Subject]
		if !known {
			_, reason := s.subjectAvailability(space.Subject)
			active = reason == ""
			activeBySubject[space.Subject] = active
		}
		key := space.Grade + "|" + space.Subject
		levels, exists := levelsByScope[key]
		if active && !exists {
			levels = s.availableGradeSubjectLevels(space.Grade, space.Subject)
			levelsByScope[key] = levels
		}
		out = append(out, learning.LearningSpace{
			ID:            space.ID,
			AcademicYear:  space.AcademicYear,
			Grade:         space.Grade,
			Subject:       space.Subject,
			Semester:      space.Semester,
			Phase:         space.Phase,
			Level:         space.Level,
			Name:          space.Name,
			Status:        space.Status,
			Selectable:    active && spaceAllowsNewCourse(space, levels),
			SubjectActive: active,
		})
	}
	return out
}
