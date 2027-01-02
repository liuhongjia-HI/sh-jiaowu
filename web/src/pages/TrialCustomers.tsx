import { ReloadOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Checkbox, Drawer, Empty, Input, Modal, Select, Space, Table, Tabs, Typography } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { getData, postData, putData } from '../services/http';
import { phaseLabel, semesterLabel, subjectLabel } from '../utils/curriculum';
import './Customers.css';

type Student = { id: string; name: string; grade: string };
type Customer = {
  customerId: string; nickname: string; maskedPhone: string; students: Student[];
  courseCount: number; lessonCount: number;
};
type Course = {
  id: string; name: string; grade: string; semester: string; phase: string; subject: string; level: string;
  curriculum: { id: string; parentId?: string; name: string; retainedContent?: boolean }[];
};
type Lesson = { courseId: string; lessonId: string; courseName: string; lessonName: string };
type Grant = Lesson & { studentId: string; studentName: string };
type Detail = {
  customer: Customer; version: string; courses: Course[]; selected: Grant[]; semester: string; phase: string;
  logs: { operatorName: string; createdAt: string; detail: string }[];
};
type Feedback = { type: 'success' | 'error' | 'warning'; message: string };
const defaults = { keyword: '', trial: '', page: 1, pageSize: 20 };
const parent = (row: Customer) => [row.nickname || '未设置昵称', row.maskedPhone, row.customerId].filter(Boolean).join(' · ');
const counts = (row: Customer) => row.courseCount + ' 门课 · ' + row.lessonCount + ' 章';
const key = (item: Lesson) => JSON.stringify([item.courseId, item.lessonId]);
const byKey = (items: Lesson[]) => new Map(items.map(item => [key(item), item]));
const studentLabel = (student: Student) => [student.name, student.grade].filter(Boolean).join(' · ');
const trialPath = (id: string) => '/customers/' + encodeURIComponent(id) + '/trial';

async function readTrial(id: string) {
  const data = await getData<Detail>(trialPath(id));
  if (data.customer.customerId !== id || !data.version) throw new Error('无法核对客户，请刷新。');
  return data;
}

export default function Customers() {
  const [filters, setFilters] = useState(defaults);
  const [keyword, setKeyword] = useState('');
  const [customerId, setCustomerId] = useState('');
  const list = useQuery({
    queryKey: ['trial-customers', filters], gcTime: 0, retry: false,
    queryFn: () => postData<{ items: Customer[]; total: number }>('/customers/trial-search', filters)
  });
  const detail = useQuery({
    queryKey: ['customer-trial', customerId], enabled: !!customerId, gcTime: 0, retry: false,
    refetchOnWindowFocus: false, refetchOnReconnect: false, queryFn: () => readTrial(customerId)
  });
  const total = list.data?.total ?? 0;
  useEffect(() => {
    if (!list.isSuccess) return;
    const last = Math.max(1, Math.ceil(total / filters.pageSize));
    if (filters.page > last) setFilters(current => ({ ...current, page: last }));
  }, [filters.page, filters.pageSize, list.isSuccess, total]);

  return <Card>
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Space wrap>
        <Input.Search allowClear autoComplete="off" placeholder="昵称、学生、客户编号或手机尾号" style={{ width: 285 }} value={keyword}
          onChange={e => setKeyword(e.target.value)} onSearch={value => setFilters({ ...filters, keyword: value.trim(), page: 1 })} />
        <Select aria-label="体验状态" style={{ width: 155 }} value={filters.trial}
          options={[{ value: '', label: '全部体验状态' }, { value: 'active', label: '已开通体验' }]}
          onChange={trial => setFilters({ ...filters, trial, keyword: keyword.trim(), page: 1 })} />
        <Button icon={<ReloadOutlined />} loading={list.isFetching} onClick={() => void list.refetch()}>刷新</Button>
        <Button type="text" onClick={() => { setKeyword(''); setFilters(defaults); }}>清除筛选</Button>
        <Typography.Text type="secondary">共 {list.data ? total : '—'} 人</Typography.Text>
      </Space>
      {list.isError ? <Alert showIcon type="error" message="客户列表加载失败，请刷新重试。" /> :
        <Table<Customer> size="middle" loading={list.isFetching} scroll={{ x: 730 }}
          rowKey="customerId" dataSource={list.data?.items ?? []}
          locale={{ emptyText: <Empty description={filters.trial || filters.keyword ? '没有符合筛选条件的客户' : '暂无客户'} /> }}
          pagination={{ current: filters.page, pageSize: filters.pageSize, total, hideOnSinglePage: true, showSizeChanger: true,
            onChange: (page, pageSize) => setFilters({ ...filters, page, pageSize }) }}
          columns={[
            { title: '家长', render: (_, row) => <div style={{ overflowWrap: 'anywhere' }}><strong>{row.nickname || '未设置昵称'}</strong>
              <div>{row.maskedPhone || row.customerId}</div></div> },
            { title: '关联学生', render: (_, row) => row.students?.length ? row.students.map(s => <div key={s.id}>{studentLabel(s)}</div>) : '暂无关联' },
            { title: '体验范围', width: 180, render: (_, row) => row.lessonCount ? counts(row) : '未开通' },
            { title: '操作', width: 135, fixed: 'right', render: (_, row) =>
              <Button onClick={() => setCustomerId(row.customerId)}>体验权限</Button> }
          ]} />}
    </Space>
    {customerId && (detail.data ? <TrialEditor key={customerId} initial={detail.data}
      close={() => setCustomerId('')} refresh={() => void list.refetch()} /> :
      <Drawer open title="体验权限" width={920} loading={detail.isLoading} onClose={() => setCustomerId('')}>
        {detail.isError && <Alert type="error" showIcon message="无法加载体验权限" description={detail.error.message}
          action={<Button onClick={() => void detail.refetch()}>重试</Button>} />}
      </Drawer>)}
  </Card>;
}

