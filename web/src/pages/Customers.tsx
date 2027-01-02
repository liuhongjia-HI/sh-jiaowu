import TrialCustomers from './TrialCustomers';
import { Tabs } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Empty, Input, Modal, Popover, Select, Space, Table, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { getData, postData, putData } from '../services/http';

type Customer = {
  customerId: string;
  nickname: string;
  maskedPhone: string;
  students: { name: string; grade: string }[];
  firstLoginAt: string;
  lastLoginAt: string;
  isCourseAdmin: boolean;
  canGrant: boolean;
  reason: string;
  stateTag: string;
  changedAt: string;
  changedBy: string;
};
type CustomerPage = { items: Customer[]; total: number };
type Feedback = { type: 'success' | 'error' | 'warning'; message: string };
const defaults = { source: 'all', keyword: '', identity: '', page: 1, pageSize: 20 };
const identity = (row: Customer) => row.isCourseAdmin ? '小程序管理员' : '普通用户';
const customerUrl = (row: Customer) => '/customers/' + encodeURIComponent(row.customerId);
const students = (row: Customer) => (row.students || []).map(student => [student.name, student.grade].filter(Boolean).join(' · '));
const statusSummary = (row: Customer) =>
  [row.nickname || row.maskedPhone || row.customerId, identity(row), row.changedBy, row.changedAt].filter(Boolean).join(' · ');

export default function Customers() {
  return <Tabs destroyInactiveTabPane items={[
    { key: 'identity', label: '客户与管理员', children: <CustomerIdentities /> },
    { key: 'trial', label: '体验权限', children: <TrialCustomers /> }
  ]} />;
}

