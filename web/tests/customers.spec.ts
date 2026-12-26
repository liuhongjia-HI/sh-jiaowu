import { test, expect, type Page } from '@playwright/test';

async function setup(page: Page, role = 'super_admin') {
  const user = { userId: 'staff1', name: '李老师', roles: [role] };
  await page.addInitScript(user => {
    localStorage.setItem('starline_admin_token', 'test-token');
    localStorage.setItem('starline_admin_user', JSON.stringify(user));
  }, user);
  const row = {
    customerId: 'mp-12345678900123456789001234567890', nickname: '向阳', maskedPhone: '138****0123',
    students: [{ name: '李晨', grade: '四年级' }, { name: '李浩', grade: '七年级' }],
    firstLoginAt: '2026-09-01 09:12:34', lastLoginAt: '2026-12-12 12:34:56', verification: 'verified',
    isCourseAdmin: false, canGrant: true, reason: '', stateTag: 'initial', changedAt: '', changedBy: ''
  };
  const calls = { searches: 0, writes: 0, reads: 0, outcome: 'ok', source: '', keyword: '', row };
  await page.route('**/api/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    let data: unknown = [];
    if (path === '/api/auth/me') data = user;
    if (path === '/api/customers/search') {
      calls.searches++;
      expect(url.search).toBe('');
      expect(request.method()).toBe('POST');
      const body = request.postDataJSON();
      expect(body.pageSize).toBe(20);
      calls.source = body.source;
      calls.keyword = body.keyword;
      if (calls.outcome === 'refresh-error' && calls.writes) return route.fulfill({ status: 503 });
      const old = { ...row, customerId: '', students: [], nickname: '老客户', verification: 'pending', canGrant: false, isCourseAdmin: false };
      const registered = [row, { ...row, customerId: 'pending', students: [], verification: 'pending', nickname: '', canGrant: false, isCourseAdmin: false }];
      const items = body.source === 'history' ? [old] : body.source === 'all' ? [...registered, old] : registered;
      data = { items, total: items.length };
    }
    if (path === '/api/customers/' + row.customerId) {
      calls.reads++;
      data = row;
    }
    if (path === '/api/customers/' + row.customerId + '/course-admin') {
      calls.writes++;
      expect(request.method()).toBe('PUT');
      expect(request.headers()['x-operator-id']).toBe(user.userId);
      expect(request.headers()['x-operator-name']).toBe(encodeURIComponent(user.name));
      expect(request.postDataJSON()).toEqual({ isCourseAdmin: !row.isCourseAdmin, stateTag: row.stateTag });
      row.stateTag = 'log-' + calls.writes;
      row.changedAt = '2026-12-18 16:32:15';
      row.changedBy = user.name;
      if (calls.outcome === 'conflict') return route.fulfill({ status: 409 });
      row.isCourseAdmin = !row.isCourseAdmin;
      row.canGrant = false;
      row.verification = 'invalid';
      if (calls.outcome === 'lost') return route.abort();
      data = row;
    }
    return route.fulfill({ json: { code: 0, message: 'ok', data } });
  });
  await page.goto('/customers');
  return calls;
}

test('超级管理员通过客户编号、学生和脱敏手机号核对，异常绑定仍可取消', async ({ page }, testInfo) => {
  const calls = await setup(page);
  await expect(page.getByRole('link', { name: '客户管理' })).toBeVisible();
  await expect(page.getByText('未设置昵称')).toBeVisible();
  await page.getByPlaceholder(/手机号或尾四位/).fill('13800000123');
  await page.getByPlaceholder(/手机号或尾四位/).press('Enter');
  await expect.poll(() => calls.keyword).toBe('13800000123');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('list.png'), animations: 'disabled' });
  await page.getByRole('button', { name: /李晨.*共 2 人/ }).click();
  await expect(page.getByText('李浩 · 七年级')).toBeVisible();
  await page.getByText('未设置昵称').click();
  await page.getByRole('button', { name: '设为小程序管理员' }).click();
  const modal = page.getByRole('dialog');
  await expect(modal).toContainText(calls.row.customerId);
  await expect(modal).toContainText('李浩');
  await expect(modal).toContainText('138****0123');
  await expect(modal).toContainText('直到取消');
  await page.screenshot({ path: testInfo.outputPath('confirm.png'), animations: 'disabled' });
  await modal.getByRole('button', { name: '确认设置' }).click();
  await expect(page.getByText(/已保存。.*16:32:15/)).toBeVisible();
  await page.getByRole('button', { name: '取消管理员' }).click();
  await expect(modal).toContainText('不能收回');
  await modal.getByText('确认取消').click();
  await expect(page.getByText(/已保存。.*普通用户/)).toBeVisible();
  expect(calls.writes).toBe(2);
  await page.getByRole('tab', { name: '历史绑定' }).click();
  await expect(page.getByText('老客户')).toBeVisible();
  await expect(page.getByRole('button', { name: '设为小程序管理员' })).toHaveCount(0);
});

for (const [outcome, expected] of [
  ['conflict', /状态已变更.*16:32:15/], ['lost', /已重新查询当前身份.*小程序管理员/], ['refresh-error', /已保存，列表刷新失败/]
] as const) {
  test('保存后核对状态，不自动重复提交 ' + outcome, async ({ page }) => {
    const calls = await setup(page);
    calls.outcome = outcome;
    await page.getByRole('button', { name: '设为小程序管理员' }).click();
    await page.getByRole('button', { name: '确认设置' }).click();
    await expect(page.getByText(expected)).toBeVisible();
    expect(calls.writes).toBe(1);
    expect(calls.reads).toBe(outcome === 'refresh-error' ? 1 : 2);
  });
}

test('校区管理员不可见且直接进入被拒绝', async ({ page }) => {
  const calls = await setup(page, 'campus_admin');
  await expect(page.getByText('当前账号不能访问这个功能')).toBeVisible();
  await expect(page.getByRole('link', { name: '客户管理' })).toHaveCount(0);
  expect(calls.searches).toBe(0);
});

test('默认合并历史与已登录客户，浏览和查看核验指引都不授权', async ({ page }, testInfo) => {
  const calls = await setup(page);
  await expect(page.getByRole('tab', { name: '全部用户' })).toHaveAttribute('aria-selected', 'true');
  const old = page.getByRole('row').filter({ hasText: '老客户' });
  await expect(old).toContainText('未记录');
  await expect(page.getByText('向阳')).toBeVisible();
  expect(calls.source).toBe('all');
  const query = page.getByRole('button', { name: '查询' });
  await expect(query).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  const refresh = page.getByRole('button', { name: '刷新' });
  await expect(query).toHaveCSS('color', await refresh.evaluate(button => getComputedStyle(button).color));
  await page.screenshot({ path: testInfo.outputPath('all.png'), animations: 'disabled' });
  await old.getByRole('button', { name: '设置前核验' }).click();
  await expect(page.getByRole('dialog')).toContainText('Verify WeChat identity');
  await page.getByRole('dialog').getByRole('button', { name: '刷新列表' }).click();
  await expect.poll(() => calls.searches).toBeGreaterThan(1);
  expect(calls.reads + calls.writes).toBe(0);
  await page.getByRole('tab', { name: '已登录客户' }).click();
  await expect(old).toHaveCount(0);
  await page.getByPlaceholder(/手机号或尾四位/).fill('0123');
  await query.click();
  await expect.poll(() => calls.keyword).toBe('0123');
});