const facets = { grade: '年级', semester: '学期', phase: '阶段', subject: '学科', level: '班型' };
type Facet = keyof typeof facets;
const fields = Object.keys(facets) as Facet[];
const labels: Partial<Record<Facet, (value: string) => string>> = { semester: semesterLabel, phase: phaseLabel, subject: subjectLabel };
const format = (field: Facet, value: string) => labels[field]?.(value) || value;
const metadata = (course: Course) => fields.filter(f => f !== 'level').map(f => format(f, course[f])).filter(Boolean).join(' · ');

const courseTitle = (course: Course) => [course.name, course.level].filter(Boolean).join(' · ');

function courseLessons(course: Course): Lesson[] {
  const nodes = course.curriculum || [];
  const parents = new Set(nodes.map(n => n.parentId));
  const index = new Map(nodes.map(n => [n.id, n]));
  return nodes.filter(n => n.retainedContent || !parents.has(n.id)).map(node => {
    const path = [node.name];
    let ancestor = node.parentId && index.get(node.parentId);
    while (ancestor && path.length < nodes.length) {
      path.unshift(ancestor.name);
      ancestor = ancestor.parentId && index.get(ancestor.parentId);
    }
    return { courseId: course.id, courseName: course.name, lessonId: node.id, lessonName: path.join(' / ') };
  });
}

function studentsFor(data: Detail) {
  const students = new Map((data.customer.students || []).map(s => [s.id, { ...s, linked: true }]));
  for (const grant of data.selected || []) {
    if (!students.has(grant.studentId)) students.set(grant.studentId, {
      id: grant.studentId, name: grant.studentName || grant.studentId, grade: '已解绑', linked: false
    });
  }
  return [...students.values()];
}

const existing = (data: Detail, id: string) => byKey((data.selected || []).filter(item => item.studentId === id));
const preset = (data: Detail, id: string) => ({
  grade: data.customer.students?.find(s => s.id === id)?.grade || '', semester: data.semester || '',
  phase: data.phase || '', subject: '', level: ''
});
const emptyFilters = { grade: '', semester: '', phase: '', subject: '', level: '' };

