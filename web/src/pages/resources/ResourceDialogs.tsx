import { subjectShortLabel } from '../../utils/subject-colors';
import { Alert, Button, Card, Checkbox, Empty, Form, Input, InputNumber, Modal, Pagination, Radio, Select, Skeleton, Space, Table, Tag, Typography, Upload, message } from 'antd';
import type { FormInstance, TableColumnsType, UploadFile } from 'antd';
import { CheckCircleOutlined, DeleteOutlined, DownloadOutlined, EditOutlined, EyeOutlined, InboxOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';
import { getData, http, postData, postForm, putData } from '../../services/http';
import { FormDrawer } from '../../components/FormDrawer';
import { ActionButton, CardList, InfoCard, ListViewToggle, TagGroup, useListViewMode } from '../../components/ListViews';
import { ALL_SUBJECTS, DEFAULT_ACADEMIC_YEAR, academicYearForDate, curriculumLessonOptions, curriculumSiblings, formatLearningSpace, gradeIndex, gradeOptions, nextCurriculumSortOrder, phaseLabel, semesterLabel, semesterOptions, subjectLabel, subjectOptions, subjectsForGrade, subjectsMatch, useSubjectCatalog } from '../../utils/curriculum';
import type { Course, CourseUpsertRequest, CurriculumReference, CurriculumReferenceMove, CurrentUser, Homework, HomeworkSubmissionSummary, HomeworkUpdateRequest, LearningSpace, Material, MaterialUpdateRequest, NoticeCreateRequest, PackageUpsertRequest, QuestionBankItem, QuestionBankUpsertRequest, Review, ReviewCompleteRequest, SettingUpdateRequest, StudyPackage } from '../../types/starline';

type Kind = 'packages' | 'content' | 'questions' | 'materials' | 'homework' | 'review' | 'notices' | 'logs' | 'settings';
type UploadKind = Extract<Kind, 'materials' | 'homework'>;
type PackageFormValues = PackageUpsertRequest;
type NoticeFormValues = NoticeCreateRequest;
export type CourseFormValues = CourseUpsertRequest & {
  grade?: string;
  subject?: string;
};
type SettingFormValues = SettingUpdateRequest;
type ContentFormValues = {
  fileList?: UploadFile[];
  title: string;
  courseId: string;
	lessonId: string;
  deadline?: string;
	deadlineAt?: string;
	assessmentType?: 'practice' | 'mock_exam';
  status: string;
  questionIds?: string[];
  allowDownload?: boolean;
};
type QuestionFormValues = QuestionBankUpsertRequest;
const referenceKey = (ref: { kind: string; id: string }) => `${ref.kind}:${ref.id}`;

const CONTENT_TYPE_NAME: Record<string, string> = {
  course: '课程',
  question: '题',
  handout: '课程讲义'
};

export const materialTagOptions = [
  { label: 'HD', value: 'HD' },
  { label: 'Blank', value: 'Blank' },
  { label: 'HW', value: 'HW' },
  { label: 'Exam', value: 'Exam' },
  { label: 'Special', value: 'Special' }
];

export const homeworkTagOptions = [
  { label: 'TK', value: 'TK' }
];

function packageContentLabel(codes?: string[]) {
  const order = ['course', 'question', 'handout', 'download'];
  return order.filter((code) => codes?.includes(code)).map((code) => CONTENT_TYPE_NAME[code]).join('+');
}

function autoPackageName(values: {
  academicYear?: string;
  grade?: string;
  subject?: string;
  semester?: string;
  level?: string;
  learningSpaceIds?: string[];
  contentTypeCodes?: string[];
  learningSpaces: LearningSpace[];
}) {
  const { academicYear, grade, subject, semester, level, learningSpaceIds, contentTypeCodes, learningSpaces } = values;
  const parts = [academicYear, grade, semesterLabel(semester), subject, level].filter(Boolean).map(String);
  const selectedPhases = learningSpaces
    .filter((space) => learningSpaceIds?.includes(space.id))
    .map((space) => phaseLabel(space.phase))
    .filter(Boolean);
  const phases = Array.from(new Set(selectedPhases));
  if (phases.length > 0) parts.push(phases.join('+'));
  const content = packageContentLabel(contentTypeCodes);
  if (content) parts.push(content);
  return parts.join(' ');
}

function uploadFileListFromEvent(event: { fileList?: UploadFile[] }) {
  return event?.fileList ?? [];
}

function uploadFileTitle(file: UploadFile) {
  return String(file.name || '文件');
}

import { RichTextInput, courseSelectOptions, optionFromValues, questionAnswerOptions, questionTitle, questionTypeLabel, questionsForCourse, settingLabel, statusTag, suggestMaterialTagCode, uniqueValues } from './resource-shared';

function QuestionCheckboxGroup({
  value = [],
  onChange,
  selectedCourse,
  questions
}: {
  value?: string[];
  onChange?: (values: string[]) => void;
  selectedCourse?: Course;
  questions: QuestionBankItem[];
}) {
  if (!selectedCourse) {
    return <Typography.Text type="secondary">请先选择课程范围</Typography.Text>;
  }
  if (questions.length === 0) {
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有匹配课程范围的启用题目，请先到题库出题。" />;
  }
  return (
    <Checkbox.Group value={value} onChange={(checkedValues) => onChange?.(checkedValues.map(String))} style={{ width: '100%' }}>
      <Space direction="vertical" size={8} style={{ width: '100%' }}>
        {questions.map((question) => (
          <Checkbox key={question.id} value={question.id}>
            <Space direction="vertical" size={0}>
              <Typography.Text>{questionTitle(question)}</Typography.Text>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {question.grade} · {semesterLabel(question.semester)} · {question.subject} · {questionTypeLabel(question.type)} · {question.score} 分
              </Typography.Text>
            </Space>
          </Checkbox>
        ))}
      </Space>
    </Checkbox.Group>
  );
}

export function HomeworkSubmissionDialog({
  homework,
  summary,
  loading,
  error,
  onCancel
}: {
  homework: Homework | null;
  summary?: HomeworkSubmissionSummary;
  loading: boolean;
  error: boolean;
  onCancel: () => void;
}) {
  const rows = summary?.students ?? [];
  return (
    <Modal
      title={summary?.homeworkTitle || homework?.title || '提交明细'}
      open={Boolean(homework)}
      footer={null}
      onCancel={onCancel}
      width={760}
      destroyOnHidden
    >
      {loading && <Skeleton active />}
      {error && <Alert type="error" showIcon message="提交明细加载失败，请稍后重试。" />}
      {!loading && !error && summary && (
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          <Alert
            type="info"
            showIcon
            message={`应提交 ${summary.totalNum} 人，已提交 ${summary.submittedNum} 人`}
          />
          <Table
            rowKey="studentId"
            size="small"
            dataSource={rows}
            pagination={{ pageSize: 8 }}
            columns={[
              { title: '学生姓名', dataIndex: 'studentName' },
              { title: '手机号', dataIndex: 'phone', width: 140 },
              { title: '提交时间', dataIndex: 'submittedAt', width: 170, render: (value) => value || '-' },
              { title: '批改状态', dataIndex: 'reviewStatus', width: 110, render: (value) => statusTag(String(value || '未提交')) }
            ]}
          />
        </Space>
      )}
    </Modal>
  );
}

export function ReviewBoard({ rows, onOpen, onAssign, onException }: { rows: Review[]; onOpen: (record: Record<string, unknown>) => void; onAssign?: (review: Review) => void; onException?: (review: Review) => void }) {
  const columns = ['待批改', '批改异常', '待复核', '已批改'];
  const statusOf = (review: Review) => {
    if (review.status === '批改异常') return '批改异常';
    if (review.status === '待复核') return '待复核';
    if (review.status === '已批改') return '已批改';
    return '待批改';
  };
  if (rows.length === 0) return <Empty description="暂时没有待批改练习。" />;
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))', gap: 16 }}>
      {columns.map((status) => {
        const items = rows.filter((row) => statusOf(row) === status);
        return (
          <div key={status} style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <Typography.Text strong>{status}</Typography.Text>
              <Tag>{items.length}</Tag>
            </div>
            <Space direction="vertical" size={10} style={{ width: '100%' }}>
              {items.length === 0 ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无" />
              ) : items.map((review) => (
                <Card key={review.id} size="small">
                  <Space direction="vertical" size={6} style={{ width: '100%' }}>
                    <Typography.Text strong>{review.studentName}</Typography.Text>
                    <Typography.Text type="secondary">{review.homework}</Typography.Text>
                    <Space wrap>
                      <Tag color="blue">{review.packageName}</Tag>
                      <Tag color="green">系统评分 {review.systemScore}</Tag>{review.exceptionReason && <Tag color="red">{review.exceptionClass} · {review.exceptionReason}</Tag>}
					  <Tag color={review.reviewerTeacherName ? 'purple' : 'orange'}>{review.reviewerTeacherName ? `负责老师：${review.reviewerTeacherName}` : '待教务分派'}</Tag>
                    </Space>
					<Space wrap>
					  <Button size="small" type="primary" onClick={() => onOpen(review as unknown as Record<string, unknown>)}>
						填写反馈
					  </Button>
					  {onException && <Button size="small" onClick={() => onException(review)}>标记异常</Button>}
                      {onAssign && <Button size="small" onClick={() => onAssign(review)}>{review.reviewerTeacherName ? '转派' : '分派'}</Button>}
					</Space>
                  </Space>
                </Card>
              ))}
            </Space>
          </div>
        );
      })}
    </div>
  );
}

export function SettingDialog({
  form,
  setting,
  loading,
  onCancel,
  onSubmit
}: {
  form: ReturnType<typeof Form.useForm<SettingFormValues>>[0];
  setting: SettingFormValues | null;
  loading: boolean;
  onCancel: () => void;
  onSubmit: (values: SettingFormValues) => void;
}) {
  return (
    <FormDrawer
      title="编辑系统设置"
      open={Boolean(setting)}
      onCancel={onCancel}
      onSubmit={() => form.submit()}
      submitting={loading}
    >
      <Form form={form} layout="vertical" preserve={false} onFinish={onSubmit}>
        <Form.Item name="key" label="设置项">
          <Select
            disabled
            options={setting ? [{ label: settingLabel(setting.key), value: setting.key }] : []}
          />
        </Form.Item>
        <Form.Item name="value" label="当前值" rules={[{ required: true, message: '请输入设置值' }]}>
          <Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} placeholder="请输入设置值" />
        </Form.Item>
      </Form>
    </FormDrawer>
  );
}

export function defaultCourseName({ grade, subject, semester = '', phase = '' }: {
  grade: string;
  subject: string;
  semester?: string;
  phase?: string;
}) {
  const index = gradeIndex(grade);
  const code = index >= 0 ? `G${index + 1}` : grade;
  const term = (semester + phase).toUpperCase();
  return `${code}${term} ${subjectShortLabel(subject).trim() || subject}`;
}

