import { clampListPage, useListPagination, useListState } from '../../hooks/useListState';
import { Alert, Button, Card, Checkbox, Form, Input, Modal, Pagination, Popconfirm, Select, Skeleton, Space, Table, Tabs, Tag, Typography, message } from 'antd';
import { CopyOutlined, DeleteOutlined, EditOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import type React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { deleteData, getData, postData, putData } from '../../services/http';
import { ActionButton, CardList, InfoCard, ListViewToggle, useListViewMode } from '../../components/ListViews';
import { CourseDialog, type CourseFormValues } from './ResourceDialogs';
import { DEFAULT_PHASES, DEFAULT_SEMESTERS, formatLearningSpace, gradeOptions, phaseLabel, prepareCurriculumForSave, semesterLabel, subjectLabel, subjectOptions, subjectsForGrade, subjectsMatch, useSubjectCatalog } from '../../utils/curriculum';
import type { Course, CourseCopyResult, CourseFamily, CourseUpsertRequest, CurrentUser, LearningSpace } from '../../types/starline';
import { useSearchParams } from 'react-router-dom';
import { MaterialDownloads } from '../../components/MaterialDownloads';
import MaterialsPage from './MaterialsPage';
import HomeworkPage from './HomeworkPage';
import ReviewsPage from './ReviewsPage';
import { ResourceFilterTags } from '../../components/ResourceFilterTags';
import { CourseDirectorySync } from './CourseDirectorySync';

type FamilyScopeFilters = { grade?: string; subject?: string; term?: string };

export default function ContentPage({ user }: { user?: CurrentUser }) {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'courses';
  const downloadCourses = useQuery({ queryKey: ['content'], queryFn: () => getData<Course[]>('/courses') });
  const downloadSpaces = useQuery({ queryKey: ['learning-spaces-for-content'], queryFn: () => getData<LearningSpace[]>('/learning-spaces') });
  const catalogScroll = useRef(0);
  const pageRef = useRef<HTMLDivElement>(null);
  const scrollContainer = () => {
    let parent = pageRef.current?.parentElement;
    while (parent) {
      if (/(auto|scroll)/.test(getComputedStyle(parent).overflowY) && parent.scrollHeight > parent.clientHeight) return parent;
      parent = parent.parentElement;
    }
    return document.scrollingElement;
  };
  const previousTab = useRef(tab);
  useEffect(() => {
    if (tab === 'courses' && previousTab.current !== 'courses') {
      const frame = requestAnimationFrame(() => scrollContainer()?.scrollTo(0, catalogScroll.current));
      previousTab.current = tab;
      return () => cancelAnimationFrame(frame);
    }
    previousTab.current = tab;
  }, [tab]);
  const navigateTab = (value: string, courseId?: string, syncLessonId?: string) => {
    if (tab === 'courses') catalogScroll.current = scrollContainer()?.scrollTop ?? 0;
    setParams(value === 'courses' ? {} : { tab: value, ...(courseId ? { courseId } : {}), ...(syncLessonId ? { syncLessonId } : {}) });
  };
  const content = tab === 'materials'
    ? <MaterialsPage user={user} courseId={params.get('courseId') || undefined} syncLessonId={params.get('syncLessonId') || undefined} packageId={params.get('packageId') || undefined} onClearFilter={() => setParams({ tab: 'materials' })} />
    : tab === 'homework'
      ? <HomeworkPage user={user} />
      : tab === 'review'
        ? <ReviewsPage user={user} />
        : null;
  return <div ref={pageRef} className="page-stack content-page"><Card><Tabs tabBarExtraContent={user ? <MaterialDownloads userId={user.userId} courses={downloadCourses.data || []} spaces={downloadSpaces.data || []} canDownload={Boolean(user.roles.some(r => ['ops_staff', 'campus_admin', 'super_admin'].includes(r)) || user.roles.includes('teacher') && user.teacherLibrary?.canDownload !== false)} defaultSubject={downloadCourses.data?.find(c => c.id === params.get('courseId'))?.subject} /> : undefined} activeKey={tab} onChange={(value) => navigateTab(value)} items={[{ key: 'courses', label: '课程' }, { key: 'materials', label: '课程讲义' }, { key: 'homework', label: '课后练习' }, { key: 'review', label: '批改反馈' }]} /></Card><div hidden={tab !== 'courses'}><CourseCatalog user={user} onViewMaterials={(courseId, syncLessonId) => navigateTab('materials', courseId, syncLessonId)} /></div>{content}</div>;
}

function CourseCatalog({ user, onViewMaterials }: { user?: CurrentUser; onViewMaterials: (courseId: string, syncLessonId?: string) => void }) {
  const [form] = Form.useForm<CourseFormValues>();
  const [familyForm] = Form.useForm<CourseFormValues>();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Course | null>(null);
  const [directorySource, setDirectorySource] = useState<Course>();
  const [directoryUnits, setDirectoryUnits] = useState<string[]>([]);
  const [directoryTargets, setDirectoryTargets] = useState<string[]>([]);
  const [savingSync, setSavingSync] = useState(false);
  const [copiedFrom, setCopiedFrom] = useState<string>();
  const [copySummary, setCopySummary] = useState<{ materialCopied: number; homeworkCopied: number; spaceChanged: boolean }>();
  const [copying, setCopying] = useState<Course | null>(null);
  const [copySpaceId, setCopySpaceId] = useState<string>();
  const [copyMaterials, setCopyMaterials] = useState(true);
  const [copyHomework, setCopyHomework] = useState(true);
  const [keyword, setKeyword] = useListState('courses:keyword', '');
  const [gradeFilter, setGradeFilter] = useListState<string>('courses:gradeFilter');
  const [subjectFilter, setSubjectFilter] = useListState<string>('courses:subjectFilter');
  const [termFilter, setTermFilter] = useListState<string>('courses:termFilter');
  const [statusFilter, setStatusFilter] = useListState<string>('courses:statusFilter');
  const [page, setPage] = useListState('courses:page', 1);
  const familyPagination = useListPagination('course-families', 10, JSON.stringify([keyword, gradeFilter, subjectFilter, termFilter, statusFilter]));
  const [selectedRowKeys, setSelectedRowKeys] = useState<string[]>([]);
  const [familyScopeKey, setFamilyScopeKey] = useState<string>();
  const [familyFilters, setFamilyFilters] = useState<FamilyScopeFilters>({});
  const [familyScopeSearch, setFamilyScopeSearch] = useState('');
  const [familySelection, setFamilySelection] = useState<{ scope: string; ids: string[] }>();
  const [familySpaceIDs, setFamilySpaceIDs] = useState<string[]>([]);
  const [familySetupOpen, setFamilySetupOpen] = useState(false);
  const [familyEditing, setFamilyEditing] = useState<CourseFamily | null>(null);
  const [familyCreateOpen, setFamilyCreateOpen] = useState(false);
  const [familyAdding, setFamilyAdding] = useState<CourseFamily | null>(null);
  const [familyAddSpaceID, setFamilyAddSpaceID] = useState<string>();
  const [familyImportOpen, setFamilyImportOpen] = useState(false);
  const [familyImportName, setFamilyImportName] = useState('');
  const [viewMode, setViewMode] = useListViewMode('starline:list-view:courses', 'table');
  const client = useQueryClient();
  const courses = useQuery({ queryKey: ['content'], queryFn: () => getData<Course[]>('/courses') });
  const families = useQuery({ queryKey: ['course-families'], queryFn: () => getData<CourseFamily[]>('/course-families') });
  const spaces = useQuery({ queryKey: ['learning-spaces-for-content'], queryFn: () => getData<LearningSpace[]>('/learning-spaces') });
  const { refetch: refetchSpaces } = spaces;
  const subjectCatalog = useSubjectCatalog();
  const canManage = Boolean(user?.roles.some((role) => (['ops_staff', 'campus_admin', 'super_admin'].includes(role) || role === 'teacher' && user?.teacherLibrary?.canManageCourses !== false)));
  const unrestricted = Boolean(user?.roles.some((role) => ['ops_staff', 'campus_admin', 'super_admin'].includes(role)));
  const familyCreate = useMutation({
    mutationFn: (values: CourseFormValues) => postData<CourseFamily>('/course-families', { name: values.name, learningSpaceIds: familySpaceIDs, curriculum: prepareCurriculumForSave(values.curriculum || []) }),
    onSuccess: () => { message.success('课程系列已创建，所选班型共用一套目录。'); setFamilyCreateOpen(false); familyForm.resetFields(); refreshCourses(); },
    onError: (error: Error) => message.error(error.message || '创建课程系列失败。')
  });
  const familyUpdate = useMutation({
    mutationFn: (values: CourseFormValues) => putData<CourseFamily>(`/course-families/${familyEditing?.id}`, { name: values.name, referenceMoves: values.referenceMoves, curriculum: prepareCurriculumForSave(values.curriculum || []) }),
    onSuccess: () => { message.success('共享目录已更新。'); setFamilyEditing(null); familyForm.resetFields(); refreshCourses(); },
    onError: (error: Error) => { client.invalidateQueries({ queryKey: ['curriculum-references'] }); message.error(error.message || '保存共享目录失败。'); }
  });
  const familyAdd = useMutation({
    mutationFn: () => postData<Course>(`/course-families/${familyAdding?.id}/courses`, { learningSpaceId: familyAddSpaceID }),
    onSuccess: () => { message.success('班型已加入课程系列，共用现有目录。'); setFamilyAdding(null); setFamilyAddSpaceID(undefined); refreshCourses(); },
    onError: (error: Error) => message.error(error.message || '添加班型失败。')
  });
  const familyImport = useMutation({
    mutationFn: () => postData<CourseFamily>('/course-families/import', { name: familyImportName.trim(), courseIds: selectedRowKeys }),
    onSuccess: () => { message.success('原有班型课程已合并为共享目录，讲义和练习已映射到对应课节。'); setFamilyImportOpen(false); setSelectedRowKeys([]); refreshCourses(); },
    onError: (error: Error) => message.error(error.message || '合并课程系列失败。')
  });
  function refreshCourses() {
    client.invalidateQueries({ queryKey: ['course-families'] });
    client.invalidateQueries({ queryKey: ['content'] });
    client.invalidateQueries({ queryKey: ['courses'] });
    client.invalidateQueries({ queryKey: ['curriculum-references'] });
    client.invalidateQueries({ queryKey: ['materials'] });
    client.invalidateQueries({ queryKey: ['homework'] });
    client.invalidateQueries({ queryKey: ['materials-overview'] });
    client.invalidateQueries({ queryKey: ['courses-for-content-resources'] });
    client.invalidateQueries({ queryKey: ['teaching-plans'] });
  }
  const syncTargetsFor = (source?: Course) => {
    const sourceSpace = spaces.data?.find(space => space.id === source?.learningSpaceId);
    return (courses.data || []).filter(course => {
      const space = spaces.data?.find(item => item.id === course.learningSpaceId);
      return source && sourceSpace && space && course.id !== source.id && course.status === '启用' && course.grade === source.grade && subjectsMatch(course.subject, source.subject) && space.semester === sourceSpace.semester && space.phase === sourceSpace.phase && (unrestricted || (user?.learningSpaceIds || []).includes(space.id));
    }).map(course => ({ value: course.id, label: course.name }));
  };
  const saveAndSync = async (values: CourseFormValues, targetCourseIds: string[], unitIds: string[]) => {
    const source = familyEditing?.courses[0] || editing;
    if (!source || savingSync) return;
    setSavingSync(true);
    try {
      const curriculum = prepareCurriculumForSave(values.curriculum || []);
      let saved: Course;
      if (familyEditing) {
        const family = await putData<CourseFamily>(`/course-families/${familyEditing.id}`, { name: values.name, curriculum, referenceMoves: values.referenceMoves });
        saved = family.courses.find(course => course.id === source.id) || family.courses[0];
      } else {
        const { grade: _grade, subject: _subject, ...body } = values;
        saved = await putData<Course>(`/courses/${source.id}`, { ...body, curriculum, status: values.status || '启用' });
      }
      setDirectoryUnits(unitIds); setDirectoryTargets(targetCourseIds); setDirectorySource(saved);
      closeEditor(); setFamilyEditing(null); refreshCourses();
      message.success('源目录已保存，请预览并确认目标班型的变更。');
    } catch (error) { client.invalidateQueries({ queryKey: ['curriculum-references'] }); message.error(error instanceof Error ? error.message : '保存目录失败，选择已保留'); }
    finally { setSavingSync(false); }
  };
  const save = useMutation({
    mutationFn: (values: CourseFormValues) => {
      const { grade: _grade, subject: _subject, curriculum = [], ...courseValues } = values;
      const body: CourseUpsertRequest = {
        ...courseValues,
        curriculum: prepareCurriculumForSave(curriculum),
        status: values.status || '启用'
      };
      return editing ? putData<Course>(`/courses/${editing.id}`, body) : postData<Course>('/courses', body);
    },
    onSuccess: () => {
      message.success(editing ? '课程已保存。' : '课程已创建，可继续上传课程讲义和题目。');
      closeEditor();
      refreshCourses();
    },
    onError: (error: Error) => { client.invalidateQueries({ queryKey: ['curriculum-references'] }); message.error(error.message || '保存课程失败，请检查课程范围。'); }
  });
  const copy = useMutation({
    mutationFn: ({ course, learningSpaceId, withMaterials = true, withHomework = true }: { course: Course; learningSpaceId: string; withMaterials?: boolean; withHomework?: boolean }) =>
      postData<CourseCopyResult>(`/courses/${course.id}/copy`, { learningSpaceId, copyMaterials: withMaterials, copyHomework: withHomework }),
    onSuccess: (created, { course }) => {
      const parts = [`已复制 ${created.lessonCount || 0} 个课节`];
      if (created.materialCopied) parts.push(`${created.materialCopied} 份讲义`);
      if (created.homeworkCopied) parts.push(`${created.homeworkCopied} 份练习`);
      message.success(`${parts.join('、')}。学生还看不到，确认学习空间后可启用。`);
      client.invalidateQueries({ queryKey: ['content'] });
      client.invalidateQueries({ queryKey: ['courses'] });
      client.invalidateQueries({ queryKey: ['materials'] });
      client.invalidateQueries({ queryKey: ['homework'] });
      setCopiedFrom(course.name);
      setCopySummary({ materialCopied: created.materialCopied, homeworkCopied: created.homeworkCopied, spaceChanged: created.learningSpaceId !== course.learningSpaceId });
      setEditing(created);
      form.setFieldsValue({ ...created, grade: created.grade, subject: created.subject, curriculum: created.curriculum ?? [], status: created.status });
      setOpen(true);
      setCopying(null);
      setPage(1);
    },
    onError: (error: Error) => message.error(error.message || '复制课程失败，请检查课程范围。')
  });
  const remove = useMutation({
    mutationFn: async (ids: string[]) => {
      for (const id of ids) await deleteData(`/courses/${id}`);
    },
    onSuccess: (_data, ids) => {
      message.success(`已删除 ${ids.length} 门课程。`);
      setSelectedRowKeys([]);
      client.invalidateQueries({ queryKey: ['content'] });
      client.invalidateQueries({ queryKey: ['courses'] });
    },
    onError: (error: Error) => message.error(error.message || '删除课程失败，请稍后重试。')
  });
  // 课程本身没有学期/阶段字段——那两个维度挂在课程绑定的学习空间上，
  // 列表要显示完整归属就得按 learningSpaceId 查一次空间。
  const spaceById = useMemo(() => new Map((spaces.data ?? []).map((space) => [space.id, space])), [spaces.data]);
  const termSelectOptions = useMemo(() => termOptions(spaces.data ?? []), [spaces.data]);
  const rows = useMemo(() => {
    const term = keyword.toLowerCase();
    return (courses.data ?? []).filter((item) => {
      if (item.familyId) return false;
      if (gradeFilter && item.grade !== gradeFilter) return false;
      if (subjectFilter && !subjectsMatch(item.subject, subjectFilter)) return false;
      if (termFilter && courseTermKey(item, spaceById) !== termFilter) return false;
      if (statusFilter && (item.status || '启用') !== statusFilter) return false;
      if (!term) return true;
      const haystack = [...Object.values(item), courseSpaceLabel(item, spaceById)].join(' ').toLowerCase();
      return haystack.includes(term);
    });
  }, [courses.data, gradeFilter, keyword, spaceById, statusFilter, subjectFilter, termFilter]);
  const familyRows = (families.data ?? []).filter((family) => {
    if (gradeFilter && family.grade !== gradeFilter) return false;
    if (subjectFilter && !subjectsMatch(family.subject, subjectFilter)) return false;
    if (termFilter && termKey(family.semester, family.phase) !== termFilter) return false;
    if (statusFilter && !family.courses.some((course) => (course.status || '启用') === statusFilter)) return false;
    return !keyword.trim() || `${family.name} ${family.grade} ${family.subject} ${family.courses.map((course) => spaceById.get(course.learningSpaceId || '')?.level || '').join(' ')}`.toLowerCase().includes(keyword.trim().toLowerCase());
  });
  const scopeSpaces = (spaces.data ?? []).filter((space) => space.status !== '停用' && space.selectable !== false && (unrestricted || (user?.learningSpaceIds ?? []).includes(space.id)));
  const activeFamilyFilters = availableFamilyFilters(scopeSpaces, familyFilters);
  const familySubjectSpaces = scopeSpaces.filter(space => matchesFamilyFilters(space, { grade: activeFamilyFilters.grade }));
  const familyTermSpaces = familySubjectSpaces.filter(space => matchesFamilyFilters(space, { subject: activeFamilyFilters.subject }));
  const filteredScopeSpaces = familyTermSpaces.filter(space => matchesFamilyFilters(space, { term: activeFamilyFilters.term }));
  const scopeGroups = Array.from(new Map(filteredScopeSpaces.map(space => {
    const value = familyScopeOf(space);
    const label = `${space.grade} · ${subjectLabel(space.subject)} · ${semesterLabel(space.semester)} · ${phaseLabel(space.phase)}`;
    return [value, { value, label, search: `${label} ${space.subject} ${subjectSearchAliases(space.subject)}`.toLowerCase() }];
  })).values());
  const effectiveFamilyScope = scopeGroups.some(group => group.value === familyScopeKey) ? familyScopeKey : scopeGroups.length === 1 ? scopeGroups[0].value : undefined;
  const selectedFamilySpaces = scopeSpaces.filter(space => familyScopeOf(space) === effectiveFamilyScope);
  const selectedFamilyIDs = familySelection && familySelection.scope === effectiveFamilyScope
    ? familySelection.ids.filter(id => selectedFamilySpaces.some(space => space.id === id))
    : [];
  const selectedScope = selectedFamilySpaces[0];
  const existingFamilyCount = selectedScope ? (families.data ?? []).filter(family => matchesFamilyFilters(family, {
    grade: selectedScope.grade, subject: selectedScope.subject, term: termKey(selectedScope.semester, selectedScope.phase)
  })).length : 0;
  function updateFamilyFilters(nextFilters: FamilyScopeFilters) {
    const filters = availableFamilyFilters(scopeSpaces, nextFilters);
    const keepsScope = selectedFamilySpaces.some(space => matchesFamilyFilters(space, filters));
    setFamilyFilters(filters);
    setFamilyScopeSearch('');
    setFamilyScopeKey(keepsScope ? effectiveFamilyScope : undefined);
    if (!keepsScope) setFamilySelection(undefined);
  }
  function startFamilyCreate() {
    setFamilyFilters({ grade: gradeFilter, subject: subjectFilter, term: termFilter });
    setFamilyScopeSearch('');
    setFamilyScopeKey(undefined);
    setFamilySelection(undefined);
    setFamilySpaceIDs([]);
    setFamilySetupOpen(true);
  }
  function continueFamilyCreate() {
    const first = selectedFamilySpaces.find(space => space.id === selectedFamilyIDs[0]);
    if (!first) return;
    setFamilySpaceIDs(selectedFamilyIDs);
    familyForm.setFieldsValue({ name: `${first.grade}${first.subject} ${first.semester} ${first.phase} 课程`, grade: first.grade, subject: first.subject, learningSpaceId: first.id, curriculum: [], status: '启用' });
    setFamilySetupOpen(false);
    setFamilyCreateOpen(true);
  }
  function editFamily(family: CourseFamily) {
    const first = family.courses[0];
    familyForm.setFieldsValue({ name: family.name, grade: family.grade, subject: family.subject, learningSpaceId: first?.learningSpaceId, curriculum: family.curriculum, status: '启用' });
    setFamilyEditing(family);
  }
  function availableFamilySpaces(family: CourseFamily) {
    const used = new Set(family.courses.map((course) => spaceById.get(course.learningSpaceId || '')?.level));
    return scopeSpaces.filter((space) => space.grade === family.grade && space.subject === family.subject && space.semester === family.semester && space.phase === family.phase && !used.has(space.level));
  }
  function closeEditor() {
    setOpen(false);
    setEditing(null);
    setCopiedFrom(undefined);
    setCopySummary(undefined);
    form.resetFields();
  }
  function availableCopySpaces() {
    return (spaces.data ?? []).filter((space) => space.status !== '停用' && space.selectable !== false && (unrestricted || (user?.learningSpaceIds ?? []).includes(space.id)));
  }
  function familyCopySpaces(course: Course) {
    const source = spaceById.get(course.learningSpaceId || '');
    if (!source) return [] as LearningSpace[];
    return availableCopySpaces().filter((space) => space.grade === source.grade && space.subject === source.subject);
  }
  function siblingCopySpaces(course: Course) {
    const source = spaceById.get(course.learningSpaceId || '');
    if (!source) return [] as LearningSpace[];
    const sourceLevel = source.level || 'S';
    return familyCopySpaces(course).filter((space) => space.id !== source.id && (space.level || 'S') === sourceLevel);
  }
  function suggestedCopySpace(course: Course) {
    const source = spaceById.get(course.learningSpaceId || '');
    const siblings = [...siblingCopySpaces(course)].sort((left, right) => spaceSequence(left) - spaceSequence(right) || left.id.localeCompare(right.id));
    if (!source) return siblings[0];
    return siblings.find((space) => spaceSequence(space) > spaceSequence(source)) ?? siblings[0];
  }
  function startCopy(course: Course) {
    const family = familyCopySpaces(course).filter((space) => space.id !== course.learningSpaceId);
    const siblings = siblingCopySpaces(course);
    if (family.length === 0) {
      copy.mutate({ course, learningSpaceId: course.learningSpaceId || '' });
      return;
    }
    if (siblings.length === 1 && family.length === 1) {
      copy.mutate({ course, learningSpaceId: siblings[0].id });
      return;
    }
    setCopying(course);
    setCopySpaceId(suggestedCopySpace(course)?.id || course.learningSpaceId);
    setCopyMaterials(true);
    setCopyHomework(true);
  }
  if (courses.isLoading || spaces.isLoading || families.isLoading) return <Skeleton active />;
  if (courses.error || spaces.error || families.error) return <Alert type="error" message="课程内容加载失败，请稍后重试。" />;
  const currentPage = clampListPage(page, rows.length); const paged = rows.slice((currentPage - 1) * 10, currentPage * 10);
  const hasFilters = Boolean(keyword || gradeFilter || subjectFilter || termFilter || statusFilter);
  const spaceLabel = (course: Course) => courseSpaceLabel(course, spaceById);
  const editAction = (course: Course) => canManage ? <Space size={4}><ActionButton tooltip="复制" icon={<CopyOutlined />} loading={copy.isPending && copy.variables?.course.id === course.id} onClick={() => startCopy(course)} /><ActionButton tooltip="编辑" icon={<EditOutlined />} onClick={() => { setCopiedFrom(undefined); setCopySummary(undefined); setEditing(course); form.setFieldsValue({ ...course, grade: course.grade, subject: course.subject, curriculum: course.curriculum ?? [] }); setOpen(true); }} /></Space> : null;
  const rowSelection = canManage ? { selectedRowKeys, onChange: (keys: React.Key[]) => setSelectedRowKeys(keys.map(String)) } : undefined;

  return (
    <div className="page-stack course-catalog">
      <div className="page-heading">
        <div>
          <Typography.Title level={3}>课程内容</Typography.Title>
          <Typography.Text type="secondary">同一年级、学科、学期和阶段维护一套目录，按实际需要开设班型；讲义和练习仍由各班型独立维护。</Typography.Text>
        </div>
        <div className="page-heading-actions">
          <ListViewToggle storageKey="starline:list-view:courses" value={viewMode} onChange={setViewMode} />
          {canManage && <Button onClick={() => { setCopiedFrom(undefined); setCopySummary(undefined); setEditing(null); form.setFieldsValue({ name: '', grade: undefined, subject: undefined, learningSpaceId: undefined, curriculum: [], status: '启用' }); setOpen(true); }}>新增课程</Button>}
          {canManage && <Button type="primary" icon={<PlusOutlined />} onClick={startFamilyCreate}>新增课程系列</Button>}
        </div>
      </div>
      <Card>
        <div className="list-toolbar" style={{ marginBottom: 16 }}>
          <div className="course-filter-bar">
            <div className="course-filter-search-row">
              <Input.Search allowClear placeholder="搜索课程" value={keyword} onChange={(event) => { setKeyword(event.target.value); setPage(1); }} className="course-filter-search" />
              <ActionButton tooltip="刷新" icon={<ReloadOutlined />} onClick={() => { courses.refetch(); families.refetch(); }} />
              {hasFilters && (
                <Button type="text" className="course-filter-reset" onClick={() => {
                  setKeyword('');
                  setGradeFilter(undefined);
                  setSubjectFilter(undefined);
                  setTermFilter(undefined);
                  setStatusFilter(undefined);
                  setPage(1);
                }}>重置筛选</Button>
              )}
            </div>
            <ResourceFilterTags label="年级" value={gradeFilter} options={gradeOptions()} onChange={value => { setGradeFilter(value); setSubjectFilter(current => value && current && !subjectsForGrade(value, subjectCatalog).some(subject => subjectsMatch(subject, current)) ? undefined : current); setPage(1); }} />
            <ResourceFilterTags label="学科" value={subjectFilter} options={subjectOptions(gradeFilter, subjectCatalog)} onChange={value => { setSubjectFilter(value); setPage(1); }} />
            <ResourceFilterTags label="学习阶段" value={termFilter} options={termSelectOptions} onChange={value => { setTermFilter(value); setPage(1); }} />
            <ResourceFilterTags label="状态" value={statusFilter} options={[{ label: '启用', value: '启用' }, { label: '停用', value: '停用' }]} onChange={value => { setStatusFilter(value); setPage(1); }} />
            {canManage && selectedRowKeys.length > 0 && (
              <Button disabled={selectedRowKeys.length < 2} onClick={() => { setFamilyImportName(rows.find((row) => row.id === selectedRowKeys[0])?.name || ''); setFamilyImportOpen(true); }}>合并为共享目录（{selectedRowKeys.length}）</Button>
            )}
            {canManage && selectedRowKeys.length > 0 && (
              <Popconfirm
                title={`确定删除选中的 ${selectedRowKeys.length} 门课程吗？`}
                description="课程下的讲义和练习也会被移除。"
                okText="删除"
                cancelText="取消"
                okButtonProps={{ danger: true, loading: remove.isPending }}
                onConfirm={() => remove.mutate(selectedRowKeys)}
              >
                <Button danger icon={<DeleteOutlined />}>批量删除（{selectedRowKeys.length}）</Button>
              </Popconfirm>
            )}
          </div>
        </div>
        <Typography.Title level={5} style={{ padding: '0 16px' }}>共享目录课程系列</Typography.Title>
        <Table<CourseFamily>
          rowKey="id"
          dataSource={familyRows}
          pagination={familyPagination}
          locale={{ emptyText: '暂无课程系列。点击右上角新增后，一次创建所需班型。' }}
          columns={[
            { title: '课程系列', render: (_: unknown, family: CourseFamily) => <div><Typography.Link onClick={() => editFamily(family)}>{family.name}</Typography.Link><div className="sub">{family.grade} · {subjectLabel(family.subject)}</div></div> },
            { title: '学期 · 阶段', render: (_: unknown, family: CourseFamily) => `${family.semester.toUpperCase()} ${family.phase.toUpperCase()}` },
            { title: '班型', render: (_: unknown, family: CourseFamily) => <Space wrap size={4}>{family.courses.map((course) => <Tag key={course.id} color="green">{spaceById.get(course.learningSpaceId || '')?.level || '未标记'}</Tag>)}</Space> },
            { title: '共享目录', render: (_: unknown, family: CourseFamily) => `${family.curriculum.filter((node) => node.type === 'unit').length} Unit · ${family.curriculum.filter((node) => node.type === 'lesson').length} Lesson` },
            { title: '各班型内容', render: (_: unknown, family: CourseFamily) => <Space wrap>{family.courses.map((course) => <Button type="link" size="small" key={course.id} onClick={() => onViewMaterials(course.id)}>{spaceById.get(course.learningSpaceId || '')?.level}: 讲义 {course.materialNum}</Button>)}</Space> },
            ...(canManage ? [{ title: '操作', render: (_: unknown, family: CourseFamily) => <Space><Button size="small" onClick={() => editFamily(family)}>管理目录</Button><Button size="small" disabled={!availableFamilySpaces(family).length} onClick={() => { setFamilyAdding(family); setFamilyAddSpaceID(undefined); }}>添加班型</Button></Space> }] : [])
          ]}
        />
        {rows.length > 0 && <Typography.Title level={5} style={{ padding: '12px 16px 0' }}>原有独立课程</Typography.Title>}
        {rows.length > 0 && (viewMode === 'table' ? (
          <Table
            rowKey="id"
            rowSelection={rowSelection}
            dataSource={paged}
            pagination={false}
            locale={{ emptyText: hasFilters ? '没有符合条件的课程。' : '还没有课程，先新增课程。' }}
            columns={[
              { title: '课程', dataIndex: 'name', render: (name: string, row: Course) => <Typography.Link onClick={() => onViewMaterials(row.id)}>{name}</Typography.Link> },
              { title: '年级', dataIndex: 'grade' },
              { title: '学科', dataIndex: 'subject', render: (value: string) => subjectLabel(value) },
              { title: '学期 · 阶段', render: (_: unknown, row: Course) => spaceLabel(row) },
              { title: '课节数', dataIndex: 'lessonCount' },
              { title: '状态', dataIndex: 'status' },
              ...(canManage ? [{ title: '操作', render: (_: unknown, row: Course) => editAction(row) }] : [])
            ]}
          />
        ) : (
          <CardList
            rows={paged}
            rowKey={(course) => course.id}
            emptyText={hasFilters ? '没有符合条件的课程。' : '还没有课程，先新增课程。'}
            renderCard={(course) => (
              <InfoCard
                title={<Typography.Link onClick={() => onViewMaterials(course.id)}>{course.name}</Typography.Link>}
                subtitle={`${course.grade} · ${subjectLabel(course.subject)}`}
                status={<Tag color={course.status === '启用' ? 'green' : 'default'}>{course.status || '启用'}</Tag>}
                fields={[{ label: '学期 · 阶段', value: spaceLabel(course) }, { label: '课节数', value: `${course.lessonCount || 0} 节` }]}
                actions={editAction(course)}
              />
            )}
          />
        ))}
        {rows.length > 10 && <Pagination current={currentPage} pageSize={10} total={rows.length} showSizeChanger={false} onChange={(nextPage) => setPage(nextPage)} style={{ marginTop: 16 }} />}
      </Card>
      <Modal title="新增课程系列 · 选择班型" width={720} open={familySetupOpen} onCancel={() => setFamilySetupOpen(false)} onOk={continueFamilyCreate} okText="下一步：编辑共享目录" okButtonProps={{ disabled: !selectedFamilyIDs.length }}>
        {spaces.isPending && <Skeleton active paragraph={{ rows: 3 }} />}
        {spaces.isError && <Alert type="error" message="课程范围加载失败" action={<Button size="small" onClick={() => refetchSpaces()}>重试</Button>} />}
        {spaces.isSuccess && !scopeSpaces.length && <Alert type="info" message="当前账号没有可用的课程范围" />}
        {spaces.isSuccess && scopeSpaces.length > 0 && <>
          <Typography.Paragraph type="secondary">点击标签或搜索课程范围，再勾选本次开设的班型。</Typography.Paragraph>
          <ResourceFilterTags label="年级" value={activeFamilyFilters.grade} options={gradeOptions().filter(option => scopeSpaces.some(space => space.grade === option.value))} onChange={grade => updateFamilyFilters({ ...activeFamilyFilters, grade })} />
          <ResourceFilterTags label="学科" value={activeFamilyFilters.subject} options={familySubjectOptions(familySubjectSpaces, activeFamilyFilters.subject)} onChange={subject => updateFamilyFilters({ ...activeFamilyFilters, subject })} />
          <ResourceFilterTags label="学习阶段" value={activeFamilyFilters.term} options={termOptions(familyTermSpaces)} onChange={term => updateFamilyFilters({ ...activeFamilyFilters, term })} />
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 12 }}>
            <label htmlFor="family-scope-select">课程范围</label>
            <Button size="small" type="link" disabled={!Object.values(activeFamilyFilters).some(Boolean) && !familyScopeSearch} onClick={() => updateFamilyFilters({})}>清空筛选</Button>
          </div>
          <Select id="family-scope-select" showSearch allowClear={scopeGroups.length > 1} aria-label="课程系列范围" placeholder="搜索或选择课程范围" style={{ width: '100%', marginTop: 6 }} value={effectiveFamilyScope} options={scopeGroups}
            searchValue={familyScopeSearch} onSearch={setFamilyScopeSearch} onBlur={() => setFamilyScopeSearch('')}
            filterOption={(input, option) => input.toLowerCase().trim().split(/[\s·]+/).every(token => option?.search.includes(token))}
            onChange={(value) => { setFamilyScopeKey(value); setFamilyScopeSearch(''); if (value !== effectiveFamilyScope) setFamilySelection(undefined); }}
            notFoundContent="没有匹配的课程范围" />
          {effectiveFamilyScope && <div style={{ marginTop: 16 }}>
            <Typography.Paragraph strong id="family-level-label" style={{ marginBottom: 8 }}>本次开设班型</Typography.Paragraph>
            <Checkbox.Group aria-labelledby="family-level-label" value={selectedFamilyIDs} onChange={values => setFamilySelection({ scope: effectiveFamilyScope, ids: values.map(String) })} style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 16px' }}>
              {selectedFamilySpaces.map(space => <Checkbox key={space.id} value={space.id}>{space.level || '未标记'}</Checkbox>)}
            </Checkbox.Group>
            {existingFamilyCount > 0 && <Typography.Paragraph type="secondary" style={{ marginTop: 12, marginBottom: 0 }}>此范围已有 {existingFamilyCount} 个课程系列。如需为已有系列开班，可在课程列表选择「添加班型」。</Typography.Paragraph>}
          </div>}
        </>}
      </Modal>
      <Modal title="合并原有课程为共享目录" open={familyImportOpen} onCancel={() => setFamilyImportOpen(false)} onOk={() => familyImport.mutate()} okText="确认合并" okButtonProps={{ disabled: !familyImportName.trim() }} confirmLoading={familyImport.isPending}>
        <Typography.Paragraph>已选择 {selectedRowKeys.length} 门独立课程。系统会以第一门课程的目录为准，逐层比较其他课程的节点类型、名称和顺序。</Typography.Paragraph>
        <Typography.Paragraph type="secondary">只有同年级、学科、学期、阶段，且班型不同、目录完全一致时才能合并。原课程 ID、讲义和练习记录保留，课节绑定会映射到共享目录。</Typography.Paragraph>
        <Input aria-label="合并后的课程系列名称" placeholder="课程系列名称" value={familyImportName} onChange={(event) => setFamilyImportName(event.target.value)} />
        <div style={{ marginTop: 12 }}>{selectedRowKeys.map((id) => <Tag key={id}>{rows.find((row) => row.id === id)?.name || id}</Tag>)}</div>
      </Modal>
      <CourseDialog referenceCourseId={familyEditing?.courses[0]?.id} syncTargets={syncTargetsFor(familyEditing?.courses[0])} onSaveAndSync={familyEditing ? saveAndSync : undefined} form={familyForm} open={familyCreateOpen || Boolean(familyEditing)} editing dialogTitle={familyEditing ? '编辑课程系列共享目录' : '新增课程系列 · 编辑共享目录'} scopeLocked scopeSpaceId={familyEditing?.courses[0]?.learningSpaceId || familySpaceIDs[0]} loading={savingSync || familyCreate.isPending || familyUpdate.isPending} learningSpaces={spaces.data ?? []} allowedLearningSpaceIds={user?.learningSpaceIds ?? []} unrestricted={unrestricted} onCancel={() => { setFamilyCreateOpen(false); setFamilyEditing(null); familyForm.resetFields(); }} onSubmit={(values) => familyEditing ? familyUpdate.mutate(values) : familyCreate.mutate(values)} />
      <Modal title={`为“${familyAdding?.name || ''}”添加班型`} open={Boolean(familyAdding)} onCancel={() => setFamilyAdding(null)} onOk={() => familyAdd.mutate()} okText="添加班型" okButtonProps={{ disabled: !familyAddSpaceID }} confirmLoading={familyAdd.isPending}>
        <Typography.Paragraph type="secondary">新增班型直接使用系列共享目录；讲义和练习独立，从空内容开始。</Typography.Paragraph>
        <Select showSearch optionFilterProp="label" aria-label="选择新增班型" placeholder="选择班型" style={{ width: '100%' }} value={familyAddSpaceID} options={familyAdding ? availableFamilySpaces(familyAdding).map((space) => ({ value: space.id, label: `${space.level} · ${formatLearningSpace(space)}` })) : []} onChange={setFamilyAddSpaceID} />
      </Modal>
      {directorySource && <CourseDirectorySync unitIds={directoryUnits} initialTargetIds={directoryTargets} source={directorySource} courses={courses.data ?? []} spaces={spaces.data ?? []} onClose={() => setDirectorySource(undefined)} onMaterials={lessonId => { const source = directorySource; setDirectorySource(undefined); closeEditor(); setFamilyEditing(null); onViewMaterials(source.id, lessonId); }} />}
      <CourseDialog referenceCourseId={editing?.id} syncTargets={syncTargetsFor(editing || undefined)} onSaveAndSync={editing ? saveAndSync : undefined} form={form} open={open} editing={Boolean(editing)} copiedFrom={copiedFrom} copySummary={copySummary} loading={savingSync || save.isPending} learningSpaces={spaces.data ?? []} allowedLearningSpaceIds={user?.learningSpaceIds ?? []} unrestricted={unrestricted} onCancel={closeEditor} onSubmit={(values) => save.mutate(values)} />
      <Modal
        title="复制课程"
        open={Boolean(copying)}
        okText="复制"
        cancelText="取消"
        confirmLoading={copy.isPending}
        onCancel={() => setCopying(null)}
        onOk={() => copying && copy.mutate({ course: copying, learningSpaceId: copySpaceId || copying.learningSpaceId || '', withMaterials: copyMaterials, withHomework: copyHomework })}
      >
        <Typography.Paragraph type="secondary">目录、讲义和练习会一起复制到目标学习空间。学生提交和截止时间不会带过来。</Typography.Paragraph>
        <div style={{ marginBottom: 12 }}>
          <Typography.Text>复制到</Typography.Text>
          <Select
            showSearch
            optionFilterProp="label"
            style={{ width: '100%', marginTop: 8 }}
            value={copySpaceId}
            options={copying ? familyCopySpaces(copying).sort((left, right) => spaceSequence(left) - spaceSequence(right) || left.id.localeCompare(right.id)).map((space) => ({
              value: space.id,
              label: `${formatLearningSpace(space)}${space.id === copying.learningSpaceId ? '（原空间，复制后停用）' : ''}`
            })) : []}
            onChange={setCopySpaceId}
          />
        </div>
        <Checkbox checked={copyMaterials} onChange={(event) => setCopyMaterials(event.target.checked)}>同时复制讲义</Checkbox>
        <div style={{ marginTop: 8 }}>
          <Checkbox checked={copyHomework} onChange={(event) => setCopyHomework(event.target.checked)}>同时复制练习</Checkbox>
        </div>
      </Modal>
    </div>
  );
}