function CustomerIdentities() {
  const [filters, setFilters] = useState(defaults);
  const [keyword, setKeyword] = useState('');
  const [selected, setSelected] = useState<Customer>();
  const [checking, setChecking] = useState('');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>();

  // 搜索可能包含完整手机号，仅通过请求体传递，不保存在地址栏或本地存储。
  const list = useQuery({
    queryKey: ['customers', filters],
    queryFn: () => postData<CustomerPage>('/customers/search', filters),
    gcTime: 0,
    retry: false
  });
  const total = list.data?.total ?? 0;
  useEffect(() => {
    if (!list.isSuccess) return;
    const lastPage = Math.max(1, Math.ceil(total / filters.pageSize));
    if (filters.page > lastPage) setFilters(current => ({ ...current, page: lastPage }));
  }, [filters.page, filters.pageSize, list.isSuccess, total]);

  function search(changes: Partial<typeof defaults>) {
    setFeedback(undefined);
    setFilters({ ...filters, keyword: keyword.trim(), page: 1, ...changes });
  }
  function reset() {
    setKeyword('');
    search(defaults);
  }

  async function review(row: Customer) {
    setChecking(row.customerId);
    setFeedback(undefined);
    try {
      const current = await getData<Customer>(customerUrl(row));
      if (current.customerId !== row.customerId || current.stateTag !== row.stateTag ||
          current.isCourseAdmin !== row.isCourseAdmin || (!current.isCourseAdmin && !current.canGrant)) {
        setFeedback({ type: 'warning', message: '客户状态已变更，请重新核对。' + statusSummary(current) });
        await list.refetch();
        return;
      }
      setSelected(current);
    } catch {
      setFeedback({ type: 'error', message: '无法核对最新身份，请刷新后再试。' });
    } finally {
      setChecking('');
    }
  }

  async function save(row: Customer) {
    setSaving(true);
    let saved = false;
    try {
      const updated = await putData<Customer>(customerUrl(row) + '/course-admin', {
        isCourseAdmin: !row.isCourseAdmin, stateTag: row.stateTag
      });
      saved = true;
      setFeedback({ type: 'success', message: '已保存。' + statusSummary(updated) });
    } catch (error) {
      const status = (error as { status?: number }).status;
      const conflict = status === 409;
      if (status && status >= 400 && status < 500 && !conflict && status !== 408) {
        setFeedback({ type: 'error', message: error instanceof Error ? error.message : '保存失败，请刷新后再试。' });
      } else {
        // 后端可能已提交。只查当前状态，避免重复写入或反向操作。
        try {
          const latest = await getData<Customer>(customerUrl(row));
          const reason = conflict ? '客户状态已变更，请重新核对。' : '未收到保存确认，已重新查询当前身份。';
          setFeedback({ type: 'warning', message: reason + statusSummary(latest) });
        } catch {
          setFeedback({ type: 'error', message: '暂时无法确认结果，请刷新核对客户 ' + row.customerId + ' 的身份后再操作。' });
        }
      }
    } finally {
      setSelected(undefined);
      const refreshed = await list.refetch();
      if (saved && refreshed.isError) {
        setFeedback({ type: 'warning', message: '已保存，列表刷新失败。请刷新确认当前身份。' });
      }
      setSaving(false);
    }
  }

  const busy = !!checking || saving;
  const action = selected?.isCourseAdmin ? '取消管理员' : '设为管理员';
  const hasFilter = !!(filters.keyword || filters.identity);

  return (
    <div>
      <Card>
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          <Space wrap>
            <Space.Compact style={{ width: 378, maxWidth: '100%' }}>
              <Input allowClear value={keyword} autoComplete="off" placeholder="客户编号、昵称、学生、手机号或尾四位"
                onChange={event => setKeyword(event.target.value)}
                onClear={() => search({ keyword: '' })} onPressEnter={() => search({})} />
              <Button aria-label="查询" onClick={() => search({})}>查询</Button>
            </Space.Compact>
            <Select aria-label="身份" style={{ width: 155 }} value={filters.identity} onChange={identity => search({ identity })}
              options={[{ value: '', label: '全部身份' }, { value: 'normal', label: '普通用户' }, { value: 'admin', label: '小程序管理员' }]} />
            <Button icon={<ReloadOutlined />} loading={list.isFetching} disabled={busy}
              onClick={() => { setFeedback(undefined); void list.refetch(); }}>刷新</Button>
            <Button type="text" onClick={reset}>清除筛选</Button>
            <Typography.Text type="secondary">共 {list.data ? total : '—'} 人</Typography.Text>
          </Space>
          {feedback && <Alert showIcon type={feedback.type} message={feedback.message} />}
          {list.isError ? <Alert showIcon type="error" message="客户列表加载失败，已保留筛选条件。" action={<Button onClick={() => void list.refetch()}>重试</Button>} /> :
            <Table<Customer> size="middle" loading={list.isFetching} scroll={{ x: 850 }}
              rowKey="customerId" dataSource={list.data?.items ?? []}
              locale={{ emptyText: <Empty description={hasFilter ? '没有符合筛选条件的客户' : '暂无客户'} /> }}
              pagination={{ current: filters.page, pageSize: filters.pageSize, total, hideOnSinglePage: true, showSizeChanger: true,
                onChange: (page, pageSize) => setFilters({ ...filters, page, pageSize }) }}
              columns={[
                { title: '客户信息', width: 230, render: (_, row) => (
                  <div style={{ overflowWrap: 'anywhere' }}>
                    <strong>{row.nickname || '未设置昵称'}</strong>
                    <div>{row.maskedPhone || '未记录手机号'}</div>
                  </div>
                ) },
                { title: '关联学生', width: 160, render: (_, row) => {
                  const names = students(row);
                  if (names.length < 2) return names[0] || '暂无关联';
                  return <Popover trigger="click" title="关联学生" content={names.map((name, index) => <div key={index}>{name}</div>)}>
                    <Button type="link" size="small" style={{ height: 'auto', whiteSpace: 'normal', textAlign: 'left' }}><span>{names[0]}<br/>共 {names.length} 人</span></Button>
                  </Popover>;
                } },
                { title: '身份', width: 137, render: (_, row) => row.isCourseAdmin ? <Tag color="blue">{identity(row)}</Tag> : identity(row) },
                { title: '最近登录', width: 185, render: (_, row) => row.lastLoginAt || <Typography.Text type="secondary">未记录</Typography.Text> },
                { title: '操作', width: 175, fixed: 'right', render: (_, row) => {
                  if (!row.customerId || (!row.isCourseAdmin && !row.canGrant)) {
                    return <Typography.Text type="secondary">{row.reason || '暂无有效关联'}</Typography.Text>;
                  }
                  return <Button size="small" danger={row.isCourseAdmin} disabled={busy} loading={checking === row.customerId} onClick={() => void review(row)}>
                    {row.isCourseAdmin ? '取消管理员' : '设为管理员'}
                  </Button>;
                } }
              ]} />}
        </Space>
      </Card>
      <Modal title={action} open={!!selected} onCancel={() => !saving && setSelected(undefined)}
        onOk={() => selected && !saving && void save(selected)} okText={selected?.isCourseAdmin ? '确认取消' : '确认设置'}
        cancelText="返回" confirmLoading={saving} okButtonProps={{ danger: selected?.isCourseAdmin }} cancelButtonProps={{ disabled: saving }}>
        {selected && <Space direction="vertical" size="middle" style={{ width: '100%', overflowWrap: 'anywhere' }}>
          <strong>{selected.nickname || '未设置昵称'} · {selected.maskedPhone || '未记录手机号'}</strong>
          <div>客户编号　{selected.customerId}</div>
          <div>关联学生　{students(selected).join('、') || '暂无关联'}</div>
          <Alert type="warning" showIcon message={selected.isCourseAdmin
            ? '取消后将恢复原有学习权限。已下载到设备的文件不能收回。'
            : '该微信可查看所有年级和班型的已发布课程，并下载允许下载的资料。取消管理员或绑定失效后，演示权限将关闭。'} />
        </Space>}
      </Modal>
    </div>
  );
}