export function CourseDialog({
  form,
  open,
  editing,
  dialogTitle,
  scopeLocked,
  scopeSpaceId,
  copiedFrom,
  copySummary,
  loading,
  learningSpaces,
  allowedLearningSpaceIds,
  unrestricted,
  onCancel,
  syncTargets,
  onSaveAndSync,
  referenceCourseId,
  onSubmit
}: {
  form: ReturnType<typeof Form.useForm<CourseFormValues>>[0];
  open: boolean;
  editing: boolean;
  dialogTitle?: string;
  scopeLocked?: boolean;
  scopeSpaceId?: string;
  copiedFrom?: string;
  copySummary?: { materialCopied: number; homeworkCopied: number; spaceChanged: boolean };
  loading: boolean;
  learningSpaces: LearningSpace[];
  allowedLearningSpaceIds: string[];
  unrestricted: boolean;
  onCancel: () => void;
  onSubmit: (values: CourseFormValues) => void;
  syncTargets?: { value: string; label: string }[];
  onSaveAndSync?: (values: CourseFormValues, targetCourseIds: string[], unitIds: string[]) => void;
  referenceCourseId?: string;
}) {
  const [syncUnitIds, setSyncUnitIds] = useState<string[] | null>(null);
  const [syncTargetIds, setSyncTargetIds] = useState<string[]>([]);
  const lastAutoName = useRef('');
  const [curriculumNodes, setCurriculumNodes] = useState<CourseFormValues['curriculum']>([]);
  const [curriculumError, setCurriculumError] = useState('');
  const [checkingReferences, setCheckingReferences] = useState(false);
  const [referenceMoves, setReferenceMoves] = useState<CurriculumReferenceMove[]>([]);
  const [referenceAction, setReferenceAction] = useState<{ refs: CurriculumReference[]; ids: string[]; snapshot: string; mode: 'view' | 'delete' | 'repair' } | null>(null);
  const [referenceTarget, setReferenceTarget] = useState<string>();
  const directoryReferences = useQuery({
    queryKey: ['curriculum-references', referenceCourseId],
    queryFn: () => postData<CurriculumReference[]>(`/courses/${referenceCourseId}/curriculum-references`, { includeAll: true }),
    enabled: Boolean(open && referenceCourseId), retry: false, staleTime: 0
  });
  const effectiveReferences = (refs: CurriculumReference[]) => {
    const byId = new Map(curriculumNodes.map(node => [node.id, node]));
    const parentIds = new Set(curriculumNodes.map(node => node.parentId));
    const options = curriculumLessonOptions(curriculumNodes);
    return refs.map(ref => {
      const move = referenceMoves.find(item => referenceKey(item) === referenceKey(ref) && item.fromLessonId === ref.lessonId);
      const lessonId = move?.toLessonId || ref.lessonId;
      const invalid = Boolean(lessonId && (!byId.has(lessonId) || parentIds.has(lessonId)));
      return { ...ref, lessonId, invalidBinding: invalid, path: options.find(item => item.value === lessonId)?.label || (invalid ? `目录关联已失效（${lessonId}）` : ref.path) };
    });
  };
  const visibleReferences = effectiveReferences(directoryReferences.data || []);
  const invalidReferences = visibleReferences.filter(ref => ref.invalidBinding);
  const staleMoves = directoryReferences.data ? referenceMoves.filter(move => !directoryReferences.data.some(ref => referenceKey(ref) === referenceKey(move) && ref.courseId === move.courseId && ref.lessonId === move.fromLessonId)) : [];


  const [originalSpaceId, setOriginalSpaceId] = useState('');
  const currentCurriculum = useRef(curriculumNodes);
  currentCurriculum.current = curriculumNodes;
  const [collapsedUnits, setCollapsedUnits] = useState<Set<string>>(new Set());
  const [collapsedChapters, setCollapsedChapters] = useState<Set<string>>(new Set());
  const [unitCount, setUnitCount] = useState(1);
  const [chapterCounts, setChapterCounts] = useState<Record<string, number>>({});
  const [lessonCounts, setLessonCounts] = useState<Record<string, number>>({});
  const availableSpaces = useMemo(
    () => learningSpaces.filter((space) => (space.selectable !== false || editing && space.id === originalSpaceId || scopeLocked && space.id === scopeSpaceId) && (unrestricted || allowedLearningSpaceIds.includes(space.id))),
    [allowedLearningSpaceIds, learningSpaces, unrestricted, editing, originalSpaceId, scopeLocked, scopeSpaceId]
  );
  const subjectCatalog = useSubjectCatalog();
  const grade = Form.useWatch('grade', form);
  const subject = Form.useWatch('subject', form);
  const selectedSpaceId = Form.useWatch('learningSpaceId', form);
  const scopeChanged = Boolean(open && referenceCourseId && originalSpaceId && selectedSpaceId && selectedSpaceId !== originalSpaceId && !scopeLocked);
  const scopeImpact = useQuery({
    queryKey: ['curriculum-scope-impact', referenceCourseId, selectedSpaceId],
    queryFn: () => postData<CurriculumReference[]>(`/courses/${referenceCourseId}/curriculum-references`, { targetLearningSpaceId: selectedSpaceId }),
    enabled: scopeChanged,
    retry: false,
    staleTime: 0
  });
  const blockedScope = scopeChanged && Boolean(scopeImpact.data?.some(ref => ref.blocking));
  const gradeSelectOptions = gradeOptions().filter((option) => availableSpaces.some((space) => space.grade === option.value));
  const subjectSelectOptions = subjectOptions(grade, subjectCatalog).filter((option) => (
    availableSpaces.some((space) => space.grade === grade && space.subject === option.value)
  ));
  const spaceOptions = availableSpaces
    .filter((space) => (!grade || space.grade === grade) && (!subject || space.subject === subject))
    .map((space) => ({ label: formatLearningSpace(space), value: space.id }));
  const hasSpaceOptions = spaceOptions.length > 0;
  const selectedSpace = availableSpaces.find((space) => space.id === selectedSpaceId);
  const autoCourseName = selectedSpace
    ? defaultCourseName(selectedSpace)
    : grade && subject
      ? defaultCourseName({ grade, subject })
      : '';

  useEffect(() => {
    if (!autoCourseName || editing) return;
    const currentName = String(form.getFieldValue('name') || '').trim();
    if (currentName && currentName !== lastAutoName.current) return;
    form.setFieldValue('name', autoCourseName);
    lastAutoName.current = autoCourseName;
  }, [autoCourseName, editing, form]);

  useEffect(() => {
    if (!open) {
      lastAutoName.current = '';
      return;
    }
    if (!selectedSpaceId) return;
    const space = availableSpaces.find((item) => item.id === selectedSpaceId);
    if (!space) return;
    if (form.getFieldValue('grade') !== space.grade || form.getFieldValue('subject') !== space.subject) {
      form.setFieldsValue({ grade: space.grade, subject: space.subject });
    }
  }, [availableSpaces, form, open, selectedSpaceId]);

  useEffect(() => {
    if (!open) return;
    setSyncUnitIds(null);
    setSyncTargetIds([]);
    setReferenceMoves([]);
    setReferenceAction(null);
    setReferenceTarget(undefined);
    setCurriculumNodes(form.getFieldValue('curriculum') ?? []);
    setOriginalSpaceId(form.getFieldValue('learningSpaceId') || '');
    setCurriculumError('');
    setCollapsedUnits(new Set());
    setCollapsedChapters(new Set());
    setUnitCount(Math.max(1, (form.getFieldValue('curriculum') ?? []).filter((node: CourseFormValues['curriculum'][number]) => node.type === 'unit').length || 1));
    setChapterCounts({});
    setLessonCounts({});
  }, [form, open]);

  const updateCurriculum = (next: CourseFormValues['curriculum']) => {
    setCurriculumNodes(next);
    setCurriculumError('');
  };
  const addCurriculumNode = (type: 'unit' | 'chapter' | 'lesson', parentId?: string) => {
    const id = `node-${Date.now()}-${curriculumNodes.length}`;
    updateCurriculum([...curriculumNodes, { id, parentId, type, name: '', sortOrder: nextCurriculumSortOrder(curriculumNodes, type, parentId) }]);
    if (type === 'chapter' && parentId) setCollapsedUnits((current) => new Set([...current].filter((item) => item !== parentId)));
    if (type === 'lesson' && parentId) setCollapsedChapters((current) => new Set([...current].filter((item) => item !== parentId)));
  };
  const generateCurriculumChildren = (type: 'unit' | 'chapter' | 'lesson', count: number, parentId?: string) => {
    const safeCount = Math.max(0, Math.min(200, Math.floor(count || 0)));
    const existing = curriculumSiblings(curriculumNodes, type, parentId);
    if (safeCount < existing.length) {
      setCurriculumError(`当前已有 ${existing.length} 个 ${type === 'unit' ? 'Unit' : type === 'chapter' ? 'Chapter' : 'Lesson'}，数量不能直接减少，请先删除多余目录。`);
      return;
    }
    const startOrder = nextCurriculumSortOrder(curriculumNodes, type, parentId);
    const additions = Array.from({ length: safeCount - existing.length }, (_, index) => ({
      id: `node-${Date.now()}-${curriculumNodes.length + index}`,
      parentId: type === 'unit' ? undefined : parentId,
      type,
      name: '',
      sortOrder: startOrder + index
    }));
    if (additions.length) updateCurriculum([...curriculumNodes, ...additions]);
    if (type === 'unit') setUnitCount(safeCount);
    if (type === 'chapter' && parentId) setChapterCounts((current) => ({ ...current, [parentId]: safeCount }));
    if (type === 'lesson' && parentId) setLessonCounts((current) => ({ ...current, [parentId]: safeCount }));
    if (type === 'chapter' && parentId) setCollapsedUnits((current) => new Set([...current].filter((item) => item !== parentId)));
    if (type === 'lesson' && parentId) setCollapsedChapters((current) => new Set([...current].filter((item) => item !== parentId)));
  };
  const removeCurriculumBranch = async (nodeId: string) => {
    if (checkingReferences) return;
    const snapshot = JSON.stringify(curriculumNodes);
    const ids = new Set([nodeId]);
    let foundChild = true;
    while (foundChild) {
      foundChild = false;
      curriculumNodes.forEach((node) => {
        if (node.parentId && ids.has(node.parentId) && !ids.has(node.id)) {
          ids.add(node.id);
          foundChild = true;
        }
      });
    }
    if (referenceCourseId) {
      setCheckingReferences(true);
      try {
        const response = await directoryReferences.refetch();
        if (response.error) throw response.error;
        if (JSON.stringify(currentCurriculum.current) !== snapshot) { message.warning('目录已变化，请重新检查删除范围'); return; }
        const refs = effectiveReferences(response.data || []).filter(ref => ids.has(ref.lessonId));
        if (refs.length) {
          setReferenceTarget(undefined);
          setReferenceAction({ refs, ids: [...ids], snapshot, mode: 'delete' });
          return;
        }
      } catch (error) {
        message.error(error instanceof Error ? error.message : '引用检查失败，请重试');
        return;
      } finally { setCheckingReferences(false); }
    }
    Modal.confirm({ title: '删除目录', zIndex: 1600, content: `将移除 ${ids.size} 个节点，保存课程后生效。`, okText: '删除', okButtonProps: { danger: true }, cancelText: '保留', onOk: () => {
      if (JSON.stringify(currentCurriculum.current) !== snapshot) { message.warning('目录已变化，请重新检查删除范围'); return; }
      updateCurriculum(currentCurriculum.current.filter((node) => !ids.has(node.id)));
    } });
  };
  const updateCurriculumName = (nodeId: string, name: string) => {
    updateCurriculum(curriculumNodes.map((node) => node.id === nodeId ? { ...node, name } : node));
  };
  const updateCurriculumSortOrder = (nodeId: string, sortOrder: number) => {
    updateCurriculum(curriculumNodes.map((node) => node.id === nodeId ? { ...node, sortOrder: Math.max(1, Math.floor(sortOrder || 1)) } : node));
  };
  const curriculumChildren = (type: CourseFormValues['curriculum'][number]['type'], parentId?: string) => curriculumSiblings(curriculumNodes, type, parentId)
    .sort((left, right) => left.sortOrder - right.sortOrder || left.id.localeCompare(right.id));
  const curriculumNodeIsLeaf = (nodeId: string) => !curriculumNodes.some((node) => node.parentId === nodeId);
  const missingCurriculumTypes = () => ['unit'].filter((type) => !curriculumNodes.some((node) => node.type === type));

  const referencesByNode = new Map<string, CurriculumReference[]>();
  const nodesById = new Map(curriculumNodes.map(node => [node.id, node]));
  visibleReferences.forEach(ref => {
    const visited = new Set<string>();
    for (let id = ref.lessonId; id && !visited.has(id); id = nodesById.get(id)?.parentId || '') {
      visited.add(id);
      referencesByNode.set(id, [...(referencesByNode.get(id) || []), ref]);
    }
  });
  const referenceSummary = (nodeId: string) => {
    if (!referenceCourseId) return null;
    if (directoryReferences.isFetching) return <Typography.Text type="secondary">关联检查中…</Typography.Text>;
    if (directoryReferences.error) return <Button size="small" type="link" onClick={() => directoryReferences.refetch()}>关联检查失败，重试</Button>;
    const refs = referencesByNode.get(nodeId) || [];
    return <Button size="small" type="link" style={{ height: 'auto', whiteSpace: 'normal' }} onClick={() => { setReferenceTarget(undefined); setReferenceAction({ refs, ids: [], snapshot: JSON.stringify(curriculumNodes), mode: 'view' }); }}>
      {['讲义', '练习', '教案'].map(kind => `${kind} ${refs.filter(ref => ref.kind === kind).length}`).join(' · ')}
    </Button>;
  };
  const migrationOptions = curriculumLessonOptions(curriculumNodes.filter(node => !referenceAction?.ids.includes(node.id)))
    .filter(option => !referenceAction?.refs.some(ref => ref.lessonId === option.value));
  const closeReferenceAction = () => { setReferenceAction(null); setReferenceTarget(undefined); };
  const confirmReferenceMove = () => {
    if (!referenceAction || !referenceTarget || !migrationOptions.some(option => option.value === referenceTarget)) return;
    if (JSON.stringify(currentCurriculum.current) !== referenceAction.snapshot) { message.warning('目录已变化，请重新检查'); closeReferenceAction(); return; }
    const next = new Map(referenceMoves.map(move => [referenceKey(move), move]));
    referenceAction.refs.forEach(ref => {
      const original = directoryReferences.data?.find(item => referenceKey(item) === referenceKey(ref));
      next.set(referenceKey(ref), { id: ref.id, kind: ref.kind, courseId: ref.courseId, fromLessonId: original?.lessonId ?? ref.lessonId, toLessonId: referenceTarget });
    });
    setReferenceMoves([...next.values()]);
    if (referenceAction.mode === 'delete') updateCurriculum(curriculumNodes.filter(node => !referenceAction.ids.includes(node.id)));
    closeReferenceAction();
  };

  const syncPicker = (unitId?: string) => syncUnitIds !== null && (unitId ? syncUnitIds.includes(unitId) : syncUnitIds.length === 0) ? <div className="directory-sync-picker">
    <Typography.Text strong>{unitId ? '此 Unit 同步到' : '整套目录同步到'}</Typography.Text>
    <Checkbox.Group aria-label="目标班型" options={syncTargets || []} value={syncTargetIds} disabled={loading} onChange={ids => setSyncTargetIds(ids.map(String))} />
    {!syncTargets?.length && <Typography.Text type="secondary">没有同范围的其他班型课程</Typography.Text>}
    <Typography.Text type="secondary">默认同步目录及已发布讲义，保留目标已有资料；保存后确认对应关系并预览变更。</Typography.Text>
    <Button type="link" size="small" onClick={() => { setSyncUnitIds(null); setSyncTargetIds([]); }}>取消同步选择</Button>
  </div> : null;

  return (
    <FormDrawer
      title={dialogTitle || (copiedFrom ? '确认复制的课程' : editing ? '编辑课程' : '新增课程')}
      open={open}
      onCancel={onCancel}
      onSubmit={() => form.submit()}
      width="min(760px, 100vw)"
      submitDisabled={!hasSpaceOptions || scopeChanged && (scopeImpact.isFetching || !!scopeImpact.error || blockedScope)}
      submitting={loading}
      submitText={syncTargetIds.length && syncUnitIds !== null ? "保存并预览同步" : "保存"}
    >
      {!availableSpaces.length && (
        <Alert
          type="info"
          showIcon
          message="当前账号还没有可维护的课程范围，请联系管理员分配年级和学科。"
          style={{ marginBottom: 16 }}
        />
      )}
      {copiedFrom && (
        <Alert
          type="info"
          showIcon
          message={copySummary && copySummary.materialCopied + copySummary.homeworkCopied > 0
            ? `已从「${copiedFrom}」复制 ${copySummary.materialCopied} 份讲义和 ${copySummary.homeworkCopied} 份练习。学生提交和截止时间不会带过来；确认学习空间后保存即可。`
            : `已从「${copiedFrom}」复制目录。学生还看不到，确认学习空间后保存即可。`}
          style={{ marginBottom: 16 }}
        />
      )}
      <Form form={form} layout="vertical" preserve={false} initialValues={{ ...form.getFieldsValue(true), ...(scopeSpaceId ? { learningSpaceId: scopeSpaceId } : {}) }} onFinish={(values) => {
        if (scopeChanged && (scopeImpact.isFetching || scopeImpact.error || blockedScope)) return;
        const missing = missingCurriculumTypes();
        if (missing.length) {
          setCurriculumError(`请至少添加 1 个 ${missing.map((type) => ({ unit: 'Unit' })[type]).join('、')}`);
          return;
        }
        const parentIds = new Set(curriculumNodes.map((node) => node.parentId).filter(Boolean));
        if (curriculumNodes.some((node) => !parentIds.has(node.id) && !node.name.trim())) {
          setCurriculumError('请填写所有叶子节点名称。');
          return;
        }
        if (syncUnitIds?.some(id => !curriculumNodes.some(node => node.id === id && node.type === 'unit'))) { setCurriculumError('所选同步 Unit 已删除，请重新选择'); return; }
        if (onSaveAndSync && syncUnitIds !== null && syncTargetIds.length) onSaveAndSync({ ...values, curriculum: curriculumNodes, referenceMoves }, syncTargetIds, syncUnitIds);
        else onSubmit({ ...values, curriculum: curriculumNodes, referenceMoves });
      }}>
        <Form.Item name="name" label="课程名称" rules={[{ required: true, message: '请输入课程名称' }]}>
          <Input placeholder="例如：G5S1Q2 Eng" />
        </Form.Item>
        <Space.Compact block>
          <Form.Item name="grade" label="年级" rules={[{ required: true, message: '请选择年级' }]} style={{ width: '50%' }}>
            <Select
              showSearch
              optionFilterProp="label"
              placeholder="选择年级"
              disabled={scopeLocked || !availableSpaces.length}
              options={gradeSelectOptions}
              onChange={() => {
                form.setFieldsValue({ subject: undefined, learningSpaceId: undefined });
              }}
            />
          </Form.Item>
          <Form.Item name="subject" label="科目" rules={[{ required: true, message: '请选择科目' }]} style={{ width: '50%' }}>
            <Select
              showSearch
              optionFilterProp="label"
              placeholder="选择科目"
              disabled={scopeLocked || !grade}
              options={subjectSelectOptions}
              onChange={() => {
                form.setFieldValue('learningSpaceId', undefined);
              }}
            />
          </Form.Item>
        </Space.Compact>
        <Form.Item name="learningSpaceId" label="课程范围" rules={[{ required: true, message: '请选择课程范围' }]}>
          <Select
            showSearch
            optionFilterProp="label"
            placeholder={subject ? '选择学期和阶段' : '请先选择年级和科目'}
            disabled={scopeLocked || !grade || !subject || !hasSpaceOptions}
            notFoundContent={grade && subject ? '暂无匹配课程范围' : '请先选择年级和科目'}
            options={spaceOptions}
          />
        </Form.Item>
        {scopeChanged && <Card size="small" title="教学范围变更影响" style={{ marginBottom: 16 }} extra={<Button loading={scopeImpact.isFetching} onClick={() => scopeImpact.refetch()}>重新检查</Button>}>
          {scopeImpact.isFetching ? <Skeleton active paragraph={{ rows: 2 }} /> : scopeImpact.error ? <Alert type="error" message="引用检查失败，暂不能保存范围变更" /> : <>
            <Alert type={blockedScope ? 'warning' : 'info'} message={blockedScope ? '教案与目标年级、学科、学期或阶段不匹配，请先重新关联' : scopeImpact.data?.length ? '以下资料将随课程进入新的教学范围' : '没有关联资料'} />
            {!!scopeImpact.data?.length && <div style={{ maxHeight: 240, overflow: 'auto', marginTop: 12 }}>{scopeImpact.data.map(ref => <div key={`${ref.kind}-${ref.id}`} style={{ marginBottom: 8 }}><Tag>{ref.kind}</Tag><Typography.Text strong>{ref.title}</Typography.Text><Tag color={ref.blocking ? 'orange' : 'green'} style={{ marginLeft: 8 }}>{ref.blocking ? '需重新关联' : '随课程保留'}</Tag></div>)}</div>}
            {blockedScope && <a href="/teaching-plans" target="_blank" rel="noreferrer">打开教案管理并重新关联章节</a>}
          </>}
        </Card>}
        <Form.Item extra="支持一至三级目录；没有下级节点的叶子节点必须填写名称，上级节点名称可选。">
          <div className="curriculum-section-heading"><Typography.Text>课程目录</Typography.Text>{onSaveAndSync && <Button size="small" htmlType="button" disabled={loading || !curriculumNodes.length} onClick={() => setSyncUnitIds([])}>同步整套目录</Button>}</div>
          {syncPicker()}
          {referenceCourseId && <Space wrap style={{ marginBottom: 8 }}>
            <Typography.Text type="secondary">关联数量含草稿、停用资料；上级节点包含全部下级资料。</Typography.Text>
            <Button size="small" onClick={() => { setReferenceTarget(undefined); setReferenceAction({ refs: visibleReferences, ids: [], snapshot: JSON.stringify(curriculumNodes), mode: 'view' }); }} disabled={directoryReferences.isLoading || !!directoryReferences.error}>查看全部关联（{visibleReferences.length}）</Button>
            {!!invalidReferences.length && <Button danger size="small" onClick={() => { setReferenceTarget(undefined); setReferenceAction({ refs: invalidReferences, ids: [], snapshot: JSON.stringify(curriculumNodes), mode: 'repair' }); }}>处理失效关联（{invalidReferences.length}）</Button>}
          </Space>}
          {!!staleMoves.length && <Alert type="warning" showIcon message="部分资料关联已被其他操作修改，请重新检查迁移安排。" action={<Button size="small" onClick={() => setReferenceMoves(referenceMoves.filter(move => !staleMoves.includes(move)))}>清除过期迁移安排</Button>} style={{ marginBottom: 12 }} />}
          {!!referenceMoves.length && <Alert type="info" showIcon message={`已安排迁移 ${referenceMoves.length} 份资料，保存后与目录变更一起生效；取消编辑可放弃。练习和学生提交记录将保留。`} style={{ marginBottom: 12 }} />}

          <div className="curriculum-toolbar">
            <Typography.Text type="secondary">共 {curriculumNodes.filter((node) => node.type === 'unit').length} 个 Unit · {curriculumNodes.filter((node) => node.type === 'chapter').length} 个 Chapter · {curriculumNodes.filter((node) => node.type === 'lesson').length} 个 Lesson</Typography.Text>
            {curriculumNodes.length > 0 && <Button type="link" size="small" htmlType="button" onClick={() => {
              const units = curriculumNodes.filter((node) => node.type === 'unit').map((node) => node.id);
              const chapters = curriculumNodes.filter((node) => node.type === 'chapter').map((node) => node.id);
              const shouldExpand = collapsedUnits.size > 0 || collapsedChapters.size > 0;
              setCollapsedUnits(shouldExpand ? new Set() : new Set(units));
              setCollapsedChapters(shouldExpand ? new Set() : new Set(chapters));
            }}>{collapsedUnits.size > 0 || collapsedChapters.size > 0 ? '全部展开' : '全部收起'}</Button>}
          </div>
          <Space.Compact block style={{ margin: '8px 0 12px' }}>
            <InputNumber min={1} max={200} value={unitCount} onChange={(value) => setUnitCount(value || 1)} onPressEnter={() => generateCurriculumChildren('unit', unitCount)} addonBefore="Unit 数量" style={{ flex: 1 }} />
            <Button htmlType="button" onClick={() => generateCurriculumChildren('unit', unitCount)}>生成 Unit</Button>
          </Space.Compact>
          {!curriculumNodes.some((node) => node.type === 'unit') && <Typography.Text type="secondary">还没有课程目录，请先新增 Unit。</Typography.Text>}
          {curriculumChildren('unit').map((unit) => <div key={unit.id} data-testid="curriculum-unit" className="curriculum-unit-card">
            <div className="curriculum-node-main">
              <Button type="text" size="small" htmlType="button" aria-label={`${collapsedUnits.has(unit.id) ? '展开' : '收起'} Unit`} onClick={() => setCollapsedUnits((current) => { const next = new Set(current); next.has(unit.id) ? next.delete(unit.id) : next.add(unit.id); return next; })}>{collapsedUnits.has(unit.id) ? '▸' : '▾'}</Button>
              <Typography.Text strong className="curriculum-node-type">Unit</Typography.Text>
              <InputNumber min={1} max={200} aria-label="Unit序号" value={unit.sortOrder} onChange={(value) => updateCurriculumSortOrder(unit.id, value || 1)} />
              <Input aria-label={`Unit名称${curriculumNodeIsLeaf(unit.id) ? '（必填）' : '（选填）'}`} value={unit.name} onChange={(event) => updateCurriculumName(unit.id, event.target.value)} placeholder={`Unit 名称${curriculumNodeIsLeaf(unit.id) ? '（必填）' : '（选填）'}`} status={curriculumNodeIsLeaf(unit.id) && !unit.name.trim() ? 'error' : undefined} />
              <Typography.Text type="secondary" className="curriculum-node-count">{curriculumChildren('chapter', unit.id).length} 个 Chapter</Typography.Text>
              <Button danger type="text" size="small" htmlType="button" disabled={checkingReferences} onClick={() => removeCurriculumBranch(unit.id)}>删除</Button>
            </div>
            {referenceSummary(unit.id)}
            {syncPicker(unit.id)}
            <div className="curriculum-node-actions">
              {onSaveAndSync && <Button size="small" htmlType="button" disabled={loading} onClick={() => setSyncUnitIds([unit.id])}>同步此 Unit</Button>}
              <span>批量创建 Chapter</span>
              <InputNumber min={0} max={200} size="small" aria-label={`${unit.name} Chapter数量`} value={chapterCounts[unit.id] ?? curriculumChildren('chapter', unit.id).length} onChange={(value) => setChapterCounts((current) => ({ ...current, [unit.id]: value || 0 }))} onPressEnter={() => generateCurriculumChildren('chapter', chapterCounts[unit.id] ?? 0, unit.id)} />
              <Button size="small" htmlType="button" onClick={() => generateCurriculumChildren('chapter', chapterCounts[unit.id] ?? 0, unit.id)}>生成</Button>
              <Button type="link" size="small" htmlType="button" icon={<PlusOutlined />} onClick={() => addCurriculumNode('chapter', unit.id)}>新增 Chapter</Button>
            </div>
            {!collapsedUnits.has(unit.id) && curriculumChildren('chapter', unit.id).map((chapter) => <div key={chapter.id} data-testid="curriculum-chapter" className="curriculum-chapter-card">
              <div className="curriculum-node-main">
                <Button type="text" size="small" htmlType="button" aria-label={`${collapsedChapters.has(chapter.id) ? '展开' : '收起'} Chapter`} onClick={() => setCollapsedChapters((current) => { const next = new Set(current); next.has(chapter.id) ? next.delete(chapter.id) : next.add(chapter.id); return next; })}>{collapsedChapters.has(chapter.id) ? '▸' : '▾'}</Button>
                <Typography.Text strong className="curriculum-node-type">Chapter</Typography.Text>
                <InputNumber min={1} max={200} aria-label="Chapter序号" value={chapter.sortOrder} onChange={(value) => updateCurriculumSortOrder(chapter.id, value || 1)} />
                <Input aria-label={`Chapter名称${curriculumNodeIsLeaf(chapter.id) ? '（必填）' : '（选填）'}`} value={chapter.name} onChange={(event) => updateCurriculumName(chapter.id, event.target.value)} placeholder={`Chapter 名称${curriculumNodeIsLeaf(chapter.id) ? '（必填）' : '（选填）'}`} status={curriculumNodeIsLeaf(chapter.id) && !chapter.name.trim() ? 'error' : undefined} />
                <Typography.Text type="secondary" className="curriculum-node-count">{curriculumChildren('lesson', chapter.id).length} 个 Lesson</Typography.Text>
                <Button danger type="text" size="small" htmlType="button" disabled={checkingReferences} onClick={() => removeCurriculumBranch(chapter.id)}>删除</Button>
              </div>
              {referenceSummary(chapter.id)}
              <div className="curriculum-node-actions">
                <span>批量创建 Lesson</span>
                <InputNumber min={0} max={200} size="small" aria-label={`${chapter.name} Lesson数量`} value={lessonCounts[chapter.id] ?? curriculumChildren('lesson', chapter.id).length} onChange={(value) => setLessonCounts((current) => ({ ...current, [chapter.id]: value || 0 }))} onPressEnter={() => generateCurriculumChildren('lesson', lessonCounts[chapter.id] ?? 0, chapter.id)} />
                <Button size="small" htmlType="button" onClick={() => generateCurriculumChildren('lesson', lessonCounts[chapter.id] ?? 0, chapter.id)}>生成</Button>
                <Button type="link" size="small" htmlType="button" icon={<PlusOutlined />} onClick={() => addCurriculumNode('lesson', chapter.id)}>新增 Lesson</Button>
              </div>
              {!collapsedChapters.has(chapter.id) && <div className="curriculum-lessons">{curriculumChildren('lesson', chapter.id).map((lesson) => <div key={lesson.id} className="curriculum-lesson-row" data-testid="curriculum-lesson">
                <Typography.Text type="secondary" className="curriculum-node-type">Lesson</Typography.Text>
                <InputNumber min={1} max={200} aria-label="Lesson序号" value={lesson.sortOrder} onChange={(value) => updateCurriculumSortOrder(lesson.id, value || 1)} />
                <Input aria-label="Lesson名称（必填）" value={lesson.name} onChange={(event) => updateCurriculumName(lesson.id, event.target.value)} placeholder="Lesson 名称（必填）" status={curriculumNodeIsLeaf(lesson.id) && !lesson.name.trim() ? 'error' : undefined} />
                {referenceSummary(lesson.id)}
                <Button danger type="text" size="small" htmlType="button" disabled={checkingReferences} onClick={() => removeCurriculumBranch(lesson.id)}>删除</Button>
              </div>)}</div>}
            </div>)}
          </div>)}
          <Button htmlType="button" icon={<PlusOutlined />} onClick={() => addCurriculumNode('unit')} style={{ marginTop: 12 }}>新增 Unit</Button>
          {curriculumError && <Typography.Text type="danger" style={{ display: 'block', marginTop: 8 }}>{curriculumError}</Typography.Text>}
        </Form.Item>
        <Form.Item name="status" label="状态">
          <Select
            options={[
              { label: '启用', value: '启用' },
              { label: '草稿', value: '草稿' },
              { label: '停用', value: '停用' }
            ]}
          />
        </Form.Item>
      </Form>
      <Modal title="目录引用影响" open={open && Boolean(referenceAction)} zIndex={1600} width={820} onCancel={closeReferenceAction} destroyOnHidden
        footer={referenceAction?.mode === 'view' ? <Button onClick={closeReferenceAction}>知道了</Button> : <Space><Button onClick={closeReferenceAction}>保留</Button><Button type="primary" danger={referenceAction?.mode === 'delete'} disabled={!referenceTarget || !migrationOptions.some(option => option.value === referenceTarget)} onClick={confirmReferenceMove}>{referenceAction?.mode === 'delete' ? '迁移后删除' : '安排迁移'}</Button></Space>}>
        <Alert type={referenceAction?.mode === 'view' ? 'info' : 'warning'} showIcon
          message={`共 ${referenceAction?.refs.length || 0} 份关联资料（含草稿、停用）`}
          description={referenceAction?.mode === 'delete' ? '请先选择保留的目标课节。保存课程时迁移资料并删除目录，保留练习、学生答案及批改记录。共享目录中的资料仍留在各自班型内。' : referenceAction?.mode === 'repair' ? '以下资料的目录关联已失效，请选择有效课节重新归属，保存后生效。' : '关联数量与下级 Lesson 数量不同；没有 Lesson 的 Chapter 也可以关联资料。'} />
        <Table<CurriculumReference> size="small" dataSource={referenceAction?.refs || []} rowKey={referenceKey} pagination={{ pageSize: 8, hideOnSinglePage: true }} scroll={{ x: 700, y: 300 }} style={{ marginTop: 12 }} columns={[
          { title: '资料', key: 'title', render: (_, ref) => <><Tag>{ref.kind}</Tag><Typography.Text style={{ overflowWrap: 'anywhere' }}>{ref.title}</Typography.Text></> },
          { title: '状态', key: 'status', width: 90, render: (_, ref) => <Tag>{ref.status || '未标注'}</Tag> },
          { title: '所属班型 / 目录', key: 'path', render: (_, ref) => <><div>{ref.courseName}</div><Typography.Text type={ref.invalidBinding ? 'danger' : 'secondary'}>{ref.path || '未标注目录'}</Typography.Text></> },
          { title: '学生提交', key: 'submissions', width: 100, render: (_, ref) => ref.kind === '练习' ? `${ref.submissionCount || 0} 份（保留）` : '—' }
        ]} />
        {referenceAction?.refs.some(ref => ref.kind === '教案') && <a href="/teaching-plans" target="_blank" rel="noreferrer">打开教案管理并重新关联章节</a>}
        {referenceAction?.mode !== 'view' && <div style={{ marginTop: 16 }}>
          <Typography.Text strong>迁移到课节</Typography.Text>
          <Select aria-label="迁移到课节" showSearch optionFilterProp="label" placeholder="选择保留的目标课节" value={referenceTarget} onChange={setReferenceTarget} options={migrationOptions} style={{ width: '100%', marginTop: 8 }} />
          {!migrationOptions.length && <Typography.Text type="danger">没有可用的目标课节，请保留目录，先在编辑页新增目标课节后重试。</Typography.Text>}
        </div>}
      </Modal>
    </FormDrawer>
  );
}

