import { ReloadOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Empty, Input, Modal, Popover, Select, Space, Table, Tabs, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { getData, postData, putData } from '../services/http';

type Customer = {
  customerId: string;
  nickname: string;
  maskedPhone: string;
  students: { name: string; grade: string }[];
  firstLoginAt: string;
  lastLoginAt: string;
  verification: 'verified' | 'pending' | 'invalid';
  isCourseAdmin: boolean;
  canGrant: boolean;
  reason: string;
  stateTag: string;
  changedAt: string;
  changedBy: string;
};
type CustomerPage = { items: Customer[]; total: number };
type Feedback = { type: 'success' | 'error' | 'warning'; message: string };
const defaults = { source: 'all', keyword: '', identity: '', verification: '', page: 1, pageSize: 20 };
const identity = (row: Customer) => row.isCourseAdmin ? '小程序管理员' : '普通用户';
const customerUrl = (row: Customer) => '/customers/' + encodeURIComponent(row.customerId);
const students = (row: Customer) => (row.students || []).map(student => [student.name, student.grade].filter(Boolean).join(' · '));
const statusSummary = (row: Customer) =>
  [row.customerId, identity(row), row.changedBy, row.changedAt].filter(Boolean).join(' · ');
const verificationLabels = { verified: '已核验', pending: '待核验', invalid: '身份异常' };

export default function Customers() {
  const [filters, setFilters] = useState(defaults);
  const [keyword, setKeyword] = useState('');
  const [selected, setSelected] = useState<Customer>();
  const [checking, setChecking] = useState('');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>();
  const history = filters.source === 'history';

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
    search({ ...defaults, source: filters.source });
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
  function explainVerification(row: Customer) {
    Modal.info({
      title: '设置管理员前需要核验微信身份',
      content: <Space direction="vertical">
        <strong>{row.nickname || '未设置昵称'} · {row.maskedPhone || '未记录手机号'}</strong>
        <div>请本人用该微信登录小程序，进入 Me，点击 Verify WeChat identity 完成核验。若已核验，直接刷新即可。</div>
        <div>刷新后请核对客户编号，再确认授权。</div>
      </Space>,
      okText: '刷新列表',
      closable: true,
      onOk: () => {
        if (history) search({ source: 'all', verification: '', identity: '' });
        else if (filters.verification) search({ verification: '' });
        else void list.refetch();
      }
    });
  }
  const action = selected?.isCourseAdmin ? '取消管理员' : '设为小程序管理员';
  const hasFilter = !!(filters.keyword || filters.identity || filters.verification);

  return (
    <div>
      <Card>
        <Tabs activeKey={filters.source}
          items={[{ key: 'all', label: '全部用户' }, { key: 'registered', label: '已登录客户' }, { key: 'history', label: '历史绑定' }]}
          onChange={source => search({ source, identity: '', verification: '' })}
          tabBarExtraContent={<Button icon={<ReloadOutlined />} loading={list.isFetching} disabled={busy}
            onClick={() => { setFeedback(undefined); void list.refetch(); }}>刷新</Button>}
        />
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          <Space wrap>
            <Space.Compact style={{ width: 378, maxWidth: '100%' }}>
              <Input allowClear value={keyword} autoComplete="off" placeholder="客户编号、昵称、学生、手机号或尾四位"
                onChange={event => setKeyword(event.target.value)}
                onClear={() => search({ keyword: '' })} onPressEnter={() => search({})} />
              <Button aria-label="查询" onClick={() => search({})}>查询</Button>
            </Space.Compact>
            {!history && <>
              <Select aria-label="身份" style={{ width: 155 }} value={filters.identity} onChange={identity => search({ identity })}
                options={[{ value: '', label: '全部身份' }, { value: 'normal', label: '普通用户' }, { value: 'admin', label: '小程序管理员' }]} />
              <Select aria-label="核验状态" style={{ width: 140 }} value={filters.verification} onChange={verification => search({ verification })}
                options={[{ value: '', label: '全部核验状态' }, ...Object.entries(verificationLabels).map(([value, label]) => ({ value, label }))]} />
            </>}
            <Button type="text" onClick={reset}>清除筛选</Button>
            <Typography.Text type="secondary">共 {list.data ? total : '—'} 人</Typography.Text>
          </Space>
          {feedback && <Alert showIcon type={feedback.type} message={feedback.message} />}
          {list.isError ? <Alert showIcon type="error" message="客户列表加载失败，已保留筛选条件。" action={<Button onClick={() => void list.refetch()}>重试</Button>} /> :
            <Table<Customer> size="middle" loading={list.isFetching} scroll={{ x: history ? 680 : 890 }}
              rowKey="key" dataSource={(list.data?.items ?? []).map((row, index) => ({ ...row, key: row.customerId || 'history-' + index }))}
              locale={{ emptyText: <Empty description={hasFilter ? '没有符合筛选条件的客户' : '暂无客户'} /> }}
              pagination={{ current: filters.page, pageSize: filters.pageSize, total, hideOnSinglePage: true, showSizeChanger: true,
                onChange: (page, pageSize) => setFilters({ ...filters, page, pageSize }) }}
              columns={[
                { title: history ? '昵称 / 手机号' : '客户信息', width: 230, render: (_, row) => (
                  <div style={{ overflowWrap: 'anywhere' }}>
                    <strong>{row.nickname || '未设置昵称'}</strong>
                    <div>{row.maskedPhone || '未记录手机号'}</div>
                    {row.customerId && <div><Typography.Text type="secondary" style={{ wordBreak: 'break-all' }} copyable>{row.customerId}</Typography.Text></div>}
                  </div>
                ) },
                { title: '关联学生', width: 160, render: (_, row) => {
                  const names = students(row);
                  if (names.length < 2) return names[0] || '暂无关联';
                  return <Popover trigger="click" title="关联学生" content={names.map((name, index) => <div key={index}>{name}</div>)}>
                    <Button type="link" size="small" style={{ height: 'auto', whiteSpace: 'normal', textAlign: 'left' }}><span>{names[0]}<br/>共 {names.length} 人</span></Button>
                  </Popover>;
                } },
                { title: history ? '核验状态' : '身份 / 核验状态', width: 137, render: (_, row) => (
                  <Space direction="vertical" size={4}>
                    {!history && (row.isCourseAdmin ? <Tag color="blue">{identity(row)}</Tag> : row.customerId ? identity(row) : '历史绑定')}
                    <Tag color={row.verification === 'verified' ? 'green' : 'orange'}>{verificationLabels[row.verification] || '待核验'}</Tag>
                  </Space>
                ) },
                { title: '最近登录 / 首次记录登录', width: 185, hidden: history, render: (_, row) => (
                  !row.customerId ? <Typography.Text type="secondary">未记录</Typography.Text> : <div>{row.lastLoginAt || '未记录'}<div><Typography.Text type="secondary">{row.firstLoginAt || '未记录'}</Typography.Text></div></div>
                ) },
                { title: '操作', width: 175, fixed: 'right', render: (_, row) => {
                  if (!row.customerId || (!row.isCourseAdmin && !row.canGrant)) {
                    return row.verification === 'pending'
                      ? <Button size="small" disabled={busy} onClick={() => explainVerification(row)}>设置前核验</Button>
                      : <Typography.Text type="secondary">{row.reason || '微信关联待核实'}</Typography.Text>;
                  }
                  return <Button size="small" danger={row.isCourseAdmin} disabled={busy} loading={checking === row.customerId} onClick={() => void review(row)}>
                    {row.isCourseAdmin ? '取消管理员' : '设为小程序管理员'}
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
            : '该微信可查看所有年级和班型的已发布课程，并下载允许下载的资料。权限持续有效，直到取消。确认设置？'} />
        </Space>}
      </Modal>
    </div>
  );
}