function spaceSequence(space: LearningSpace) {
  const semesterRank: Record<string, number> = { S1: 1, S2: 2, S3: 3 };
  const phaseRank: Record<string, number> = { Q1: 1, 期中: 1, Q2: 2, 期末: 2 };
  return (semesterRank[space.semester] ?? 9) * 10 + (phaseRank[space.phase] ?? 9);
}

function courseSpaceLabel(course: Course, spaceById: Map<string, LearningSpace>) {
  const space = course.learningSpaceId ? spaceById.get(course.learningSpaceId) : undefined;
  return space ? `${space.semester.toUpperCase()} ${space.phase.toUpperCase()}` : '—';
}

function courseTermKey(course: Course, spaceById: Map<string, LearningSpace>) {
  const space = course.learningSpaceId ? spaceById.get(course.learningSpaceId) : undefined;
  return space ? termKey(space.semester, space.phase) : '';
}

function termKey(semester: string, phase: string) {
  return `${semester}::${phase}`;
}

function familyScopeOf(space: LearningSpace) {
  return `${space.grade}::${space.subject}::${space.semester}::${space.phase}`;
}

function matchesFamilyFilters(scope: Pick<LearningSpace, 'grade' | 'subject' | 'semester' | 'phase'>, filters: FamilyScopeFilters) {
  return (!filters.grade || scope.grade === filters.grade)
    && (!filters.subject || subjectsMatch(scope.subject, filters.subject))
    && (!filters.term || termKey(scope.semester, scope.phase) === filters.term);
}