export function NoticeDialog({
  form,
  open,
  loading,
  onCancel,
  onSubmit
}: {
  form: ReturnType<typeof Form.useForm<NoticeFormValues>>[0];
  open: boolean;
  loading: boolean;
  onCancel: () => void;
  onSubmit: (values: NoticeFormValues) => void;
}) {
  const channel = Form.useWatch('channel', form);
  return (
    <Modal
      title="发送通知"
      open={open}
      okText="发送"
      cancelText="取消"
      confirmLoading={loading}
      onCancel={onCancel}
      onOk={() => form.submit()}
      destroyOnHidden
    >
      <Form form={form} layout="vertical" preserve={false} onFinish={onSubmit}>
        <Form.Item name="type" label="通知类型" rules={[{ required: true, message: '请选择通知类型' }]}>
          <Select
            options={[
              { label: '通知', value: '通知' },
              { label: '练习提醒', value: '练' },
              { label: '批改反馈', value: '评' },
              { label: '课程到期', value: '权' },
              { label: '资料更新', value: '资' }
            ]}
          />
        </Form.Item>
        <Form.Item name="channel" label="发送渠道" rules={[{ required: true, message: '请选择发送渠道' }]}>
          <Select
            options={[
              { label: '站内通知', value: '站内通知' },
              { label: '公众号模板消息', value: '公众号模板消息' }
            ]}
          />
        </Form.Item>
        {channel === '公众号模板消息' && (
          <Form.Item name="recipientOpenId" label="公众号接收人 openid">
            <Input placeholder="可留空；接收对象精确填写学生姓名或手机号时自动匹配" />
          </Form.Item>
        )}
        <Form.Item name="title" label="标题" rules={[{ required: true, message: '请输入通知标题' }]}>
          <Input placeholder="例如：英语阅读挑战已发布" />
        </Form.Item>
        <Form.Item name="target" label="接收对象" rules={[{ required: true, message: '请输入接收对象' }]}>
          <Input placeholder="例如：五年级英语班 / 小明 / 全部学生" />
        </Form.Item>
        <Form.Item name="summary" label="通知内容" rules={[{ required: true, message: '请输入通知内容' }]}>
          <Input.TextArea rows={4} placeholder="用学生和家长能看懂的话说明要做什么。" />
        </Form.Item>
        <Space.Compact block>
          <Form.Item name="relatedType" label="关联类型" style={{ width: '50%' }}>
            <Select
              allowClear
              placeholder="可选"
              options={[
                { label: '课程', value: 'course' },
                { label: '练习', value: 'homework' },
                { label: '资料', value: 'material' },
                { label: '批改', value: 'review' }
              ]}
            />
          </Form.Item>
          <Form.Item name="relatedId" label="关联对象" style={{ width: '50%' }}>
            <Input placeholder="可填写业务 ID" />
          </Form.Item>
        </Space.Compact>
      </Form>
    </Modal>
  );
}

