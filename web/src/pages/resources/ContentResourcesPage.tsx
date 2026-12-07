import { clampListPage, useListPagination } from '../../hooks/useListState';
import { useListState } from '../../hooks/useListState';
import { Alert, Button, Card, Checkbox, Form, Input, Modal, Popconfirm, Segmented, Select, Skeleton, Space, Table, Tag, Typography, message } from 'antd';
import { DownOutlined, RightOutlined, DeleteOutlined, DownloadOutlined, EditOutlined, EyeOutlined, HolderOutlined, PlusOutlined, ReloadOutlined, UploadOutlined } from '@ant-design/icons';
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { deleteData, getData, http, postData, postForm, putData } from '../../services/http';
import { ActionButton } from '../../components/ListViews';
import { ContentEditDialog, CourseDialog, type CourseFormValues, HomeworkSubmissionDialog, UploadDialog, homeworkTagOptions, materialTagOptions } from './ResourceDialogs';
import { canUpload, suggestMaterialTagCode } from './resource-shared';
import { MaterialUploadOverview } from './MaterialUploadOverview';
import { CourseDirectorySync } from './CourseDirectorySync';
import { orderMaterialsByDefault, orderMaterialsByFilename, orderMaterialsByLessonNumber } from './materialDisplayOrder';
import { curriculumLessonOptions, formatResourceCurriculumLabel, prepareCurriculumForSave, subjectsMatch, subjectLabel, suggestEquivalentCurriculumLessonId } from '../../utils/curriculum';
import type { Course, CourseUpsertRequest, CurrentUser, Homework, HomeworkSubmissionSummary, LearningSpace, Material, MaterialReorderRequest, MaterialSyncPreview, MaterialSyncRequest, MaterialSyncResult, QuestionBankItem, StudyPackage } from '../../types/starline';
import type { UploadFile } from 'antd';

type ResourceKind = 'materials' | 'homework';
type MaterialOrder = 'default' | 'filename' | 'number' | 'saved';
type UploadValues = { title: string; courseId: string; lessonId: string; tagCode?: string; allowDownload?: boolean; deadline?: string; deadlineAt?: string; assessmentType?: 'practice' | 'mock_exam'; questionIds?: string[]; fileList?: UploadFile[] };
type ContentValues = UploadValues & { status: string };
type MaterialUploadFailure = { fileName: string; reason: string; file: File; title: string; tagCode: string; allowDownload: boolean };
type MaterialUploadResult = { sourceCourseId: string; sourceLessonId: string; uploaded: Material[]; added: number; failures: MaterialUploadFailure[]; manual?: boolean; batchId?: string; noticePending?: boolean };

function materialTitleFromFile(fileName: string) {
  return fileName.replace(/\.[^.]+$/, '').trim() || fileName;
}

type MaterialPackRow = {
  key: string;
  courseId: string;
  course: string;
  lessonId: string;
  lessonLabel: string;
  subject?: string;
  ownerTeacherName?: string;
  createdAt?: string;
  materials: Material[];
};

function packKey(item: Pick<Material, 'id' | 'courseId' | 'lessonId'>) {
  return item.lessonId ? `${item.courseId || ''}::${item.lessonId}` : item.id;
}

function groupMaterialsByLesson(rows: Material[], courses: Course[]): MaterialPackRow[] {
  const packs = new Map<string, MaterialPackRow>();
  const order: string[] = [];
  for (const item of rows) {
    const key = packKey(item);
    const existing = packs.get(key);
    if (existing) {
      existing.materials.push(item);
      if (item.createdAt && (!existing.createdAt || item.createdAt > existing.createdAt)) existing.createdAt = item.createdAt;
      continue;
    }
    order.push(key);
    packs.set(key, {
      key,
      courseId: item.courseId || '',
      course: item.course,
      lessonId: item.lessonId || '',
      lessonLabel: formatResourceCurriculumLabel(item, courses.find((course) => course.id === item.courseId)),
      subject: item.subject,
      ownerTeacherName: item.ownerTeacherName,
      createdAt: item.createdAt,
      materials: [item]
    });
  }
  return order.map((key) => {
    const pack = packs.get(key)!;
    pack.materials.sort((left, right) => (left.sortOrder || Number.MAX_SAFE_INTEGER) - (right.sortOrder || Number.MAX_SAFE_INTEGER));
    return pack;
  });
}

function movePack(courseMaterials: Material[], sourceKey: string, targetKey: string) {
  if (sourceKey === targetKey) return courseMaterials;
  const sourceItems = courseMaterials.filter((item) => packKey(item) === sourceKey);
  if (sourceItems.length === 0) return courseMaterials;
  const without = courseMaterials.filter((item) => packKey(item) !== sourceKey);
  const targetIndex = without.findIndex((item) => packKey(item) === targetKey);
  if (targetIndex < 0) return courseMaterials;
  without.splice(targetIndex, 0, ...sourceItems);
  return without;
}

function deadlineAtValue(value?: string) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toISOString();
}

function moveMaterial(items: Material[], sourceID: string, targetID: string) {
  const sourceIndex = items.findIndex((item) => item.id === sourceID);
  const targetIndex = items.findIndex((item) => item.id === targetID);
  if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) return items;
  const next = [...items];
  const [source] = next.splice(sourceIndex, 1);
  next.splice(targetIndex, 0, source);
  return next;
}