function availableFamilyFilters(spaces: LearningSpace[], filters: FamilyScopeFilters): FamilyScopeFilters {
  const grade = spaces.some(space => space.grade === filters.grade) ? filters.grade : undefined;
  const subject = filters.subject && spaces.some(space => matchesFamilyFilters(space, { grade, subject: filters.subject })) ? filters.subject : undefined;
  const term = filters.term && spaces.some(space => matchesFamilyFilters(space, { grade, subject, term: filters.term })) ? filters.term : undefined;
  return { grade, subject, term };
}

function termOptions(spaces: LearningSpace[]) {
  const labels = new Map<string, string>();
  for (const space of spaces) {
    const value = termKey(space.semester, space.phase);
    if (!value || labels.has(value)) continue;
    labels.set(value, `${space.semester.toUpperCase()} ${space.phase.toUpperCase()}`);
  }
  if (labels.size === 0) {
    for (const semester of DEFAULT_SEMESTERS) {
      for (const phase of DEFAULT_PHASES) {
        labels.set(termKey(semester, phase), `${semester.toUpperCase()} ${phase.toUpperCase()}`);
      }
    }
  }
  return Array.from(labels.entries())
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([value, label]) => ({ value, label }));
}

function familySubjectOptions(spaces: LearningSpace[], selected?: string) {
  const subjects = new Map<string, string>();
  for (const { subject } of spaces) {
    const label = subjectLabel(subject);
    if (!subjects.has(label)) subjects.set(label, selected && subjectsMatch(subject, selected) ? selected : subject);
  }
  return Array.from(subjects, ([label, value]) => ({ label, value }));
}

function subjectSearchAliases(subject: string) {
  return ['数学', '英语', '语文', '科学', '综合科学', '地理', '历史', '物理', '化学'].filter(alias => subjectsMatch(subject, alias)).join(' ');
}