export function PackageDialog({
  form,
  open,
  editing,
  copiedFrom,
  copiedYearChanged,
  loading,
  learningSpaces,
  academicYearOptions,
  semesterOptions,
  initialValues,
  onCancel,
  onSubmit
}: {
  form: ReturnType<typeof Form.useForm<PackageFormValues>>[0];
  open: boolean;
  editing: boolean;
  copiedFrom?: string;
  copiedYearChanged?: boolean;
  loading: boolean;
  learningSpaces: LearningSpace[];
  academicYearOptions: Array<{ label: string; value: string }>;
  semesterOptions: Array<{ label: string; value: string }>;
  initialValues: PackageFormValues;
  onCancel: () => void;
  onSubmit: (values: PackageFormValues) => void;
}) {
  const subjectCatalog = useSubjectCatalog();
  const grade = Form.useWatch('grade', form);
  const subject = Form.useWatch('subject', form);
  const semester = Form.useWatch('semester', form);
  const level = Form.useWatch('level', form);
  const academicYear = Form.useWatch('academicYear', form);
  const learningSpaceIds = Form.useWatch('learningSpaceIds', form);
  const contentTypeCodes = Form.useWatch('contentTypeCodes', form);
  const [autoNameEnabled, setAutoNameEnabled] = useState(!editing);
  const lastAutoName = useRef('');
  const selectableSpaces = learningSpaces.filter(space => space.status !== '停用' && (
    space.selectable !== false || editing && initialValues.learningSpaceIds?.includes(space.id)
  ));
  const packageLevelOptions = ['S', 'S+', 'H', 'H+']
    .filter(value => selectableSpaces.some(space => space.grade === grade && subjectsMatch(space.subject, subject) && (space.level || 'S') === value))
    .map(value => ({ value, label: value }));
  const spaceOptions = selectableSpaces
    .filter((space) => (!grade || space.grade === grade) && (!subject || space.subject === subject) && (!semester || space.semester === semester) && (!level || (space.level || 'S') === level))
    .map((space) => ({ label: `${phaseLabel(space.phase)} · ${formatLearningSpace(space)}`, value: space.id }));

  useEffect(() => {
    if (!open || editing || !autoNameEnabled) return;
    const generated = autoPackageName({ academicYear, grade, subject, semester, level, learningSpaceIds, contentTypeCodes, learningSpaces });
    if (!generated) return;
    lastAutoName.current = generated;
    form.setFieldValue('name', generated);
  }, [academicYear, autoNameEnabled, contentTypeCodes, editing, form, grade, learningSpaceIds, learningSpaces, level, open, semester, subject]);

  return (
    <FormDrawer
      title={copiedFrom ? '确认复制的课程方案' : editing ? '编辑课程方案' : '新增课程方案'}
      open={open}
      onCancel={onCancel}
      onSubmit={() => form.submit()}
      submitting={loading}
      afterOpenChange={(visible) => {
        if (visible) {
          form.setFieldsValue(initialValues);
          lastAutoName.current = initialValues.name || '';
          setAutoNameEnabled(!editing);
        }
      }}
      width="min(720px, 100vw)"
    >
        <Form form={form} layout="vertical" preserve={false} onFinish={onSubmit}>
        {copiedFrom && (
          <Alert
            type="info"
            showIcon
            message={copiedYearChanged
              ? `已从「${copiedFrom}」复制到当前学年。学习空间和开放内容都保留了，学生开通记录不会带过来。确认后保存即可。`
              : `已从「${copiedFrom}」复制成独立方案。学生开通记录不会带过来，可直接改等级、内容或名称。`}
            style={{ marginBottom: 16 }}
          />
        )}
        <Form.Item name="name" label="方案名称" rules={[{ required: true, message: '请输入方案名称' }]}>
          <Input
            placeholder="下面选完后自动生成，也可以手动修改"
            onChange={(event) => {
              const value = event.target.value;
              setAutoNameEnabled(!value.trim() || value === lastAutoName.current);
            }}
          />
        </Form.Item>
        <Space size={12} align="start" wrap style={{ width: '100%' }}>
          <Form.Item name="academicYear" label="学年" rules={[{ required: true, message: '请选择学年' }]}>
            <Select style={{ width: 160 }} options={academicYearOptions} />
          </Form.Item>
          <Form.Item name="grade" label="年级" rules={[{ required: true, message: '请选择年级' }]}>
            <Select
              style={{ width: 150 }}
              options={gradeOptions()}
              onChange={(value) => {
                const currentSubject = form.getFieldValue('subject');
                if (currentSubject && !subjectsForGrade(value, subjectCatalog).includes(currentSubject)) {
                  form.setFieldValue('subject', undefined);
                }
                form.setFieldValue('level', learningSpaces.find(space => space.grade === value && subjectsMatch(space.subject, form.getFieldValue('subject')) && space.selectable !== false)?.level);
                form.setFieldValue('learningSpaceIds', []);
              }}
            />
          </Form.Item>
          <Form.Item name="subject" label="学科" rules={[{ required: true, message: '请选择学科' }]}>
            <Select style={{ width: 150 }} options={subjectOptions(grade, subjectCatalog)} onChange={(value) => { form.setFieldValue('level', learningSpaces.find(space => space.grade === grade && subjectsMatch(space.subject, value) && space.selectable !== false)?.level); form.setFieldValue('learningSpaceIds', []); }} />
          </Form.Item>
          <Form.Item name="level" label="等级" rules={[{ required: true, message: '请选择等级' }]}>
            <Select style={{ width: 110 }} options={packageLevelOptions} onChange={() => form.setFieldValue('learningSpaceIds', [])} />
          </Form.Item>
          <Form.Item name="semester" label="学期" rules={[{ required: true, message: '请选择学期' }]}>
            <Select
              style={{ width: 150 }}
              options={semesterOptions}
              onChange={() => form.setFieldValue('learningSpaceIds', [])}
            />
          </Form.Item>
        </Space>
        <Form.Item name="learningSpaceIds" label="开放学习空间" rules={[{ required: true, message: '请选择开放学习空间' }]}>
          <Select
            mode="multiple"
            showSearch
            optionFilterProp="label"
            placeholder="选择 Q1 期中、Q2 期末等学习空间"
            options={spaceOptions}
          />
        </Form.Item>
        <Form.Item name="contentTypeCodes" label="开放内容" rules={[{ required: true, message: '请选择开放内容' }]}>
          <Select
            mode="multiple"
            options={[
              { label: '课程', value: 'course' },
              { label: '题', value: 'question' },
              { label: '课程讲义', value: 'handout' },
              { label: '下载讲义', value: 'download' }
            ]}
          />
        </Form.Item>
        <Space size={12} align="start" wrap style={{ width: '100%' }}>
          <Form.Item name="phaseScope" label="适用阶段">
            <Input style={{ width: 180 }} placeholder="全学期" />
          </Form.Item>
          <Form.Item name="packageType" label="方案类型">
            <Input style={{ width: 180 }} placeholder="不填则按开放内容自动生成" />
          </Form.Item>
          <Form.Item name="status" label="状态">
            <Select
              style={{ width: 140 }}
              options={[
                { label: '启用', value: '启用' },
                { label: '草稿', value: '草稿' },
                { label: '停用', value: '停用' }
              ]}
            />
          </Form.Item>
        </Space>
        <Form.Item name="summary" label="说明">
          <Input.TextArea rows={3} placeholder="说明这个方案适合什么学生、包含哪些课程内容。" />
        </Form.Item>
      </Form>
    </FormDrawer>
  );
}

