import { test, expect, type Page } from '@playwright/test';

async function setup(page: Page, role = 'super_admin') {
  const user = { userId: 'staff1', name: '李老师', roles: [role] };
  await page.addInitScript(user => {
    localStorage.setItem('starline_admin_token', 'test-token');
    localStorage.setItem('starline_admin_user', JSON.stringify(user));
  }, user);
  const customer = { customerId: 'family1', nickname: '向阳', maskedPhone: '138****0123', courseCount: 1, lessonCount: 1,
    students: [{ id: 'a', name: '李晨', grade: '四年级' }, { id: 'b', name: '李浩', grade: '七年级' }] };
  const common = { semester: 'S1', phase: 'P1', grade: '四年级' };
  const courses = [
    { ...common, id: 'm', name: '数学精讲', subject: '数学', level: 'H', curriculum: [
      { id: 'unit', name: '运算' }, { id: 'one', name: '乘法', parentId: 'unit', retainedContent: true },
      { id: 'two', name: '乘法应用', parentId: 'one' }] },
    { ...common, id: 'c', name: '语文阅读', subject: '语文', level: 'S', curriculum: [{ id: 'two', name: '春天' }] }
  ];
  const sibling = { studentId: 'b', studentName: '李浩', courseId: 'd', courseName: '英语', lessonId: 'ten', lessonName: '阅读' };
  const detail = { ...common, customer, courses, selected: [sibling], version: 'v1', logs: [] as object[] };
  const calls = { customer, detail, conflict: false, writes: [] as unknown[], queries: [] as URLSearchParams[] };
  await page.route('**/api/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    let data: unknown = [];
    if (url.pathname === '/api/auth/me') data = user;
    if (url.pathname === '/api/customers/trial-search') {
      const params = new URLSearchParams(request.postDataJSON());
      calls.queries.push(params);
      const items = params.get('trial') && !customer.lessonCount ? [] : [customer];
      data = { items, total: items.length };
    }
    if (url.pathname === '/api/customers/family1/trial') {
      if (request.method() === 'PUT') {
        expect(request.headers()['x-operator-id']).toBe(user.userId);
        expect(request.headers()['x-operator-name']).toBe(encodeURIComponent(user.name));
        const body = request.postDataJSON();
        calls.writes.push(body);
        expect(body.version).toBe(detail.version);
        detail.version += 'x';
        if (calls.conflict) {
          calls.conflict = false;
          detail.selected.push({ ...sibling, studentId: 'a', studentName: '李晨', courseId: 'c', courseName: '语文阅读', lessonId: 'two', lessonName: '春天' });
          return route.fulfill({ status: 409, json: { message: '授权已变更' } });
        }
        detail.selected = body.clearAll ? [] : [...detail.selected.filter(s => s.studentId !== body.studentId), ...body.lessons.map((item: {courseId: string; lessonId: string}) => {
          const course = courses.find(c => c.id === item.courseId)!;
          return { ...item, studentId: body.studentId, studentName: '李晨', courseName: course.name, lessonName: course.curriculum.find(n => n.id === item.lessonId)!.name };
        })];
        customer.courseCount = new Set(detail.selected.map(s => s.courseId)).size;
        customer.lessonCount = detail.selected.length;
        detail.logs = [{ operatorName: user.name, createdAt: '2026-12-18 16:32:15', detail: '李晨新增数学精讲' }];
      }
      data = detail;
    }
    return route.fulfill({ json: { code: 0, message: 'ok', data } });
  });
  await page.goto('/customers');
  if (role === 'super_admin') await page.getByRole('tab', {name:'体验权限'}).click();
  return calls;
}

test('客户管理只向超级管理员展示体验授权', async ({ page }) => {
  const calls = await setup(page, 'teacher');
  await expect(page.getByText('当前账号不能访问这个功能')).toBeVisible();
  await expect(page.getByRole('link', { name: '客户管理' })).toHaveCount(0);
  expect(calls.queries).toHaveLength(0);
});