function TrialEditor({ initial, close, refresh }: { initial: Detail; close: () => void; refresh: () => void }) {
  const [data, setData] = useState(initial);
  const students = studentsFor(data);
  const [studentId, setStudentId] = useState(students[0]?.id || '');
  const student = students.find(s => s.id === studentId);
  const [draft, setDraft] = useState(() => existing(data, studentId));
  const [filters, setFilters] = useState(() => preset(data, studentId));
  const [keyword, setKeyword] = useState('');
  const [confirm, setConfirm] = useState<'edit' | 'all'>();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>();
  const [needsReview, setNeedsReview] = useState(false);
  const [modal, context] = Modal.useModal();
  const original = existing(data, studentId);
  const added = [...draft.values()].filter(item => !original.has(key(item)));
  const removed = [...original.values()].filter(item => !draft.has(key(item)));
  const dirty = added.length + removed.length > 0;
  const catalog = useMemo(() => (data.courses || []).map(course => ({ ...course, lessons: courseLessons(course) })), [data.courses]);
  const available = useMemo(() => byKey(catalog.flatMap(c => c.lessons)), [catalog]);
  const query = keyword.trim().toLowerCase();
  const visible = catalog.filter(c => fields.every(field => !filters[field] || filters[field] === c[field]))
    .map(c => ({ ...c, matches: c.name.toLowerCase().includes(query) ? c.lessons : c.lessons.filter(l => l.lessonName.toLowerCase().includes(query)) }))
    .filter(c => c.matches.length);
  const invalid = [...draft.values()].filter(l => !student?.linked || !available.has(key(l)));
  const canSave = dirty && !busy && !needsReview && !invalid.length;
  const clear = confirm === 'all';

  function discard(action: () => void) {
    if (busy) return;
    if (!dirty) return action();
    modal.confirm({ title: '放弃未保存的修改？', content: '将放弃本次新增 ' + added.length + ' 章、撤销 ' + removed.length + ' 章的修改。',
      okText: '放弃修改', cancelText: '继续编辑', onOk: action });
  }
  function selectStudent(id: string) {
    setStudentId(id);
    setDraft(existing(data, id));
    setFilters(preset(data, id));
    setKeyword('');
    if (!needsReview) setFeedback(undefined);
  }
  function toggle(items: Lesson[], checked: boolean) {
    if (busy) return;
    const next = new Map(draft);
    for (const item of items) {
      if (checked) next.set(key(item), item);
      else next.delete(key(item));
    }
    setDraft(next);
    if (!needsReview) setFeedback(undefined);
  }

  async function review() {
    setBusy(true);
    try {
      const latest = await readTrial(data.customer.customerId);
      if (!studentsFor(latest).some(s => s.id === studentId) && !added.length) {
        const first = studentsFor(latest)[0]?.id || '';
        setStudentId(first);
        setDraft(existing(latest, first));
        setFilters(preset(latest, first));
      } else {
        const merged = existing(latest, studentId);
        // 只重放本次增删，避免覆盖其他管理员新增的授权。
        for (const item of removed) merged.delete(key(item));
        for (const item of added) if (!merged.has(key(item))) merged.set(key(item), item);
        setDraft(merged);
      }
      setData(latest);
      setNeedsReview(false);
      setFeedback({ type: 'warning', message: '已载入最新权限并保留本次修改，请核对已选章节和变更记录。' });
      refresh();
    } catch {
      setFeedback({ type: 'error', message: '最新权限加载失败，已保留修改，请重试。' });
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (busy || !confirm) return;
    setBusy(true);
    try {
      const updated = await putData<Detail>(trialPath(data.customer.customerId), {
        version: data.version, studentId: clear ? '' : studentId, ...(clear && { clearAll: true }),
        lessons: clear ? [] : [...draft.values()].map(({ courseId, lessonId }) => ({ courseId, lessonId }))
      });
      if (updated.customer.customerId !== data.customer.customerId || !updated.version) throw new Error();
      setData(updated);
      const options = studentsFor(updated);
      const id = options.find(s => s.id === studentId)?.id || options[0]?.id || '';
      setStudentId(id);
      setDraft(existing(updated, id));
      setFeedback({ type: 'success', message: '已保存，家长当前已设置 ' + counts(updated.customer) });
      refresh();
    } catch (error) {
      const status = (error as { status?: number }).status;
      const message = status === 409 ? '关联、目录或权限已变化。' : !status || status >= 500 ? '暂时无法确认保存结果。' : (error as Error).message;
      setFeedback({ type: 'error', message: message + ' 已保留修改，请先核对最新权限。' });
      setNeedsReview(true);
    } finally {
      setConfirm(undefined);
      setBusy(false);
    }
  }

  const courseIndex = useMemo(() => new Map(catalog.map(c => [c.id, c])), [catalog]);
  const displayLesson = (item: Lesson) => {
    const course = courseIndex.get(item.courseId);
    const lesson = available.get(key(item)) ?? item;
    return <><strong>{course ? courseTitle(course) : lesson.courseName}</strong> {course && <span className="trial-meta">{metadata(course)}</span>}
      <div>{lesson.lessonName}</div></>;
  };
  const summary = (items: Lesson[]) => items.map(item => <div className="trial-line" key={key(item)}>
    <div>{displayLesson(item)}</div></div>);
  const selection = <div className="trial-editor">
    <Space wrap>
      <strong>学生</strong>
      <Select aria-label="学生" style={{ minWidth: 215 }} value={student?.id} placeholder="暂无关联学生"
        disabled={busy || !students.length} onChange={id => discard(() => selectStudent(id))}
        options={students.map(s => ({ label: studentLabel(s) + '（已开通 ' + existing(data, s.id).size + ' 章）', value: s.id }))} />
      <Typography.Text type="secondary">已选 {new Set([...draft.values()].map(l => l.courseId)).size} 门课 · {draft.size} 章</Typography.Text>
    </Space>
    {!!invalid.length && <Alert type="warning" showIcon message="学生已解绑或章节已不可用，请移除全部失效项后再保存。" />}
    <div className="trial-grid">
      <section className="trial-catalog">
        {student?.linked ? <>
          <Space wrap>
            {fields.map(field => <Select key={field} aria-label={facets[field]} value={filters[field]}
              popupMatchSelectWidth={false} style={{ minWidth: 103 }}
              onChange={value => setFilters({ ...filters, [field]: value })}
              options={[{ value: '', label: '全部' + facets[field] },
                ...Array.from(new Set([filters[field], ...catalog.map(c => c[field])])).filter(Boolean)
                  .map(value => ({ value, label: format(field, value) }))]} />)}
            <Input allowClear placeholder="搜索课程或章节" value={keyword} onChange={e => setKeyword(e.target.value)} />
            <Button type="link" onClick={() => { setFilters(emptyFilters); setKeyword(''); }}>清除筛选</Button>
          </Space>
          <Typography.Text type="secondary">整门课包含当前全部可选章节。后续新增资料随已选章节开放，新增章节需另选。</Typography.Text>
          <div className="trial-scroll">
            {!visible.length && <Empty description="没有匹配的章节，请调整筛选条件" />}
            {visible.map(course => {
              const n = course.lessons.filter(l => draft.has(key(l))).length;
              return <article key={course.id}>
                <div className="trial-course">
                  <div><strong>{courseTitle(course)}</strong><div>{metadata(course)}</div></div>
                  <Checkbox checked={n === course.lessons.length} indeterminate={n > 0 && n < course.lessons.length}
                    onChange={e => toggle(course.lessons, e.target.checked)}>整门课（{course.lessons.length} 章）</Checkbox>
                </div>
                {course.matches.map(item => <Checkbox key={key(item)} checked={draft.has(key(item))}
                  onChange={e => toggle([item], e.target.checked)}>{item.lessonName}</Checkbox>)}
              </article>;
            })}
          </div>
        </> : <Empty description={student || draft.size ? '已解绑，只能撤销原有体验权限' : '暂无关联学生，无法开通体验'} />}
      </section>
      <aside>
        <strong>已选章节（{draft.size}）</strong>
        <div className="trial-scroll">
          {!draft.size && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="尚未选择章节" />}
          {[...draft.values()].map(item => <div className="trial-line" key={key(item)}>
            <div>{displayLesson(item)}{(!available.has(key(item)) || !student?.linked) && <Typography.Text type="danger">已失效</Typography.Text>}</div>
            <Button size="small" type="link" onClick={() => toggle([item], false)}>移除</Button>
          </div>)}
        </div>
      </aside>
    </div>
  </div>;

  return <Drawer open title={'体验权限 · ' + parent(data.customer)} width={1024}
    className="trial-drawer" maskClosable={false} onClose={() => discard(close)}
    footer={<div className="trial-footer">
      <Button danger type="text" disabled={dirty || busy || needsReview || !data.selected?.length}
        onClick={() => setConfirm('all')}>清空该家长全部体验权限</Button>
      <Space wrap>
        {dirty && <Button type="text" disabled={busy} onClick={() => discard(() => selectStudent(studentId))}>放弃修改</Button>}
        <span>新增 {added.length} 章 · 撤销 {removed.length} 章</span>
        <Button type="primary" disabled={!canSave} onClick={() => setConfirm('edit')}>核对修改</Button>
      </Space>
    </div>}>
    {context}
    {feedback && <Alert type={feedback.type} message={feedback.message} showIcon
      action={needsReview ? <Button loading={busy} onClick={review}>核对最新权限</Button> : undefined} />}
    <Tabs items={[
      { key: 'lessons', label: '体验章节', children: selection },
      { key: 'logs', label: '变更记录', children: data.logs?.length ? data.logs.map((log, i) =>
        <div key={i} className="trial-log"><strong>{log.operatorName}</strong> · {log.createdAt}<div>{log.detail}</div></div>) :
        <Empty description="暂无变更记录" /> }
    ]} />
    <Modal open={!!confirm} title={clear ? '清空该家长全部体验权限？' : '核对体验权限修改'}
      okText={clear ? '确认全部清空' : '确认保存'} okButtonProps={{ danger: clear || !added.length }}
      cancelText="返回编辑" cancelButtonProps={{ disabled: busy }} onCancel={() => !busy && setConfirm(undefined)}
      confirmLoading={busy} onOk={save} maskClosable={false}>
      <p style={{ overflowWrap: 'anywhere' }}>家长　{parent(data.customer)}</p>
      <Alert type="warning" showIcon message="已下载的文件无法收回" />
      <div className="trial-confirm">
        {clear ? students.map(s => {
          const grants = [...existing(data, s.id).values()];
          return <section key={s.id}><h4>{studentLabel(s)} · 撤销 {grants.length} 章</h4>{summary(grants)}</section>;
        }) : <>
          <h4>学生　{student ? studentLabel(student) : studentId}</h4>
          {!!added.length && <><strong>新增 {added.length} 章</strong>{summary(added)}</>}
          {!!removed.length && <><Typography.Text strong type="danger">撤销 {removed.length} 章</Typography.Text>{summary(removed)}</>}
        </>}
      </div>
    </Modal>
  </Drawer>;
}