export function ReviewDialog({
  form,
  review,
  loading,
  onCancel,
  onSubmit
}: {
  form: ReturnType<typeof Form.useForm<ReviewCompleteRequest>>[0];
  review: Review | null;
  loading: boolean;
  onCancel: () => void;
  onSubmit: (values: ReviewCompleteRequest) => void;
}) {
  return (
    <Modal
      title="填写批改反馈"
      open={Boolean(review)}
      okText="发送反馈"
      cancelText="取消"
      confirmLoading={loading}
      onCancel={onCancel}
      onOk={() => form.submit()}
      destroyOnHidden
    >
      <Form form={form} layout="vertical" preserve={false} initialValues={{ score: Number(review?.systemScore ?? 0), teacherComment: review?.teacherComment || '', reward: review?.reward || '', finalStatus: '已批改' }} onFinish={onSubmit}>
        <Alert
          type="info"
          showIcon
          message={review ? `${review.studentName} · ${review.homework}` : ''}
          description={review?.exceptionReason ? `当前异常：${review.exceptionClass} · ${review.exceptionReason}。保存批改反馈后解除异常。` : undefined}
          style={{ marginBottom: 16 }}
        />
        <Form.Item name="score" label="分数" rules={[{ required: true, message: '请输入分数' }]}>
          <Input type="number" min={0} max={100} />
        </Form.Item>
        <Form.Item name="teacherComment" label="老师建议" rules={[{ required: true, message: '请输入给学生看的建议' }]}>
          <RichTextInput placeholder="例如：阅读理解整体不错，注意把答案依据写完整。" />
        </Form.Item>
        <Form.Item name="reward" label="奖励">
          <Input placeholder="例如：阅读小星星" />
        </Form.Item>
        <Form.Item name="finalStatus" label="批改状态" initialValue="已批改">
          <Select
            options={[
              { label: '待复核', value: '待复核' },
              { label: '已批改', value: '已批改' }
            ]}
          />
        </Form.Item>
      </Form>
    </Modal>
  );
}