test('整门选择、跨搜索保留、只保存一名孩子、全家长清空和记录', async ({ page }, info) => {
  const calls = await setup(page);
  await expect(page.getByRole('link', { name: '客户管理' })).toBeVisible();
  await page.getByText('全部体验状态').click();
  await page.getByText('已开通体验', { exact: true }).click();
  await expect.poll(() => calls.queries.at(-1)?.get('trial')).toBe('active');
  await expect(page.locator('.ant-select-dropdown:visible')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('list.png') });
  await page.getByRole('button', { name: '体验权限' }).click();
  await page.getByRole('checkbox', { name: /整门课/ }).first().check();
  await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(3);
  await page.getByText('全部班型').click();
  await page.locator('.ant-select-item-option-content').filter({ hasText: /^S$/ }).click();
  await expect(page.getByRole('checkbox', { name: /乘法应用/ })).toHaveCount(0);
  await page.getByPlaceholder('搜索课程或章节').fill('春天');
  await page.getByRole('checkbox', { name: '春天' }).check();
  await page.screenshot({ path: info.outputPath('editor.png'), animations: 'disabled' });
  await page.getByRole('button', { name: '核对修改' }).click();
  const confirm = page.getByRole('dialog').last();
  await expect(confirm).toContainText('已下载的文件无法收回');
  await expect(confirm).toContainText('乘法应用');
  await expect(confirm).toContainText('春天');
  await expect(confirm).not.toContainText('李浩');
  await expect(confirm).toHaveCSS('opacity', '1');
  await expect(confirm).not.toHaveClass(/zoom/);
  await page.screenshot({ path: info.outputPath('confirm.png') });
  await confirm.getByRole('button', { name: '确认保存' }).click();
  await expect(page.getByText(/已保存.*3 门.*4 章/)).toBeVisible();
  expect(calls.writes[0]).toEqual({ version: 'v1', studentId: 'a', lessons: [
    { courseId: 'm', lessonId: 'one' }, { courseId: 'm', lessonId: 'two' }, { courseId: 'c', lessonId: 'two' }] });
  await page.locator('.ant-drawer-close').click();
  await page.getByRole('button', { name: '体验权限' }).click();
  await expect(page.getByRole('checkbox', { name: /乘法应用/ })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: '春天' })).toBeChecked();
  await page.getByRole('tab', { name: '变更记录' }).click();
  await expect(page.getByText('李晨新增数学精讲')).toBeVisible();
  await page.getByRole('tab', { name: '体验章节' }).click();
  await page.getByRole('button', { name: '清空该家长全部体验权限' }).click();
  await expect(confirm).toContainText('李浩');
  await expect(confirm).toContainText('李晨');
  await confirm.getByRole('button', { name: '确认全部清空' }).click();
  await expect(page.getByText(/已保存.*0 门.*0 章/)).toBeVisible();
  expect(calls.writes[1]).toMatchObject({ clearAll: true, version: 'v1x', lessons: [] });
});

test('并发变更后保留本次增量和其他人新开通的章节，重新核对再提交', async ({ page }) => {
  const calls = await setup(page);
  calls.conflict = true;
  await page.getByRole('button', { name: '体验权限' }).click();
  await page.getByRole('checkbox', { name: /乘法应用/ }).check();
  await page.getByRole('button', { name: '核对修改' }).click();
  await page.getByRole('button', { name: '确认保存' }).click();
  await page.getByRole('button', { name: '核对最新权限' }).click();
  await expect(page.getByRole('checkbox', { name: '春天' })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: /乘法应用/ })).toBeChecked();
  await page.getByRole('button', { name: '核对修改' }).click();
  await page.getByRole('button', { name: '确认保存' }).click();
  await expect(page.getByText(/已保存.*3 门.*3 章/)).toBeVisible();
  expect(calls.writes).toHaveLength(2);
});

test('解绑学生只能撤销，清空该学生不影响其他人', async ({ page }) => {
  const calls = await setup(page);
  calls.customer.students.pop();
  await page.getByRole('button', { name: '体验权限' }).click();
  await page.getByText(/李晨 · 四年级/).last().click();
  await page.getByText(/李浩 · 已解绑/).click();
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await page.getByRole('button', { name: /移.*除/ }).click();
  await page.getByRole('button', { name: '核对修改' }).click();
  const confirm = page.getByRole('dialog').last();
  await expect(confirm).toContainText('李浩');
  await expect(confirm).toContainText('阅读');
  await confirm.getByRole('button', { name: '确认保存' }).click();
  await expect(page.getByText(/已保存.*0 门.*0 章/)).toBeVisible();
  expect(calls.writes).toEqual([{ version: 'v1', studentId: 'b', lessons: [] }]);
});

test('真实接口保存、刷新回显和撤销', async ({ page }) => {
  test.skip(!process.env.STARLINE_REAL_TOKEN, '由 TestCustomerTrialRealBrowser 启动');
  await page.addInitScript(([token, user]) => {
    localStorage.setItem('starline_admin_token', token);
    localStorage.setItem('starline_admin_user', user);
  }, [process.env.STARLINE_REAL_TOKEN!, process.env.STARLINE_REAL_USER!]);
  await page.goto('/customers');
  await page.getByRole('tab', {name:'体验权限'}).click();
  const entry = page.getByRole('row').filter({ hasText: '体验学生' }).getByRole('button', { name: '体验权限' });
  await entry.click();
  await page.locator('.trial-catalog').getByText('清除筛选').click();
  await page.getByPlaceholder('搜索课程或章节').fill('联验数学');
  await page.getByRole('checkbox', { name: /整门课/ }).check();
  await page.getByRole('button', { name: '核对修改' }).click();
  await page.getByRole('button', { name: '确认保存' }).click();
  await expect(page.getByText(/已保存.*1 门.*1 章/)).toBeVisible();
  await page.reload();
  await page.getByRole('tab', { name: '体验权限' }).click();
  await entry.click();
  await expect(page.locator('.trial-line').filter({ hasText: '联验数学' })).toBeVisible();
  await page.getByRole('button', { name: '清空该家长全部体验权限' }).click();
  await page.getByRole('button', { name: '确认全部清空' }).click();
  await expect(page.getByText(/已保存.*0 门.*0 章/)).toBeVisible();
});