export function ContentResourcesPage({ kind, user, courseId, syncLessonId, packageId, onClearFilter }: { kind: ResourceKind; user?: CurrentUser; courseId?: string; syncLessonId?: string; packageId?: string; onClearFilter?: () => void }) {
  const [open, setOpen] = useState(false);
  const uploadBatchId = useRef('');
  useEffect(() => {
    if (open) uploadBatchId.current = crypto.randomUUID();
  }, [open]);
  const [editing, setEditing] = useState<Material | Homework | null>(null);
  const [submissionHomework, setSubmissionHomework] = useState<Homework | null>(null);
  const [contentForm] = Form.useForm<ContentValues>();
  const [courseForm] = Form.useForm<CourseFormValues>();
  const [courseEditor, setCourseEditor] = useState<Course | null>(null);
  const [directorySync, setDirectorySync] = useState<{ source: Course; targetIds: string[]; unitIds: string[] } | null>(null);
  const client = useQueryClient();
  const title = kind === 'materials' ? '课程讲义' : '课后练习';
  const path = kind === 'materials' ? '/materials' : '/homework';
  const [keyword, setKeyword] = useListState(`resources:${kind}:keyword`, '');
  const [subject, setSubject] = useListState<string>(`resources:${kind}:subject`);
  const [grade, setGrade] = useListState<string>(`resources:${kind}:grade`);
  const [tagCode, setTagCode] = useListState<string>(`resources:${kind}:tagCode`);
  const [assessmentType, setAssessmentType] = useListState<string>(`resources:${kind}:assessmentType`);
  const [homeworkCourseId, setHomeworkCourseId] = useListState<string>(`resources:${kind}:homeworkCourseId`);
  const [uploaderId, setUploaderId] = useListState<string>(`resources:${kind}:uploaderId`);
  const [uploadedFrom, setUploadedFrom] = useListState(`resources:${kind}:uploadedFrom`, '');
  const [uploadedTo, setUploadedTo] = useListState(`resources:${kind}:uploadedTo`, '');
  const [draggingPackKey, setDraggingPackKey] = useState('');
  const [draggingMaterialId, setDraggingMaterialId] = useState('');
  const [materialOrder, setMaterialOrder] = useState<MaterialOrder>('default');
  const [filenamePreviews, setFilenamePreviews] = useState<Record<string, boolean>>({});
  const [draggingHomeworkId, setDraggingHomeworkId] = useState('');
  const [expandedPacks, setExpandedPacks] = useState<Record<string, boolean>>({});
  const [searchExpansion, setSearchExpansion] = useState<{ keyword: string; packs: Record<string, boolean> }>({ keyword: '', packs: {} });
  const [selectedRowKeys, setSelectedRowKeys] = useState<React.Key[]>([]);
  const [syncBatch, setSyncBatch] = useState<MaterialUploadResult | null>(null);
  const [syncCourseIds, setSyncCourseIds] = useState<string[]>([]);
  const [syncLessonIds, setSyncLessonIds] = useState<Record<string, string>>({});
  const [syncPreview, setSyncPreview] = useState<MaterialSyncPreview | null>(null);
  const [uploadTarget, setUploadTarget] = useState<{ courseId: string; lessonId: string; fixed?: boolean } | null>(null);
  const pagination = useListPagination(`resources:${kind}`, 10, JSON.stringify([keyword, subject, grade, tagCode, assessmentType, homeworkCourseId, uploaderId, uploadedFrom, uploadedTo, courseId, packageId]));
  const materialParams = Object.fromEntries(Object.entries({ keyword, subject, tagCode, uploaderId, uploadedFrom, uploadedTo }).filter(([, value]) => Boolean(value))) as Record<string, string>;
  const resources = useQuery({ queryKey: [kind, materialParams], queryFn: () => getData<(Material | Homework)[]>(path, kind === 'materials' ? materialParams : undefined) });
  const allMaterials = useQuery({ queryKey: ['materials', 'all-for-reorder'], enabled: kind === 'materials', queryFn: () => getData<Material[]>('/materials') });
  const courses = useQuery({ queryKey: ['courses-for-content-resources'], queryFn: () => getData<Course[]>('/courses') });
  const packages = useQuery({ queryKey: ['packages-for-content-resources'], enabled: Boolean(packageId), queryFn: () => getData<StudyPackage[]>('/packages') });
  const questions = useQuery({ queryKey: ['question-bank-for-homework'], enabled: kind === 'homework', queryFn: () => getData<QuestionBankItem[]>('/questions') });
  const learningSpaces = useQuery({ queryKey: ['learning-spaces-for-content-resources'], queryFn: () => getData<LearningSpace[]>('/learning-spaces') });
  const submissionSummary = useQuery({
    queryKey: ['homework-submissions', submissionHomework?.id],
    enabled: Boolean(submissionHomework?.id),
    queryFn: () => getData<HomeworkSubmissionSummary>(`/homework/${submissionHomework?.id}/submissions`)
  });
  const canManage = canUpload(kind, user);
  const pendingNoticeBatches = useQuery({ queryKey: ['pending-material-notice-batches'], enabled: kind === 'materials' && canManage, queryFn: () => getData<{ batchId: string; courseId: string; resourceCount: number }[]>('/materials/notification-batches') });
  const resumeNoticeBatches = useMutation({
    mutationFn: async () => {
      let failures = 0;
      for (const batch of pendingNoticeBatches.data || []) {
        try { await postData(`/materials/notification-batches/${encodeURIComponent(batch.batchId)}/complete`, { courseId: batch.courseId }); }
        catch { failures++; }
      }
      return failures;
    },
    onSuccess: failures => { client.invalidateQueries({ queryKey: ['pending-material-notice-batches'] }); if (failures) message.warning(`${failures} 次提醒汇总失败，可再次重试`); else { setSyncBatch(current => current ? { ...current, noticePending: false } : current); message.success('提醒已汇总'); } }
  });
  const canManageCourse = Boolean(user?.roles.some((role) => (['ops_staff', 'campus_admin', 'super_admin'].includes(role) || role === 'teacher' && user?.teacherLibrary?.canManageCourses !== false)));
  const unrestrictedCourseScope = Boolean(user?.roles.some((role) => ['ops_staff', 'campus_admin', 'super_admin'].includes(role)));
  const create = useMutation({
    mutationFn: async (values: UploadValues) => {
      const course = (courses.data ?? []).find((item) => item.id === values.courseId);
      if (!course) throw new Error('请选择课程');
	  if (kind === 'homework') return postData<Homework>('/homework', { title: values.title, courseId: course.id, learningSpaceId: course.learningSpaceId || '', lessonId: values.lessonId, tagCode: values.tagCode || '', deadlineAt: deadlineAtValue(values.deadlineAt), assessmentType: values.assessmentType || 'practice', status: '启用', questionIds: values.questionIds ?? [], allowDownload: Boolean(values.allowDownload) });
      const files = (values.fileList ?? []).map((item) => item.originFileObj).filter(Boolean) as File[];
      if (files.length === 0) throw new Error('请选择文件');
      const lessonLabel = formatResourceCurriculumLabel({ lessonId: values.lessonId }, course);
      const uploaded: Material[] = [];
      const batchId = uploadBatchId.current || crypto.randomUUID();
      const failures: MaterialUploadFailure[] = [];
      let added = 0;
      for (const file of files) {
        const tagCode = values.tagCode || suggestMaterialTagCode(file.name);
        const data = new FormData();
        data.append('batchId', batchId);
        const uploadTitle = values.title?.trim() || lessonLabel || materialTitleFromFile(file.name);
        data.append('title', uploadTitle);
        data.append('courseId', course.id);
        data.append('learningSpaceId', course.learningSpaceId || '');
		data.append('lessonId', values.lessonId);
        data.append('tagCode', tagCode);
		data.append('allowDownload', values.allowDownload ? 'true' : 'false');
        data.append('file', file);
        try {
          uploaded.push(await postForm<Material>('/materials', data));
          added += 1;
        } catch (error) {
          failures.push({ fileName: file.name, reason: error instanceof Error ? error.message : '上传失败', file, title: uploadTitle, tagCode, allowDownload: Boolean(values.allowDownload) });
        }
      }
      if (!uploaded.length) throw new Error(failures[0]?.reason || '上传失败，请稍后重试。');
      let noticePending = false;
      try { await postData(`/materials/notification-batches/${encodeURIComponent(batchId)}/complete`, { courseId: course.id }); }
      catch { noticePending = true; }
      return { sourceCourseId: course.id, sourceLessonId: values.lessonId, uploaded, added, failures, batchId, noticePending };
    },
    onSuccess: (result) => {
      if (kind === 'materials' && result && typeof result === 'object' && 'added' in result) {
        if (result.failures.length) message.warning(`本课资料已新增 ${result.added} 个；${result.failures.length} 个文件失败，可重新上传。`);
        else message.success(`本课资料已新增 ${result.added} 个。`);
        setSyncBatch(result);
        setSyncCourseIds([]);
        setSyncLessonIds({});
        setSyncPreview(null);
      } else {
        message.success('课后练习已发布。');
      }
      setOpen(false);
      setUploadTarget(null);
      client.invalidateQueries({ queryKey: [kind] });
      client.invalidateQueries({ queryKey: ['materials-overview'] });
      client.invalidateQueries({ queryKey: ['pending-material-notice-batches'] });
      if (kind === 'materials') client.invalidateQueries({ queryKey: ['materials', 'all-for-reorder'] });
    },
    onError: (error: Error) => message.error(error.message || '保存失败，请稍后重试。')
  });
  const sourceSyncCourse = syncBatch ? (courses.data ?? []).find((item) => item.id === syncBatch.sourceCourseId) : undefined;
  const sourceSyncSpace = sourceSyncCourse ? (learningSpaces.data ?? []).find((item) => item.id === sourceSyncCourse.learningSpaceId) : undefined;
  const syncCandidates = sourceSyncCourse && sourceSyncSpace ? (courses.data ?? []).filter((course) => {
    if (course.id === sourceSyncCourse.id || course.grade !== sourceSyncCourse.grade || course.subject.trim().toLowerCase() !== sourceSyncCourse.subject.trim().toLowerCase()) return false;
    if (sourceSyncCourse.familyId && course.familyId !== sourceSyncCourse.familyId) return false;
    const space = (learningSpaces.data ?? []).find((item) => item.id === course.learningSpaceId);
    return Boolean(space && space.semester === sourceSyncSpace.semester && space.phase === sourceSyncSpace.phase);
  }) : [];
  const materialSyncRequest = (): MaterialSyncRequest => ({
    sourceCourseId: syncBatch?.sourceCourseId || '',
    sourceLessonId: syncBatch?.sourceLessonId || '',
    materialIds: syncBatch?.uploaded.map((item) => item.id) || [],
    targets: syncCourseIds.map((courseId) => ({ courseId, lessonId: syncLessonIds[courseId] || '' }))
  });
  const startManualSync = (row: MaterialPackRow) => {
    const published = row.materials.filter((item) => item.fileId && item.tagCode && ['启用', '已发布', '可预览'].includes(item.status) && (!item.publishStatus || item.publishStatus === '已发布'));
    if (!row.courseId || !row.lessonId || !published.length) {
      message.warning('当前课节没有可同步的已发布讲义。');
      return;
    }
    setSyncBatch({ sourceCourseId: row.courseId, sourceLessonId: row.lessonId, uploaded: published, added: 0, failures: [], manual: true });
    setSyncCourseIds([]);
    setSyncLessonIds({});
    setSyncPreview(null);
  };
  const previewSync = useMutation({
    mutationFn: () => postData<MaterialSyncPreview>('/materials/sync-preview', materialSyncRequest()),
    onSuccess: setSyncPreview,
    onError: (error: Error) => message.error(error.message || '同步预检查失败，请检查目标课节。')
  });
  const retryFailedUploads = useMutation({
    mutationFn: async () => {
      if (!syncBatch) throw new Error('没有需要重试的文件');
      const succeeded: Material[] = [];
      const failures: MaterialUploadFailure[] = [];
      for (const item of syncBatch.failures) {
        const data = new FormData();
        if (syncBatch.batchId) data.append('batchId', syncBatch.batchId);
        data.append('title', item.title);
        data.append('courseId', syncBatch.sourceCourseId);
        data.append('learningSpaceId', sourceSyncCourse?.learningSpaceId || '');
        data.append('lessonId', syncBatch.sourceLessonId);
        data.append('tagCode', item.tagCode);
        data.append('allowDownload', item.allowDownload ? 'true' : 'false');
        data.append('file', item.file);
        try {
          succeeded.push(await postForm<Material>('/materials', data));
        } catch (error) {
          failures.push({ ...item, reason: error instanceof Error ? error.message : '上传失败' });
        }
      }
      let noticePending = Boolean(syncBatch.noticePending);
      if (syncBatch.batchId) {
        try { await postData(`/materials/notification-batches/${encodeURIComponent(syncBatch.batchId)}/complete`, { courseId: syncBatch.sourceCourseId }); noticePending = false; }
        catch { noticePending = true; }
      }
      return { succeeded, failures, noticePending };
    },
    onSuccess: ({ succeeded, failures, noticePending }) => {
      setSyncBatch((current) => {
        if (!current) return current;
        return { ...current, uploaded: [...current.uploaded, ...succeeded], added: current.added + succeeded.length, failures, noticePending };
      });
      setSyncPreview(null);
      if (failures.length) message.warning(`${succeeded.length} 个文件重试成功，仍有 ${failures.length} 个失败。`);
      else message.success('失败文件已全部重新上传，可继续同步。');
      client.invalidateQueries({ queryKey: ['materials'] });
      client.invalidateQueries({ queryKey: ['materials-overview'] });
      client.invalidateQueries({ queryKey: ['pending-material-notice-batches'] });
    },
    onError: (error: Error) => message.error(error.message || '重新上传失败，请稍后重试。')
  });
  const retryNoticeBatch = useMutation({
    mutationFn: async () => {
      if (!syncBatch?.batchId) throw new Error('上传批次不存在');
      return postData(`/materials/notification-batches/${encodeURIComponent(syncBatch.batchId)}/complete`, { courseId: syncBatch.sourceCourseId });
    },
    onSuccess: () => { setSyncBatch(current => current ? { ...current, noticePending: false } : current); message.success('提醒已汇总'); client.invalidateQueries({ queryKey: ['pending-material-notice-batches'] }); },
    onError: (error: Error) => message.error(error.message || '提醒汇总失败，请重试')
  });
  const executeSync = useMutation({
    mutationFn: () => postData<MaterialSyncResult>('/materials/sync', { ...materialSyncRequest(), snapshot: syncPreview?.snapshot || '' }),
    onSuccess: (result) => {
      const created = result.targets.reduce((total, item) => total + item.created, 0);
      message.success(result.alreadySynced ? '这些资料已经同步完成。' : `已同步到 ${result.targets.length} 门课程：新增 ${created} 个。`);
      setSyncBatch(null);
      setSyncPreview(null);
      client.invalidateQueries({ queryKey: ['materials'] });
      client.invalidateQueries({ queryKey: ['materials-overview'] });
      client.invalidateQueries({ queryKey: ['pending-material-notice-batches'] });
      client.invalidateQueries({ queryKey: ['courses'] });
      client.invalidateQueries({ queryKey: ['content'] });
    },
    onError: (error: Error) => message.error(`目标同步未完成：${error.message || '请稍后重试。'}`)
  });
  const closeSync = () => {
    setSyncBatch(null);
    setSyncCourseIds([]);
    setSyncLessonIds({});
    setSyncPreview(null);
  };
  const changeSyncCourses = (values: string[]) => {
    setSyncCourseIds(values);
    setSyncPreview(null);
    setSyncLessonIds((current) => {
      const next: Record<string, string> = {};
      for (const courseId of values) {
        if (current[courseId]) {
          next[courseId] = current[courseId];
          continue;
        }
        const target = syncCandidates.find((course) => course.id === courseId);
        const suggestion = sourceSyncCourse && target ? suggestEquivalentCurriculumLessonId(sourceSyncCourse.curriculum, syncBatch?.sourceLessonId || '', target.curriculum) : undefined;
        if (suggestion) next[courseId] = suggestion;
      }
      return next;
    });
  };
  const save = useMutation({
    mutationFn: async (values: ContentValues) => {
      if (!editing) throw new Error('请选择要维护的内容');
      const course = (courses.data ?? []).find((item) => item.id === values.courseId);
      if (!course) throw new Error('请选择课程范围');
	  if (kind === 'materials') {
        const payload = { title: values.title, courseId: course.id, learningSpaceId: course.learningSpaceId, lessonId: values.lessonId, tagCode: values.tagCode || '', status: values.status || '已发布', allowDownload: Boolean(values.allowDownload) };
        const file = values.fileList?.[0]?.originFileObj;
        if (!file) return putData<Material>(`/materials/${editing.id}`, payload);
        const data = new FormData();
        Object.entries(payload).forEach(([key, value]) => data.append(key, String(value)));
        data.append('file', file);
        return putData<Material>(`/materials/${editing.id}`, data);
      }
	  return putData<Homework>(`/homework/${editing.id}`, { title: values.title, courseId: course.id, learningSpaceId: course.learningSpaceId, lessonId: values.lessonId, tagCode: values.tagCode || '', deadlineAt: deadlineAtValue(values.deadlineAt), assessmentType: values.assessmentType || 'practice', status: values.status || '启用', questionIds: values.questionIds ?? [], allowDownload: Boolean(values.allowDownload) });
    },
    onSuccess: () => {
      message.success(kind === 'materials' ? '课程讲义已保存。' : '课后练习已保存。');
      setEditing(null);
      contentForm.resetFields();
      client.invalidateQueries({ queryKey: [kind] });
      client.invalidateQueries({ queryKey: ['permissions'] });
      if (kind === 'materials') client.invalidateQueries({ queryKey: ['materials-overview'] });
      client.invalidateQueries({ queryKey: ['pending-material-notice-batches'] });
    },
    onError: (error: Error) => message.error(error.message || '保存失败，请检查课程范围和发布状态。')
  });
  const saveCourse = useMutation({
    mutationFn: (values: CourseFormValues) => {
      if (!courseEditor) throw new Error('请选择要维护的课程');
      const { grade: _grade, subject: _subject, curriculum = [], ...courseValues } = values;
      const body: CourseUpsertRequest = {
        ...courseValues,
        curriculum: prepareCurriculumForSave(curriculum),
        status: values.status || '启用'
      };
      return putData<Course>(`/courses/${courseEditor.id}`, body);
    },
    onSuccess: () => {
      message.success('课程目录已保存，当前上传可直接选择新课节。');
      setCourseEditor(null);
      courseForm.resetFields();
      client.invalidateQueries({ queryKey: ['courses-for-content-resources'] });
      client.invalidateQueries({ queryKey: ['curriculum-references'] });
      client.invalidateQueries({ queryKey: ['materials'] });
      client.invalidateQueries({ queryKey: ['homework'] });
      client.invalidateQueries({ queryKey: ['teaching-plans'] });
      client.invalidateQueries({ queryKey: ['courses'] });
      client.invalidateQueries({ queryKey: ['content'] });
      client.invalidateQueries({ queryKey: ['materials-overview'] });
      client.invalidateQueries({ queryKey: ['pending-material-notice-batches'] });
    },
    onError: (error: Error) => { client.invalidateQueries({ queryKey: ['curriculum-references'] }); message.error(error.message || '保存课程目录失败，请检查层级关系。'); }
  });
  const directoryTargets = (courses.data ?? []).filter(course => {
    const sourceSpace = learningSpaces.data?.find(space => space.id === courseEditor?.learningSpaceId);
    const space = learningSpaces.data?.find(item => item.id === course.learningSpaceId);
    return courseEditor && sourceSpace && space && course.id !== courseEditor.id && course.status === '启用' && course.grade === courseEditor.grade && subjectsMatch(course.subject, courseEditor.subject) && space.semester === sourceSpace.semester && space.phase === sourceSpace.phase && (unrestrictedCourseScope || (user?.learningSpaceIds ?? []).includes(space.id));
  }).map(course => ({ value: course.id, label: course.name }));
  const saveCourseAndSync = (values: CourseFormValues, targetIds: string[], unitIds: string[]) => {
    if (saveCourse.isPending) return;
    saveCourse.mutate(values, { onSuccess: source => setDirectorySync({ source, targetIds, unitIds }) });
  };
  const removeContent = useMutation({
    mutationFn: (id: string) => deleteData(`${path}/${id}`),
    onSuccess: () => {
      message.success(kind === 'materials' ? '课程讲义已删除。' : '课后练习已删除。');
      client.invalidateQueries({ queryKey: [kind] });
		if (kind === 'materials') client.invalidateQueries({ queryKey: ['materials', 'all-for-reorder'] });
      if (kind === 'materials') client.invalidateQueries({ queryKey: ['materials-overview'] });
      client.invalidateQueries({ queryKey: ['pending-material-notice-batches'] });
    },
    onError: (error: Error) => message.error(error.message || '删除失败，请稍后重试。')
  });
  const retryPreview = useMutation({
    mutationFn: (fileId: string) => postData(`/files/${fileId}/preview/retry`, {}),
    onSuccess: () => {
      message.success('已重新提交课件预览生成。');
      client.invalidateQueries({ queryKey: [kind] });
    },
    onError: (error: Error) => message.error(error.message || '重新生成失败，请稍后重试。')
  });
  const reorderMaterials = useMutation({
    mutationFn: (values: MaterialReorderRequest) => postData('/materials/reorder', values),
    onSuccess: async (_data, values) => {
      const refreshMaterials = client.invalidateQueries({ queryKey: ['materials'] });
      void client.invalidateQueries({ queryKey: ['materials-overview'] });
      void client.invalidateQueries({ queryKey: ['pending-material-notice-batches'] });
      await refreshMaterials;
      if (values.lessonId) {
        const key = packKey({ courseId: values.courseId, lessonId: values.lessonId, id: '' });
        setFilenamePreviews(current => ({ ...current, [key]: false }));
      }
      message.success('讲义展示顺序已保存，小程序会同步更新。');
    },
    onError: (error: Error) => message.error(error.message || '排序保存失败，请刷新后重试。')
  });
  const reorderHomework = useMutation({
    mutationFn: (values: { courseId: string; homeworkIds: string[] }) => postData('/homework/reorder', values),
    onSuccess: () => { message.success('练习展示顺序已保存，小程序会同步更新。'); client.invalidateQueries({ queryKey: ['homework'] }); },
    onError: (error: Error) => message.error(error.message || '排序保存失败，请刷新后重试。')
  });
  const removeSelected = useMutation({
    mutationFn: async (ids: string[]) => { for (const id of ids) await deleteData(`${path}/${id}`); },
    onSuccess: (_data, ids) => { message.success(`已删除 ${ids.length} 项内容。`); setSelectedRowKeys([]); client.invalidateQueries({ queryKey: [kind] }); if (kind === 'materials') client.invalidateQueries({ queryKey: ['materials-overview'] });
      client.invalidateQueries({ queryKey: ['pending-material-notice-batches'] }); },
    onError: (error: Error) => message.error(error.message || '批量删除失败，请稍后重试。')
  });
  const openFile = async (url: unknown, download = false, name?: unknown) => {
    if (!url) return message.warning('这个文件还不能查看');
    try {
      const response = await http.get<Blob>(String(url).replace(/^\/api/, ''), { responseType: 'blob' });
      const blob = URL.createObjectURL(response.data);
      if (download) {
        const link = document.createElement('a');
        link.href = blob;
        link.download = String(name || '文件');
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(blob), 60_000);
      } else {
        window.open(blob, '_blank', 'noopener,noreferrer');
        window.setTimeout(() => URL.revokeObjectURL(blob), 5 * 60_000);
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : '';
      message.error(reason || (download ? '下载失败，请稍后重试。' : '预览打不开，请下载原文件查看。'));
    }
  };
  const openEdit = (item: Material | Homework) => {
    setEditing(item);
    contentForm.setFieldsValue({
      fileList: [],
      title: item.title,
      courseId: item.courseId || '',
	  lessonId: item.lessonId || '',
      tagCode: item.tagCode || '',
	  allowDownload: 'allowDownload' in item ? Boolean(item.allowDownload) : false,
      deadline: 'deadline' in item ? item.deadline : '',
		deadlineAt: 'deadlineAt' in item ? item.deadlineAt?.slice(0, 16) : '',
		assessmentType: 'assessmentType' in item ? (item.assessmentType || 'practice') : 'practice',
      status: kind === 'materials' ? (item.publishStatus === '停用' || item.status === '停用' ? '停用' : '已发布') : item.status === '已发布' ? '启用' : item.status || '启用',
      questionIds: 'questionIds' in item ? item.questionIds ?? [] : []
    });
  };
  const selectedCourse = (courses.data ?? []).find((item) => item.id === courseId);
  const uploadCourse = (courses.data ?? []).find((item) => item.id === uploadTarget?.courseId) ?? selectedCourse;
  const selectedPackage = (packages.data ?? []).find((item) => item.id === packageId);
  const packageIncludesMaterials = Boolean(selectedPackage?.contentTypeCodes?.includes('handout'));
  const packageSpaceIds = new Set(selectedPackage?.learningSpaceIds ?? []);
  const packageCourseIds = new Set((courses.data ?? []).filter((item) => packageSpaceIds.has(item.learningSpaceId || '')).map((item) => item.id));
  const tableRows = ((resources.data ?? []) as Array<Material | Homework>).filter((item) => {
    const itemCourse = (courses.data ?? []).find((course) => course.id === item.courseId);
    if (grade && itemCourse?.grade !== grade) return false;
    if (kind === 'homework') {
      if (keyword.trim() && !item.title.toLowerCase().includes(keyword.trim().toLowerCase())) return false;
      if (tagCode && item.tagCode !== tagCode) return false;
      if (assessmentType && (item as Homework).assessmentType !== assessmentType) return false;
      if (homeworkCourseId && item.courseId !== homeworkCourseId) return false;
    }
    if (courseId) return item.courseId === courseId || (selectedCourse && item.course === selectedCourse.name);
    if (packageId) return Boolean(packageIncludesMaterials && (packageSpaceIds.has(item.learningSpaceId || '') || packageCourseIds.has(item.courseId || '')));
    return true;
  });
  const filterDescription = selectedCourse
    ? `正在查看“${selectedCourse.name}”的全部课程讲义。`
    : selectedPackage
      ? `正在查看“${selectedPackage.name}”套餐包含的全部课程讲义。`
      : packageId && !packages.isLoading
        ? '未找到对应套餐，请返回查看全部课程讲义。'
        : '按课节维护 HD / Blank / HW / Exam / Special，一次上传一套资料。';
  const loading = resources.isLoading || courses.isLoading || (Boolean(packageId) && packages.isLoading);
  const loadError = resources.error || courses.error || (Boolean(packageId) && packages.error);

  const materialPacks = kind === 'materials' ? groupMaterialsByLesson(tableRows as Material[], courses.data ?? []) : [];
  const completeDisplayMaterials = (row: MaterialPackRow) => {
    const visible = new Map(row.materials.map(item => [item.id, item]));
    const complete = (allMaterials.data ?? []).filter(item => packKey(item) === row.key);
    const completeIds = new Set(complete.map(item => item.id));
    const merged = [...complete.map(item => visible.get(item.id) ?? item), ...row.materials.filter(item => !completeIds.has(item.id))];
    merged.sort((a, b) => (a.sortOrder || Number.MAX_SAFE_INTEGER) - (b.sortOrder || Number.MAX_SAFE_INTEGER));
    if (materialOrder === 'number') return orderMaterialsByLessonNumber(merged);
    if (materialOrder === 'saved') return merged;
    if (merged.some(item => item.customOrder)) return filenamePreviews[row.key] ? orderMaterialsByFilename(merged) : merged;
    return materialOrder === 'default' ? orderMaterialsByDefault(merged) : orderMaterialsByFilename(merged);
  };
  const displayMaterials = (row: MaterialPackRow) => {
    const visible = new Set(row.materials.map(item => item.id));
    return completeDisplayMaterials(row).filter(item => visible.has(item.id));
  };
  const searchKeyword = keyword.trim();
  // Search overrides preserve the browsing state when the query is cleared.
  const isPackExpanded = (key: string) => searchKeyword
    ? (searchExpansion.keyword === searchKeyword ? searchExpansion.packs[key] : undefined) ?? true
    : expandedPacks[key] ?? false;
  const setPackExpansion = (keys: string[], expanded: boolean) => {
    const updates = Object.fromEntries(keys.map(key => [key, expanded]));
    if (searchKeyword) {
      setSearchExpansion(current => ({ keyword: searchKeyword, packs: { ...(current.keyword === searchKeyword ? current.packs : {}), ...updates } }));
    } else {
      setExpandedPacks(current => ({ ...current, ...updates }));
    }
  };
  const materialPage = clampListPage(pagination.current, materialPacks.length, pagination.pageSize);
  const visibleMaterialPacks = materialPacks.slice((materialPage - 1) * pagination.pageSize, materialPage * pagination.pageSize);
  const autoSyncOpened = useRef('');
  useEffect(() => {
    const key = `${courseId}:${syncLessonId}`;
    if (!syncLessonId || !courseId || !canManage || loading || loadError || autoSyncOpened.current === key) return;
    autoSyncOpened.current = key;
    const row = materialPacks.find(pack => pack.courseId === courseId && pack.lessonId === syncLessonId);
    if (row) startManualSync(row);
    else message.warning('当前课节没有可同步的已发布讲义');
  }, [courseId, syncLessonId, canManage, loading, loadError, materialPacks]);
  const selectedPacks = materialPacks.filter((pack) => selectedRowKeys.includes(pack.key));
  const selectedDeleteIds = kind === 'materials' ? selectedPacks.flatMap((pack) => pack.materials.map((item) => item.id)) : selectedRowKeys.map(String);

  const handlePackDrop = (target: MaterialPackRow) => {
    if (!allMaterials.data) {
      setDraggingPackKey('');
      message.info('资料正在加载，请稍后再试。');
      return;
    }
    const sourceKey = draggingPackKey;
    setDraggingPackKey('');
    if (!sourceKey || sourceKey === target.key || reorderMaterials.isPending) return;
    const sourceItems = (allMaterials.data ?? []).filter((item) => packKey(item) === sourceKey);
    const targetItems = (allMaterials.data ?? []).filter((item) => packKey(item) === target.key);
    if (!sourceItems.length || !targetItems.length) return;
    if (sourceItems[0].courseId !== target.courseId) {
      message.warning('讲义只能在同一课程内调整顺序。');
      return;
    }
    const courseMaterials = (allMaterials.data ?? []).filter((item) => item.courseId === target.courseId);
    const reordered = movePack(courseMaterials, sourceKey, target.key);
    if (reordered === courseMaterials) return;
    reorderMaterials.mutate({ courseId: target.courseId || '', materialIds: reordered.map((item) => item.id) });
  };

  const handleMaterialMove = (sourceId: string, target: Material) => {
    setDraggingMaterialId('');
    if (!sourceId || sourceId === target.id || reorderMaterials.isPending) return;
    if (!allMaterials.data) {
      message.info('资料正在加载，请稍后再试。');
      return;
    }
    const source = allMaterials.data.find((item) => item.id === sourceId);
    if (!source) return;
    if (!target.courseId || source.courseId !== target.courseId || packKey(source) !== packKey(target)) {
      message.warning('文件只能在同一课节内调整顺序。');
      return;
    }
    const row = materialPacks.find(pack => pack.key === packKey(target));
    if (!row || !target.lessonId) return;
    const complete = completeDisplayMaterials(row);
    const visibleIds = new Set(row.materials.map(item => item.id));
    const visible = complete.filter(item => visibleIds.has(item.id));
    const reordered = moveMaterial(visible, sourceId, target.id);
    if (reordered === visible) return;
    let index = 0;
    const materialIds = complete.map(item => visibleIds.has(item.id) ? reordered[index++].id : item.id);
    reorderMaterials.mutate({ courseId: target.courseId, lessonId: target.lessonId, materialIds });
  };

  const handleHomeworkDrop = (target: Homework) => {
    const source = (resources.data ?? []).find((item) => item.id === draggingHomeworkId) as Homework | undefined;
    setDraggingHomeworkId('');
    if (!source || source.id === target.id || source.courseId !== target.courseId) return;
    const items = (resources.data ?? []).filter((item): item is Homework => 'assessmentType' in item && item.courseId === target.courseId);
    const reordered = moveMaterial(items as unknown as Material[], source.id, target.id);
    reorderHomework.mutate({ courseId: target.courseId || '', homeworkIds: reordered.map((item) => item.id) });
  };

  const subjectOptions = Array.from(new Set((resources.data ?? []).map((row) => row.subject).filter(Boolean))).map((value) => ({ label: subjectLabel(value), value }));
  const gradeOptions = Array.from(new Set((courses.data ?? []).map((course) => course.grade).filter(Boolean))).map((value) => ({ label: value, value }));
  const tagOptions = kind === 'materials' ? materialTagOptions : homeworkTagOptions;
  const courseOptions = (courses.data ?? []).map((course) => ({ label: course.name, value: course.id }));
  const tagQuickFilters = <div className="content-filter-tags" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', width: '100%', paddingTop: 4 }}><Typography.Text type="secondary">主标签</Typography.Text><Button size="small" type={!tagCode ? 'primary' : 'default'} onClick={() => setTagCode(undefined)}>全部</Button>{tagOptions.map((option) => <Button key={option.value} size="small" type={tagCode === option.value ? 'primary' : 'default'} onClick={() => setTagCode(option.value)}>{option.label}</Button>)}</div>;
  const uploaderOptions = Array.from(new Map((resources.data ?? []).filter((row): row is Material => 'ownerTeacherId' in row && Boolean(row.ownerTeacherId)).map((row) => [row.ownerTeacherId as string, { label: row.ownerTeacherName || row.ownerTeacherId as string, value: row.ownerTeacherId as string }])).values());
  return <div className="page-stack">
    <div className="page-heading">
      <div>
        <Typography.Title level={3}>{kind === 'materials' ? selectedCourse?.name || selectedPackage?.name || title : title}</Typography.Title>
        <Typography.Text type="secondary">{kind === 'materials' ? filterDescription : '从题库选题并发布到学习空间。'}</Typography.Text>
      </div>
      {canManage && <Button type="primary" icon={kind === 'materials' ? <UploadOutlined /> : <PlusOutlined />} onClick={() => { setUploadTarget(null); setOpen(true); }}>{kind === 'materials' ? '上传讲义' : '新建课后练习'}</Button>}
    </div>
    {kind === 'materials' && Boolean(pendingNoticeBatches.data?.length) && <Alert type="warning" showIcon message={`${pendingNoticeBatches.data?.length} 次上传的提醒待汇总`} action={<Button loading={resumeNoticeBatches.isPending} onClick={() => resumeNoticeBatches.mutate()}>汇总提醒</Button>} />}
    {kind === 'materials' && !courseId && !packageId && <MaterialUploadOverview courses={courses.data ?? []} canManage={canManage} onUpload={(targetCourseId, lessonId) => { setUploadTarget({ courseId: targetCourseId, lessonId }); setOpen(true); }} onOpenFile={(item, download) => openFile(download ? item.downloadUrl : item.previewUrl, download, item.fileName)} />}
    {kind === 'materials' && <Card><div><Space wrap><Input.Search allowClear placeholder="搜索课节或文件名" value={keyword} onChange={(event) => setKeyword(event.target.value)} style={{ width: 220 }} /><Select allowClear placeholder="年级" value={grade} onChange={setGrade} options={gradeOptions} style={{ width: 130 }} /><Select allowClear placeholder="学科" value={subject} onChange={setSubject} options={subjectOptions} style={{ width: 130 }} /><Select allowClear showSearch placeholder="上传人" value={uploaderId} onChange={setUploaderId} options={uploaderOptions} style={{ width: 150 }} /><Input type="date" value={uploadedFrom} onChange={(event) => setUploadedFrom(event.target.value)} /><Input type="date" value={uploadedTo} onChange={(event) => setUploadedTo(event.target.value)} /><Button onClick={() => { setKeyword(''); setGrade(undefined); setSubject(undefined); setTagCode(undefined); setUploaderId(undefined); setUploadedFrom(''); setUploadedTo(''); }}>重置</Button></Space>{tagQuickFilters}</div></Card>}
    {kind === 'homework' && <Card><div><Space wrap><Input.Search allowClear placeholder="搜索练习标题" value={keyword} onChange={(event) => setKeyword(event.target.value)} style={{ width: 220 }} /><Select allowClear placeholder="年级" value={grade} onChange={setGrade} options={gradeOptions} style={{ width: 130 }} /><Select allowClear showSearch optionFilterProp="label" placeholder="课程" value={homeworkCourseId} onChange={setHomeworkCourseId} options={courseOptions} style={{ width: 220 }} /><Select allowClear placeholder="练习类型" value={assessmentType} onChange={setAssessmentType} options={[{ label: '常规练习', value: 'practice' }, { label: '模拟考试', value: 'mock_exam' }]} style={{ width: 150 }} /><Button onClick={() => { setKeyword(''); setGrade(undefined); setTagCode(undefined); setAssessmentType(undefined); setHomeworkCourseId(undefined); }}>重置</Button></Space>{tagQuickFilters}</div></Card>}
    {canManage && selectedDeleteIds.length > 0 && <div style={{ marginBottom: 12 }}><Popconfirm title={`确定删除选中的 ${selectedDeleteIds.length} 项内容吗？`} description="删除后学生将无法再查看这些内容。" okText="删除" cancelText="取消" okButtonProps={{ danger: true, loading: removeSelected.isPending }} onConfirm={() => removeSelected.mutate(selectedDeleteIds)}><Button danger icon={<DeleteOutlined />}>批量删除（{selectedDeleteIds.length}）</Button></Popconfirm></div>}

    {loading ? <Skeleton active /> : loadError ? <Alert type="error" message={`${title}加载失败，请稍后重试。`} /> : <Card extra={<Space wrap>
      {kind === 'materials' && <>
        <Segmented<MaterialOrder>
          aria-label="文件显示顺序"
          value={materialOrder}
          onChange={(value) => { setMaterialOrder(value); setDraggingMaterialId(''); }}
          options={[{ label: '默认顺序', value: 'default' }, { label: '按文件名', value: 'filename' }, { label: '按编号', value: 'number' }, { label: '已保存顺序', value: 'saved' }]}
        />
        <Button disabled={!visibleMaterialPacks.some(row => !isPackExpanded(row.key))} onClick={() => setPackExpansion(visibleMaterialPacks.map(row => row.key), true)}>全部展开</Button>
        <Button disabled={!visibleMaterialPacks.some(row => isPackExpanded(row.key))} onClick={() => setPackExpansion(visibleMaterialPacks.map(row => row.key), false)}>全部收起</Button>
      </>}
      <ActionButton tooltip="刷新" icon={<ReloadOutlined />} onClick={() => {
        void resources.refetch();
        if (kind === 'materials') void allMaterials.refetch();
      }} />
      {kind === 'materials' && canManage && materialOrder !== 'number' && <Typography.Text type="secondary">拖动文件或使用方向键调整顺序</Typography.Text>}
      {(courseId || packageId) && onClearFilter && <Button type="link" onClick={onClearFilter}>查看全部讲义</Button>}
    </Space>}>
      {kind === 'materials' ? (
        <Table<MaterialPackRow>
          className="material-pack-table"
          rowKey="key"
          rowSelection={canManage ? { selectedRowKeys, onChange: (keys) => setSelectedRowKeys(keys) } : undefined}
          dataSource={materialPacks}
          pagination={{ ...pagination, current: materialPage }}
          onRow={(row) => {
            if (!canManage) return {};
            return {
              onDragOver: (event) => event.preventDefault(),
              onDrop: (event) => { event.preventDefault(); handlePackDrop(row); },
              onDragEnd: () => setDraggingPackKey('')
            };
          }}
          columns={[
            { title: '课节与文件', render: (_: unknown, row: MaterialPackRow) => (
              <div className="lesson-pack">
                <div className={`lesson-pack-info${isPackExpanded(row.key) ? ' is-expanded' : ''}`}>
                  <div className="lesson-pack-heading">
                    {canManage && <button type="button" className="material-sort-handle" title="拖动调整同一课程内课节顺序" disabled={reorderMaterials.isPending} draggable={!reorderMaterials.isPending} onDragStart={(event) => { setDraggingMaterialId(''); setDraggingPackKey(row.key); event.dataTransfer.effectAllowed = 'move'; }}><HolderOutlined /></button>}
                    <button type="button" className="lesson-pack-toggle" aria-expanded={isPackExpanded(row.key)} aria-controls={`lesson-files-${encodeURIComponent(row.key)}`} onClick={() => setPackExpansion([row.key], !isPackExpanded(row.key))}>
                      {isPackExpanded(row.key) ? <DownOutlined /> : <RightOutlined />}
                      <strong>{row.lessonLabel}</strong>
                    </button>
                    <span className="lesson-pack-summary">{[...new Set(row.materials.map(item => item.tagCode || '未标签'))].map(tag => `${tag} ${row.materials.filter(item => (item.tagCode || '未标签') === tag).length}`).join(' · ')}</span>
                    {canManage && <Button
                      size="small"
                      icon={<UploadOutlined />}
                      aria-label={`上传资料到${row.course} · ${row.lessonLabel}`}
                      disabled={!curriculumLessonOptions((courses.data ?? []).find((course) => course.id === row.courseId)?.curriculum).some((lesson) => lesson.value === row.lessonId)}
                      onClick={() => { setUploadTarget({ courseId: row.courseId, lessonId: row.lessonId, fixed: true }); setOpen(true); }}
                    >上传资料</Button>}
                    {(materialOrder === 'default' || materialOrder === 'filename') && row.materials.some(item => item.customOrder) && <span>
                      <span>{filenamePreviews[row.key] ? '文件名顺序' : '自定义顺序'}</span>
                      <Button type="link" size="small" onClick={() => setFilenamePreviews(current => ({ ...current, [row.key]: !current[row.key] }))}>{filenamePreviews[row.key] ? '查看自定义顺序' : '查看文件名顺序'}</Button>
                    </span>}
                    <span className="lesson-pack-count">{row.materials.length} 份文件</span>
                    <Button type="link" size="small" aria-expanded={isPackExpanded(row.key)} aria-controls={`lesson-files-${encodeURIComponent(row.key)}`} onClick={() => setPackExpansion([row.key], !isPackExpanded(row.key))}>{isPackExpanded(row.key) ? '收起文件' : '展开文件'}</Button>
                  </div>
                  <div className="lesson-pack-meta">
                    <span>课程：{row.course || '—'}</span>
                    <span>学科：{subjectLabel(row.subject || '') || '—'}</span>
                    <span>上传人：{row.ownerTeacherName || '—'}</span>
                    <span>最近上传：{row.createdAt || '—'}</span>
                  </div>
                </div>
                <div hidden={!isPackExpanded(row.key)} id={`lesson-files-${encodeURIComponent(row.key)}`} className="lesson-pack-files" aria-label={`${row.lessonLabel}的文件`}>
                {displayMaterials(row).map((item, index) => {
                  const deleteAction = canManage ? <Popconfirm
                    title={`确定删除“${item.tagCode || item.title}”吗？`}
                    description="删除后，学生将无法再查看这份资料。"
                    okText="删除"
                    okButtonProps={{ danger: true, loading: removeContent.isPending }}
                    cancelText="取消"
                    onConfirm={() => removeContent.mutate(item.id)}
                  ><ActionButton tooltip={`删除${item.tagCode || '资料'}`} danger icon={<DeleteOutlined />} /></Popconfirm> : null;
                  return (
                    <div key={item.id} className={`lesson-pack-file${draggingMaterialId === item.id ? ' is-dragging' : ''}`}
                      onDragOver={(event) => { if (draggingMaterialId) { event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'move'; } }}
                      onDrop={(event) => { if (draggingMaterialId) { event.preventDefault(); event.stopPropagation(); handleMaterialMove(draggingMaterialId, item); } }}
                    >
                      {canManage && materialOrder !== 'number' && Boolean(row.lessonId) && <button type="button" className="material-sort-handle" aria-label={`调整文件顺序：${item.fileName || item.title}`} title="拖动调整同一课节内文件顺序，也可用上下方向键调整" disabled={reorderMaterials.isPending} draggable={!reorderMaterials.isPending}
                        onDragStart={(event) => { event.stopPropagation(); setDraggingPackKey(''); setDraggingMaterialId(item.id); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', item.id); }}
                        onDragEnd={(event) => { event.stopPropagation(); setDraggingMaterialId(''); }}
                        onKeyDown={(event) => {
                          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                          event.preventDefault();
                          const target = displayMaterials(row)[index + (event.key === 'ArrowUp' ? -1 : 1)];
                          if (target) handleMaterialMove(item.id, target);
                        }}
                      ><HolderOutlined /></button>}
                      <span className="lesson-pack-file-number">{String(index + 1).padStart(2, '0')}</span>
                      <Tag className="lesson-pack-file-tag">{item.tagCode || '未标签'}</Tag>
                      <div className="lesson-pack-file-detail">
                        <span className="lesson-pack-file-name" title={item.fileName || item.title}>{item.fileName || item.title}</span>
                        <span className="lesson-pack-file-uploaded">上传时间：{item.createdAt || '—'}</span>
                        <span className={`lesson-pack-file-status${item.previewStatus === '转换失败' ? ' is-error' : ''}`}>{item.previewStatus || item.publishStatus || item.status}</span>
                      </div>
                      <Space className="lesson-pack-file-actions" size={4} wrap>
                        <ActionButton tooltip={`预览${item.tagCode || ''}`} icon={<EyeOutlined />} disabled={item.previewStatus !== '可预览'} onClick={() => openFile(item.previewUrl, false, item.fileName)}>预览</ActionButton>
                        <ActionButton tooltip={`下载${item.tagCode || ''}`} icon={<DownloadOutlined />} onClick={() => openFile(item.downloadUrl, true, item.fileName)}>下载</ActionButton>
                        {canManage && <ActionButton tooltip={`编辑${item.tagCode || ''}`} icon={<EditOutlined />} onClick={() => openEdit(item)} />}
                        {deleteAction}
                      </Space>
                    </div>
                  );
                })}
                </div>
              </div>
            ) }
          ]}
        />
      ) : (
      <Table<Material | Homework>
        rowKey="id"
        rowSelection={canManage ? { selectedRowKeys, onChange: (keys) => setSelectedRowKeys(keys) } : undefined}
        dataSource={tableRows}
        pagination={pagination}
        onRow={(row) => {
          if (!canManage) return {};
          return {
            onDragOver: (event) => event.preventDefault(),
            onDrop: (event) => { event.preventDefault(); handleHomeworkDrop(row as Homework); },
            onDragEnd: () => setDraggingHomeworkId('')
          };
        }}
        columns={[
          ...(canManage ? [{ title: '排序', width: 64, render: (_: unknown, row: Material | Homework) => <button type="button" className="material-sort-handle" title="拖动调整同一课程内顺序" draggable onDragStart={(event) => { setDraggingHomeworkId((row as Homework).id); event.dataTransfer.effectAllowed = 'move'; }}><HolderOutlined /></button> }] : []),
          { title: '标题', dataIndex: 'title' },
		  { title: '目录', render: (_: unknown, row: Material | Homework) => formatResourceCurriculumLabel(row, (courses.data ?? []).find((course) => course.id === row.courseId)) },
		  { title: '类型', render: (_: unknown, row: Material | Homework) => (row as Homework).assessmentType === 'mock_exam' ? '模拟考试' : '常规练习' },
          { title: '截止时间', render: (_: unknown, row: Material | Homework) => (row as Homework).deadlineAt ? new Date((row as Homework).deadlineAt as string).toLocaleString() : '不设截止' },
          { title: '课程', dataIndex: 'course' },
          { title: '状态', render: (_: unknown, row: Material | Homework) => { const status = row.status; return <div><div>{status}</div>{row.previewError && <Typography.Text type={status === '转换失败' ? 'danger' : 'secondary'} style={{ fontSize: 12 }}>{row.previewError}</Typography.Text>}</div>; } },
          { title: '操作', render: (_: unknown, row: Material | Homework) => {
            const deleteAction = canManage ? <Popconfirm
              title={`确定删除“${row.title}”吗？`}
              description="删除后，学生将无法再查看这份练习；已有学生提交记录的练习不能删除，请改为停用。"
              okText="删除"
              okButtonProps={{ danger: true, loading: removeContent.isPending }}
              cancelText="取消"
              onConfirm={() => removeContent.mutate(row.id)}
            ><ActionButton tooltip="删除" danger icon={<DeleteOutlined />} /></Popconfirm> : null;
            return <Space><ActionButton tooltip="查看提交详情" icon={<EyeOutlined />} onClick={() => setSubmissionHomework(row as Homework)} />{canManage && <ActionButton tooltip="编辑" icon={<EditOutlined />} onClick={() => openEdit(row)} />}{deleteAction}</Space>;
          } }
        ]}
      />
      )}
    </Card>}
    <HomeworkSubmissionDialog homework={submissionHomework} summary={submissionSummary.data} loading={submissionSummary.isLoading} error={Boolean(submissionSummary.error)} onCancel={() => setSubmissionHomework(null)} />
    {open && <UploadDialog kind={kind} open loading={create.isPending} courses={courses.data ?? []} questions={questions.data ?? []} learningSpaces={learningSpaces.data ?? []} materials={(kind === 'materials' ? (resources.data ?? []) : []) as Material[]} initialCourse={uploadCourse} initialLessonId={uploadTarget?.lessonId} fixedTarget={uploadTarget?.fixed} onManageCurriculum={canManageCourse ? (course) => { setCourseEditor(course); courseForm.setFieldsValue({ ...course, grade: course.grade, subject: course.subject, curriculum: course.curriculum ?? [] }); } : undefined} onCancel={() => { setOpen(false); setUploadTarget(null); }} onSubmit={(values) => create.mutate(values)} />}
    <ContentEditDialog kind={kind} form={contentForm} item={editing} loading={save.isPending} courses={courses.data ?? []} questions={questions.data ?? []} learningSpaces={learningSpaces.data ?? []} onCancel={() => setEditing(null)} onSubmit={(values) => save.mutate(values)} />
    <CourseDialog referenceCourseId={courseEditor?.id} syncTargets={directoryTargets} onSaveAndSync={courseEditor ? saveCourseAndSync : undefined} form={courseForm} open={Boolean(courseEditor)} editing loading={saveCourse.isPending} learningSpaces={learningSpaces.data ?? []} allowedLearningSpaceIds={user?.learningSpaceIds ?? []} unrestricted={unrestrictedCourseScope} onCancel={() => { setCourseEditor(null); courseForm.resetFields(); }} onSubmit={(values) => saveCourse.mutate(values)} />
    {directorySync && <CourseDirectorySync source={directorySync.source} courses={courses.data ?? []} spaces={learningSpaces.data ?? []} unitIds={directorySync.unitIds} initialTargetIds={directorySync.targetIds} onClose={() => setDirectorySync(null)} onMaterials={lessonId => {
      const sourceId = directorySync.source.id;
      const row = groupMaterialsByLesson((allMaterials.data ?? []) as Material[], courses.data ?? []).find(pack => pack.courseId === sourceId && pack.lessonId === lessonId);
      if (!row) { message.warning('当前课节没有可同步的已发布讲义。'); return; }
      setDirectorySync(null);
      startManualSync(row);
    }} />}
    <Modal
      title={syncBatch?.manual ? '跨班型同步课节讲义' : '同步本次课程讲义'}
      open={Boolean(syncBatch)}
      width={760}
      styles={{ body: { maxHeight: '60vh', overflowY: 'auto' } }}
      onCancel={closeSync}
      footer={[
        <Button key="cancel" onClick={closeSync}>暂不同步</Button>,
        syncPreview
          ? <Button key="sync" type="primary" loading={executeSync.isPending} onClick={() => executeSync.mutate()}>确认同步到 {syncCourseIds.length} 门课程</Button>
          : <Button key="preview" type="primary" loading={previewSync.isPending} disabled={!syncCourseIds.length || syncCourseIds.some((id) => !syncLessonIds[id])} onClick={() => previewSync.mutate()}>检查同步内容</Button>
      ]}
    >
      <Alert type="info" showIcon message={`${syncBatch?.manual ? '当前课节已选取' : '源课程已上传'} ${syncBatch?.uploaded.length || 0} 份已发布资料，可选择同步到同年级、学科、学期和阶段的课程。`} description="同步后各课程资料独立维护；即使目标课节已有同标签资料，本次文件也会独立新增。" style={{ marginBottom: 16 }} />
      {syncBatch?.noticePending && <Alert type="warning" showIcon message="资料已上传，提醒汇总未完成" action={<Button loading={retryNoticeBatch.isPending} onClick={() => retryNoticeBatch.mutate()}>重试提醒汇总</Button>} style={{ marginBottom: 16 }} />}
      {syncBatch?.failures.length ? <Alert type="warning" showIcon message={`${syncBatch.failures.length} 个文件上传失败，不会参与同步`} description={<div><div>{syncBatch.failures.map((item) => `${item.fileName}：${item.reason}`).join('；')}</div><Button size="small" style={{ marginTop: 8 }} loading={retryFailedUploads.isPending} onClick={() => retryFailedUploads.mutate()}>只重新上传失败文件</Button></div>} style={{ marginBottom: 16 }} /> : null}
      <Typography.Text strong>{syncBatch?.manual ? '源课节资料' : '本次资料'}</Typography.Text>
      <div style={{ margin: '8px 0 16px' }}>{syncBatch?.uploaded.map((item) => <Tag key={item.id}>{item.tagCode || '未标签'} · {item.fileName}</Tag>)}</div>
      <Typography.Text strong>目标课程</Typography.Text>
      {syncCandidates.length ? <Checkbox.Group value={syncCourseIds} onChange={(values) => changeSyncCourses(values.map(String))} style={{ display: 'grid', gap: 12, marginTop: 10, maxHeight: 240, overflowY: 'auto' }}>
        {syncCandidates.map((course) => <div key={course.id} className="material-sync-target-row">
          <Checkbox value={course.id}>{course.name} <Tag>{course.status}</Tag></Checkbox>
          <Select showSearch optionFilterProp="label" placeholder="选择对应课节" disabled={!syncCourseIds.includes(course.id)} value={syncLessonIds[course.id]} options={curriculumLessonOptions(course.curriculum)} onChange={(lessonId) => { setSyncLessonIds((current) => ({ ...current, [course.id]: lessonId })); setSyncPreview(null); }} />
        </div>)}
      </Checkbox.Group> : <Alert type="warning" showIcon message="没有符合年级、学科、学期和阶段条件的其他课程。" style={{ marginTop: 12 }} />}
      {syncPreview ? <div style={{ marginTop: 20 }}>
        <Typography.Text strong>确认变更</Typography.Text>
        {syncPreview.targets.map((target) => <Card key={target.courseId} size="small" title={target.courseName} style={{ marginTop: 10 }}>
          <div style={{ marginBottom: 8 }}>{[target.curriculum.unit, target.curriculum.chapter, target.curriculum.lesson].filter(Boolean).join(' · ')}</div>
          {target.items.map((item) => <div key={item.sourceMaterialId}><Tag color="green">新增</Tag>{item.tagCode} · {item.title}</div>)}
        </Card>)}
      </div> : null}
    </Modal>
  </div>;
}