export function QuestionDialog({
  form,
  open,
  editing,
  loading,
  scopeLoading,
  scopeError,
  gradeOptions: scopedGradeOptions,
  semesterOptions,
  allowedSpaces,
  unrestricted,
  hasScope,
  onCancel,
  onSubmit
}: {
  form: ReturnType<typeof Form.useForm<QuestionFormValues>>[0];
  open: boolean;
  editing: boolean;
  loading: boolean;
  scopeLoading: boolean;
  scopeError: boolean;
  gradeOptions: Array<{ label: string; value: string }>;
  semesterOptions: Array<{ label: string; value: string }>;
  allowedSpaces: LearningSpace[];
  unrestricted: boolean;
  hasScope: boolean;
  onCancel: () => void;
  onSubmit: (values: QuestionFormValues) => void;
}) {
  const type = Form.useWatch('type', form);
  const grade = Form.useWatch('grade', form);
  const semester = Form.useWatch('semester', form);
  const scopedSemesterOptions = unrestricted
    ? semesterOptions
    : semesterOptions.filter((option) => allowedSpaces.some((space) => (!grade || space.grade === grade) && space.semester === option.value));
  const subjectCatalog = useSubjectCatalog();
  const scopedSubjectOptions = unrestricted
    ? subjectOptions(grade, subjectCatalog)
    : optionFromValues(uniqueValues(allowedSpaces
      .filter((space) => (!grade || space.grade === grade) && (!semester || space.semester === semester))
      .map((space) => space.subject)));
  const saveDisabled = loading || scopeLoading || scopeError || !hasScope;
  useEffect(() => {
    if (!open || editing || scopeLoading || scopeError || !hasScope) return;
    const nextValues: Partial<QuestionFormValues> = {};
    if (!form.getFieldValue('grade') && scopedGradeOptions.length === 1) {
      nextValues.grade = scopedGradeOptions[0].value;
    }
    if (!form.getFieldValue('semester') && scopedSemesterOptions.length === 1) {
      nextValues.semester = scopedSemesterOptions[0].value;
    }
    if (!form.getFieldValue('subject') && scopedSubjectOptions.length === 1) {
      nextValues.subject = scopedSubjectOptions[0].value;
    }
    if (Object.keys(nextValues).length > 0) {
      form.setFieldsValue(nextValues);
    }
  }, [editing, form, hasScope, open, scopeError, scopeLoading, scopedGradeOptions, scopedSemesterOptions, scopedSubjectOptions]);
  return (
    <FormDrawer
      title={editing ? '编辑题库题目' : '新增题库题目'}
      open={open}
      className="question-dialog"
      onCancel={onCancel}
      onSubmit={() => form.submit()}
      submitDisabled={saveDisabled}
      submitting={loading}
      width="min(640px, 100vw)"
    >
      <Form form={form} layout="vertical" preserve={false} onFinish={onSubmit}>
        {scopeLoading && (
          <Alert type="info" showIcon message="正在读取可维护课程范围..." style={{ marginBottom: 16 }} />
        )}
        {scopeError && (
          <Alert type="error" showIcon message="课程范围加载失败，请刷新后再试。" style={{ marginBottom: 16 }} />
        )}
        {!scopeLoading && !scopeError && !hasScope && (
          <Alert type="warning" showIcon message="当前账号还没有可维护的课程范围，请联系管理员分配年级和学科。" style={{ marginBottom: 16 }} />
        )}
        <Space.Compact block>
          <Form.Item name="grade" rules={[{ required: true, message: '请选择年级' }]} style={{ width: '33%' }}>
            <Select
              placeholder="年级"
              options={scopedGradeOptions}
              disabled={saveDisabled}
              onChange={(nextGrade) => {
                const currentSemester = form.getFieldValue('semester');
                const nextSemesterOptions = unrestricted
                  ? semesterOptions
                  : semesterOptions.filter((option) => allowedSpaces.some((space) => space.grade === nextGrade && space.semester === option.value));
                if (currentSemester && !nextSemesterOptions.some((option) => option.value === currentSemester)) {
                  form.setFieldValue('semester', undefined);
                }
                form.setFieldValue('subject', undefined);
              }}
            />
          </Form.Item>
          <Form.Item name="semester" rules={[{ required: true, message: '请选择学期' }]} style={{ width: '33%' }}>
            <Select
              placeholder="学期"
              options={scopedSemesterOptions}
              disabled={saveDisabled}
              onChange={() => form.setFieldValue('subject', undefined)}
            />
          </Form.Item>
          <Form.Item name="subject" rules={[{ required: true, message: '请选择学科' }]} style={{ width: '34%' }}>
            <Select placeholder="学科" options={scopedSubjectOptions} disabled={saveDisabled} />
          </Form.Item>
        </Space.Compact>
        <Form.Item name="title" label="题目名称" rules={[{ required: true, whitespace: true, message: '请输入题目名称' }]}>
          <Input placeholder="例如：阅读理解第 1 题" maxLength={60} showCount />
        </Form.Item>
        <Form.Item name="type" label="题型" rules={[{ required: true, message: '请选择题型' }]}>
          <Select options={[
            { label: '单选题', value: 'single' },
            { label: '多选题', value: 'multiple' },
            { label: '判断题', value: 'judge' },
            { label: '填空题', value: 'fill' },
            { label: '简答题', value: 'text' }
          ]} onChange={(nextType) => {
            if (nextType === 'text' || nextType === 'fill') {
              form.setFieldsValue({ options: [], answer: undefined, answers: [] });
              return;
            }
            if (nextType === 'judge') {
              form.setFieldsValue({ options: ['正确', '错误'], answer: undefined, answers: [] });
              return;
            }
            form.setFieldsValue({ options: form.getFieldValue('options')?.length ? form.getFieldValue('options') : ['', '', '', ''], answer: undefined, answers: [] });
          }} />
        </Form.Item>
        <Form.Item name="stem" label="题干" rules={[{ required: true, message: '请输入题干' }]}>
          <RichTextInput placeholder="请输入学生看到的题目内容，可添加重点、列表或图片 URL。" />
        </Form.Item>
        {type !== 'text' && type !== 'fill' && (
          <>
            <Form.List
              name="options"
              rules={[{
                validator: async (_, options?: string[]) => {
                  const filledOptions = (options ?? []).map((item) => String(item || '').trim()).filter(Boolean);
                  if (filledOptions.length < 2) throw new Error('至少录入 2 个选项');
                }
              }]}
            >
              {(fields, { add, remove }, { errors }) => (
                <Form.Item label="选项" required>
                  <Space direction="vertical" size={8} style={{ width: '100%' }}>
                    {fields.map((field, index) => (
                      <Space.Compact key={field.key} block>
                        <div style={{ width: 44, display: 'flex', alignItems: 'center', justifyContent: 'center', border: '1px solid #d9e2ec', borderRight: 0, borderRadius: '8px 0 0 8px', background: '#f8fafc', color: '#64748b', fontWeight: 600 }}>
                          {String.fromCharCode(65 + index)}
                        </div>
                        <Form.Item
                          {...field}
                          noStyle
                          rules={[{ required: true, whitespace: true, message: `请输入选项 ${String.fromCharCode(65 + index)}` }]}
                        >
                          <Input disabled={type === 'judge'} placeholder={`请输入选项 ${String.fromCharCode(65 + index)} 内容`} />
                        </Form.Item>
                        <Button
                          icon={<DeleteOutlined />}
                          disabled={fields.length <= 2 || type === 'judge'}
                          onClick={() => {
                            const removedValue = form.getFieldValue(['options', field.name]);
                            remove(field.name);
                            if (type === 'single' && form.getFieldValue('answer') === removedValue) form.setFieldValue('answer', undefined);
                            if (type === 'multiple') {
                              const nextAnswers = (form.getFieldValue('answers') ?? []).filter((item: string) => item !== removedValue);
                              form.setFieldValue('answers', nextAnswers);
                            }
                          }}
                        />
                      </Space.Compact>
                    ))}
                    <Button type="dashed" icon={<PlusOutlined />} disabled={type === 'judge'} onClick={() => add('')} block>
                      添加选项
                    </Button>
                    <Form.ErrorList errors={errors} />
                  </Space>
                </Form.Item>
              )}
            </Form.List>
            {type === 'single' || type === 'judge' ? (
              <Form.Item label="正确答案" required>
                <Form.Item shouldUpdate noStyle>
                  {() => {
                    const answerOptions = questionAnswerOptions(form.getFieldValue('options'));
                    return (
                      <Form.Item name="answer" noStyle rules={[{ required: true, message: '请选择正确答案' }]}>
                        <Radio.Group options={answerOptions} />
                      </Form.Item>
                    );
                  }}
                </Form.Item>
              </Form.Item>
            ) : (
              <Form.Item label="正确答案" required>
                <Form.Item shouldUpdate noStyle>
                  {() => {
                    const answerOptions = questionAnswerOptions(form.getFieldValue('options'));
                    return (
                      <Form.Item name="answers" noStyle rules={[{ required: true, message: '请选择正确答案' }]}>
                        <Checkbox.Group options={answerOptions} />
                      </Form.Item>
                    );
                  }}
                </Form.Item>
              </Form.Item>
            )}
          </>
        )}
        {type === 'fill' && (
          <Form.Item name="answer" label="参考答案" rules={[{ required: true, whitespace: true, message: '请输入填空题参考答案' }]}>
            <Input placeholder="学生答案与参考答案一致时自动判分" />
          </Form.Item>
        )}
        <Space.Compact block>
          <Form.Item name="score" label="分值" style={{ width: '50%' }} rules={[{ required: true, message: '请输入分值' }]}>
            <InputNumber min={1} max={100} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="status" label="状态" style={{ width: '50%' }}>
            <Select options={[
              { label: '启用', value: '启用' },
              { label: '草稿', value: '草稿' },
              { label: '停用', value: '停用' }
            ]} />
          </Form.Item>
        </Space.Compact>
      </Form>
    </FormDrawer>
  );
}

function courseMatchesScope(course: Course, grade?: string, subject?: string) {
  if (grade && course.grade !== grade) return false;
  if (subject && !subjectsMatch(course.subject, subject)) return false;
  return true;
}

function sortScopeValues(values: string[], indexOf: (value: string) => number, labelOf = (value: string) => value) {
  return [...values].sort((left, right) => {
    const leftIndex = indexOf(left);
    const rightIndex = indexOf(right);
    if (leftIndex === rightIndex) return labelOf(left).localeCompare(labelOf(right), 'zh');
    if (leftIndex < 0) return 1;
    if (rightIndex < 0) return -1;
    return leftIndex - rightIndex;
  });
}

function CourseScopeSelect({
  form,
  courses,
  initialCourse,
  onCourseChange
}: {
  form: FormInstance;
  courses: Course[];
  initialCourse?: Course;
  onCourseChange?: () => void;
}) {
  const [grade, setGrade] = useState(initialCourse?.grade || undefined);
  const [subject, setSubject] = useState(initialCourse?.subject || undefined);
  useEffect(() => {
    setGrade(initialCourse?.grade || undefined);
    setSubject(initialCourse?.subject || undefined);
  }, [initialCourse?.grade, initialCourse?.id, initialCourse?.subject]);
  const gradeSelectOptions = useMemo(() => (
    sortScopeValues(uniqueValues(courses.map((course) => course.grade)), gradeIndex).map((value) => ({ label: value, value }))
  ), [courses]);
  const subjectSelectOptions = useMemo(() => (
    sortScopeValues(
      uniqueValues(courses.filter((course) => !grade || course.grade === grade).map((course) => course.subject)),
      (value) => ALL_SUBJECTS.findIndex((item) => subjectsMatch(item, value)),
      subjectLabel
    ).map((value) => ({ label: subjectLabel(value), value }))
  ), [courses, grade]);
  const filteredCourses = useMemo(
    () => courses.filter((course) => courseMatchesScope(course, grade, subject)),
    [courses, grade, subject]
  );

  const applyScope = (nextGrade?: string, nextSubject?: string) => {
    const currentId = String(form.getFieldValue('courseId') || '');
    const current = courses.find((course) => course.id === currentId);
    if (current && !courseMatchesScope(current, nextGrade, nextSubject)) {
      form.setFieldValue('courseId', undefined);
      onCourseChange?.();
    }
  };

  return (
    <>
      <Form.Item label="快捷筛选">
        <Space.Compact block>
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            aria-label="年级"
            placeholder="年级"
            value={grade}
            options={gradeSelectOptions}
            style={{ width: '50%' }}
            onChange={(value) => {
              const nextGrade = value || undefined;
              const nextSubject = nextGrade && subject && !courses.some((course) => course.grade === nextGrade && subjectsMatch(course.subject, subject))
                ? undefined
                : subject;
              setGrade(nextGrade);
              setSubject(nextSubject);
              applyScope(nextGrade, nextSubject);
            }}
          />
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            aria-label="学科"
            placeholder="学科"
            value={subject}
            options={subjectSelectOptions}
            style={{ width: '50%' }}
            onChange={(value) => {
              const nextSubject = value || undefined;
              setSubject(nextSubject);
              applyScope(grade, nextSubject);
            }}
          />
        </Space.Compact>
      </Form.Item>
      <Form.Item name="courseId" label="课程范围" rules={[{ required: true, message: '请选择课程范围' }]}>
        <Select
          showSearch
          placeholder="选择学生可学习的课程"
          optionFilterProp="searchLabel"
          options={courseSelectOptions(filteredCourses)}
          notFoundContent={grade || subject ? '当前筛选下暂无课程' : '暂无课程'}
          onChange={onCourseChange}
        />
      </Form.Item>
    </>
  );
}


function lessonUploadPlan(files: UploadFile[], formTag?: string) {
  return files.map((file) => {
    const fileName = uploadFileTitle(file);
    const tagCode = String(formTag || '').trim() || suggestMaterialTagCode(fileName);
    return { fileName, tagCode };
  });
}

function uploadPlanActionText(item: { tagCode: string }) {
  return item.tagCode ? `${item.tagCode} 将作为独立文件新增` : '未识别标签，将作为补充资料新增';
}

export function UploadDialog({
  kind,
  open,
  loading,
  courses,
  questions,
  learningSpaces,
  materials,
  initialCourse,
  initialLessonId,
  fixedTarget = false,
  onManageCurriculum,
  onCancel,
  onSubmit
}: {
  kind: UploadKind;
  open: boolean;
  loading: boolean;
  courses: Course[];
  questions: QuestionBankItem[];
  learningSpaces: LearningSpace[];
  materials?: Material[];
  initialCourse?: Course;
  initialLessonId?: string;
  fixedTarget?: boolean;
  onManageCurriculum?: (course: Course) => void;
  onCancel: () => void;
  onSubmit: (values: { title: string; courseId: string; lessonId: string; tagCode?: string; allowDownload?: boolean; deadline?: string; deadlineAt?: string; assessmentType?: 'practice' | 'mock_exam'; questionIds?: string[]; fileList?: UploadFile[] }) => void;
}) {
  const [form] = Form.useForm();
  const courseId = Form.useWatch('courseId', form);
  const lessonId = Form.useWatch('lessonId', form);
  const fileList = Form.useWatch('fileList', form) as UploadFile[] | undefined;
  const formTagCode = Form.useWatch('tagCode', form);
  const selectedCourse = courses.find((course) => course.id === courseId);
  const availableQuestions = questionsForCourse(selectedCourse, questions, learningSpaces);
  const lessonLabel = curriculumLessonOptions(selectedCourse?.curriculum).find((item) => item.value === lessonId)?.label || '';
  const lessonMaterials = (materials ?? []).filter((item) => item.courseId === courseId && item.lessonId === lessonId);
  const existingTags = uniqueValues(lessonMaterials.map((item) => item.tagCode || ''));
  const plan = lessonUploadPlan(fileList ?? [], formTagCode);
  useEffect(() => {
    if (!open || !initialCourse || !courses.some((course) => course.id === initialCourse.id)) return;
    form.setFieldValue('courseId', initialCourse.id);
    if (initialLessonId && curriculumLessonOptions(initialCourse.curriculum).some((item) => item.value === initialLessonId)) {
      form.setFieldValue('lessonId', initialLessonId);
    }
  }, [courses, form, initialCourse, initialLessonId, open]);
  return (
    <FormDrawer
      title={kind === 'materials' ? '给课节上传资料' : '新建课后练习'}
      open={open}
      onCancel={onCancel}
      onSubmit={() => form.submit()}
      submitText={kind === 'materials' ? '上传' : '发布'}
      submitting={loading}
      width={kind === 'homework' ? 'min(720px, 100vw)' : undefined}
    >
      <Form
        form={form}
        layout="vertical"
        preserve={false}
        initialValues={{ courseId: initialCourse?.id, lessonId: initialLessonId }}
        onDragOver={(event) => {
          if (Array.from(event.dataTransfer.types).includes('Files')) event.preventDefault();
        }}
        onDrop={(event) => {
          if (Array.from(event.dataTransfer.types).includes('Files')) event.preventDefault();
        }}
        onFinish={onSubmit}
      >
        {kind === 'homework' && (
          <Form.Item name="title" label="练习标题" rules={[{ required: true, message: '请输入标题' }]}>
            <Input placeholder="例如：五年级英语 S1 Q1 阅读练习" />
          </Form.Item>
        )}
        {fixedTarget ? <>
          <Alert type="info" showIcon message="上传位置" description={`${initialCourse?.name || ''} · ${lessonLabel}`} style={{ marginBottom: 16 }} />
          <Form.Item name="courseId" hidden rules={[{ required: true, message: '上传课程已失效，请关闭后重试' }]}><Input /></Form.Item>
          <Form.Item name="lessonId" hidden rules={[{ required: true, message: '上传章节已失效，请关闭后重试' }]}><Input /></Form.Item>
        </> : <CourseScopeSelect
          form={form}
          courses={courses}
          initialCourse={initialCourse}
          onCourseChange={() => {
            form.setFieldValue('lessonId', undefined);
            if (kind === 'homework') form.setFieldValue('questionIds', []);
          }}
        />}
        {!fixedTarget && selectedCourse && onManageCurriculum && (
          <Button type="link" size="small" icon={<EditOutlined />} onClick={() => onManageCurriculum(selectedCourse)} style={{ marginTop: -16, marginBottom: 12, paddingInline: 0 }}>
            维护本课程目录（可直接使用末级 Unit）
          </Button>
        )}
        {kind === 'homework' && <Form.Item name="tagCode" label="主标签" extra="标题以 TK_ 开头时会自动识别；也可手动选择。">
          <Select allowClear placeholder="未识别时请补充标签" options={homeworkTagOptions} />
        </Form.Item>}
        {kind === 'materials' ? (!fixedTarget && <LessonSelect course={selectedCourse} />) : (
          <>
            <LessonSelect course={selectedCourse} />
            <Form.Item name="allowDownload" valuePropName="checked" initialValue={true}><Checkbox>允许学生下载</Checkbox></Form.Item>
            <Alert
              type="info"
              showIcon
              message="选择课程后，可从匹配年级、学期和学科的题库中选题。"
              style={{ marginBottom: 16 }}
            />
            <Form.Item name="assessmentType" label="类型" initialValue="practice">
              <Radio.Group options={[{ label: '常规练习', value: 'practice' }, { label: '模拟考试', value: 'mock_exam' }]} />
            </Form.Item>
            <Form.Item shouldUpdate noStyle>{() => (
              <Form.Item name="deadlineAt" label="截止时间" rules={form.getFieldValue('assessmentType') === 'mock_exam' ? [{ required: true, message: '模拟考试必须设置截止时间' }] : []}>
                <Input type="datetime-local" />
              </Form.Item>
            )}</Form.Item>
            <Form.Item name="questionIds" label="选择题目" rules={[{ required: true, message: '请选择题目' }]}>
              <QuestionCheckboxGroup selectedCourse={selectedCourse} questions={availableQuestions} />
            </Form.Item>
            {selectedCourse && availableQuestions.length === 0 && (
              <Alert type="warning" showIcon message="当前课程暂无可用题目，请先到题库新增同年级、同学期、同学科的启用题目。" />
            )}
          </>
        )}
        {kind === 'materials' && (
          <>
            <Form.Item
              name="fileList"
              label="文件"
              valuePropName="fileList"
              getValueFromEvent={uploadFileListFromEvent}
              rules={[
                { required: true, message: '请选择文件' },
                {
                  validator: (_, value?: UploadFile[]) => {
                    const oversized = (value ?? []).find((file) => Number(file.size || 0) > 50 * 1024 * 1024);
                    return oversized ? Promise.reject(new Error(`${uploadFileTitle(oversized)} 超过 50MB`)) : Promise.resolve();
                  }
                }
              ]}
            >
              <Upload.Dragger className="material-upload-dragger" beforeUpload={() => false} multiple accept=".pdf,.ppt,.pptx,.doc,.docx">
                <p className="ant-upload-drag-icon"><InboxOutlined /></p>
                <p className="ant-upload-text">点击或将文件拖到此区域上传</p>
                <p className="ant-upload-hint">支持一次选择或拖入多个文件</p>
              </Upload.Dragger>
            </Form.Item>
            <Typography.Text type="secondary">支持 PDF、PPT、Word，可一次选择多个文件；同一单元允许上传多份 HD、Blank、HW、Exam 或 Special，所有文件都会独立新增。单个文件不超过 50MB。</Typography.Text>
            {lessonId ? (
              <Alert
                type="info"
                showIcon
                style={{ marginTop: 12, marginBottom: 12 }}
                message={lessonLabel ? `本课：${lessonLabel}` : '已选择课节'}
                description={(
                  <div>
                    <div>{existingTags.length ? `当前已有 ${existingTags.map((tag) => {
                      const count = lessonMaterials.filter((item) => item.tagCode === tag).length;
                      return count > 1 ? `${tag} × ${count}` : tag;
                    }).join('、')}` : '当前还没有 HD / Blank / HW / Exam / Special'}</div>
                    {plan.length ? (
                      <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>
                        {plan.map((item) => (
                          <li key={`${item.tagCode}-${item.fileName}`}>{item.fileName} · {uploadPlanActionText(item)}</li>
                        ))}
                      </ul>
                    ) : <div>选择文件后，会按文件名识别标签并逐个新增。</div>}
                  </div>
                )}
              />
            ) : null}
            <Form.Item name="tagCode" label="主标签" extra="文件名以 HD_、Blank_、HW_、Exam_、Special_ 开头时会自动识别。只有文件名无法识别时才需要手动选择；手动选择会应用到本次全部文件。">
              <Select allowClear placeholder="通常留空，由文件名自动识别" options={materialTagOptions} />
            </Form.Item>
            <Form.Item name="allowDownload" valuePropName="checked" initialValue={true}><Checkbox>允许学生下载</Checkbox></Form.Item>
            <Form.Item name="title" label="资料标题" extra="默认使用课节名称，一般不用填。">
              <Input placeholder="默认使用课节名称" />
            </Form.Item>
          </>
        )}
      </Form>
    </FormDrawer>
  );
}

export function ContentEditDialog({
  kind,
  form,
  item,
  loading,
  courses,
  questions,
  learningSpaces,
  onCancel,
  onSubmit
}: {
  kind: UploadKind;
  form: ReturnType<typeof Form.useForm<ContentFormValues>>[0];
  item: Material | Homework | null;
  loading: boolean;
  courses: Course[];
  questions: QuestionBankItem[];
  learningSpaces: LearningSpace[];
  onCancel: () => void;
  onSubmit: (values: ContentFormValues) => void;
}) {
  const courseId = Form.useWatch('courseId', form);
  const selectedCourse = courses.find((course) => course.id === courseId);
  const availableQuestions = questionsForCourse(selectedCourse, questions, learningSpaces);
  return (
    <FormDrawer
      title={kind === 'materials' ? '编辑课程讲义' : '编辑课后练习'}
      forceRender
      destroyOnHidden={false}
      open={Boolean(item)}
      onCancel={onCancel}
      onSubmit={() => form.submit()}
      submitting={loading}
      width={kind === 'homework' ? 'min(720px, 100vw)' : undefined}
    >
      <Form form={form} layout="vertical" preserve={false} onFinish={onSubmit}>
        <Form.Item name="title" label={kind === 'materials' ? '资料标题' : '题目标题'} rules={[{ required: true, message: '请输入标题' }]}>
          <Input placeholder={kind === 'materials' ? '例如：五年级英语 S1 Q1 核心资料' : '例如：五年级英语 S1 Q1 阅读练习题'} />
        </Form.Item>
        <CourseScopeSelect
          form={form}
          courses={courses}
          initialCourse={item ? courses.find((course) => course.id === item.courseId) : undefined}
          onCourseChange={() => {
            form.setFieldValue('lessonId', undefined);
            if (kind === 'homework') form.setFieldValue('questionIds', []);
          }}
        />
        <Form.Item name="tagCode" label="主标签">
          <Select allowClear placeholder="选择一个主标签" options={kind === 'materials' ? materialTagOptions : homeworkTagOptions} />
        </Form.Item>
        <>
          <LessonSelect course={selectedCourse} />
          <Form.Item name="allowDownload" valuePropName="checked"><Checkbox>允许学生下载</Checkbox></Form.Item>
          {kind === 'materials' ? null : (
          <>
            <Form.Item name="assessmentType" label="类型">
              <Radio.Group options={[{ label: '常规练习', value: 'practice' }, { label: '模拟考试', value: 'mock_exam' }]} />
            </Form.Item>
            <Form.Item shouldUpdate noStyle>{() => (
              <Form.Item name="deadlineAt" label="截止时间" rules={form.getFieldValue('assessmentType') === 'mock_exam' ? [{ required: true, message: '模拟考试必须设置截止时间' }] : []}>
                <Input type="datetime-local" />
              </Form.Item>
            )}</Form.Item>
            <Form.Item name="questionIds" label="选择题目" rules={[{ required: true, message: '请选择题目' }]}>
              <QuestionCheckboxGroup selectedCourse={selectedCourse} questions={availableQuestions} />
            </Form.Item>
            {selectedCourse && availableQuestions.length === 0 && (
              <Alert type="warning" showIcon message="当前课程暂无可用题目，请先到题库新增同年级、同学期、同学科的启用题目。" />
            )}
          </>
          )}
        </>
        {kind === 'materials' && <Form.Item name="fileList" label="替换课件文件" valuePropName="fileList" getValueFromEvent={(event) => event?.fileList ?? []} extra="选填，支持 50MB 以内的 PDF、PPT、Word。替换并发布后会通知当前有正式访问权限的学生；仅改名或排序不会通知。">
          <Upload beforeUpload={() => false} maxCount={1} accept=".pdf,.ppt,.pptx,.doc,.docx">
            <Button>选择新文件</Button>
          </Upload>
        </Form.Item>}
        <Form.Item name="status" label="状态">
          <Select
            options={kind === 'materials'
              ? [
                { label: '已发布', value: '已发布' },
                { label: '停用', value: '停用' }
              ]
              : [
                { label: '启用', value: '启用' },
                { label: '草稿', value: '草稿' },
                { label: '停用', value: '停用' }
              ]}
          />
        </Form.Item>
      </Form>
    </FormDrawer>
  );
}

function LessonSelect({ course }: { course?: Course }) {
	const options = curriculumLessonOptions(course?.curriculum);
	return <Form.Item name="lessonId" label="课节" rules={[{ required: true, message: '请选择课节' }]} extra={options.length ? undefined : <>请先在 <Typography.Link href="/content">教学内容 · 课程</Typography.Link> 维护至少一个有名称的末级目录节点。</>}>
		<Select placeholder="选择上传目录" options={options} notFoundContent="该课程尚未维护可用目录" />
	</Form.Item>;
}
