import { expect, test } from '@playwright/test';

test('开通概览组合筛选及个人摘要', async ({ page }) => {
  const scopes = [
    { grade: '四年级', subject: 'English', level: 'S' },
    { grade: '四年级', subject: 'English', level: 'A' },
    { grade: '五年级', subject: 'Mathematics', level: '' }
  ];
  const students = [
    { id: 'one', name: '学生甲', activeOpenings: scopes },
    { id: 'two', name: '学生乙', activeOpenings: [scopes[0]] },
    { id: 'three', name: '学生丙', activeOpenings: [] }
  ].map((student) => ({
    grade: '六年级', phone: '13800000000', accountStatus: '正常',
    learningStatus: '未开始', openedPackages: ['历史套餐'], openedPackageRefs: [],
    followUpStatus: '', bindStatus: '待绑定', streakDays: 0, badgeCount: 0, ...student
  }));
  await page.addInitScript(() => localStorage.setItem('starline_admin_token', 'test-token'));
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    let data: unknown = [];
    if (url.pathname.endsWith('/auth/me')) {
      data = { userId: 'test', name: '测试管理员', roles: ['super_admin'], campusId: 'test' };
    } else if (url.pathname.endsWith('/students')) {
      const state = url.searchParams.get('packageState');
      data = students.filter((student) => !state || (state === '已开通' ? student.activeOpenings.length > 0 : student.activeOpenings.length === 0));
    } else if (url.pathname.endsWith('/default')) { data = {}; }
    await route.fulfill({ json: { code: 0, message: 'ok', data } });
  });
  await page.goto('/students');
  await expect(page.getByText('学生甲', { exact: true })).toBeVisible();
  await expect(page.getByText('暂无有效开通', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '展开全部 3 项' }).click();
  await expect(page.getByText('五年级 · Mathematics · 未设置班型', { exact: true })).toBeVisible();
  await expect(page.getByText('当前开通分布', { exact: true })).toBeVisible();
  await expect(page.getByText('全部可见学生 · 2 个年级 · 2 门科目')).toBeVisible();
  const overview = page.locator('.opening-overview');
  const allCell = overview.getByRole('button', { name: '四年级 English 全部班型 2人', exact: true });
  await expect(allCell).toBeVisible();
  await expect(allCell).toContainText('A 1');
  await expect(allCell).toContainText('S 2');
  await allCell.click();
  await expect(page.getByText('学生乙', { exact: true })).toBeVisible();
  await expect(page.getByText('学生丙', { exact: true })).toHaveCount(0);
  await expect(allCell).toHaveAttribute('aria-pressed', 'true');
  await overview.getByRole('button', { name: 'A班', exact: true }).click();
  await expect(overview.getByRole('button', { name: '四年级 English A班 1人', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('学生甲', { exact: true })).toBeVisible();
  await expect(page.getByText('学生乙', { exact: true })).toHaveCount(0);
  await expect(page.getByText('学生丙', { exact: true })).toHaveCount(0);
  await expect(page.getByText('全部可见学生 · 2 个年级 · 2 门科目')).toBeVisible();
  await overview.getByRole('button', { name: '未设置班型', exact: true }).click();
  await expect(page.getByText('学生甲', { exact: true })).toHaveCount(0);
  await overview.getByRole('button', { name: '五年级 Mathematics 未设置班型 1人', exact: true }).click();
  await expect(page.getByText('学生甲', { exact: true })).toBeVisible();
  await overview.getByRole('button', { name: '查看明细', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '1 人 · 查看学生' }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: '查看全部学生', exact: true }).click();
  await expect(page.getByText('学生乙', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '筛选已开通课程的学生' }).click();
  await expect(page.getByText('学生丙', { exact: true })).toHaveCount(0);
  await page.getByText('表格', { exact: true }).click();
  await expect(page.getByRole('columnheader', { name: '当前已开通', exact: true })).toBeVisible();
  await expect(page.getByText('学生甲', { exact: true })).toBeVisible();
});

test('开通分布空数据与加载失败', async ({ page }) => {
  let failed = true;
  let studentCalls = 0;
  await page.addInitScript(() => localStorage.setItem('starline_admin_token', 'test-token'));
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/students') && ++studentCalls > 1 && failed) { await route.fulfill({ status: 500, json: { message: 'test failure' } }); return; }
    await route.fulfill({ json: { code: 0, message: 'ok', data: path.endsWith('/auth/me') ? { userId: 'test', name: '测试', roles: ['super_admin'] } : [] } });
  });
  await page.goto('/students');
  await expect(page.getByText('开通分布加载失败', { exact: true })).toBeVisible({ timeout: 20000 });
  failed = false;
  await page.locator('.opening-overview').getByRole('button', { name: /重\s*试/ }).click();
  await expect(page.getByText('暂无当前有效开通', { exact: true })).toBeVisible();
});

test('四年级五科矩阵在桌面紧凑展示，窄屏可横向查看', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const grades = ['四年级', '五年级', '六年级', '七年级'];
  const subjects = ['English', 'Mathematics', 'Science', 'History', 'Geography'];
  const students = Array.from({ length: 8 }, (_, i) => ({ id: String(i), name: `示例学生 ${i + 1}`, grade: '四年级', phone: '', accountStatus: '正常', learningStatus: '未开始', activeOpenings: grades.flatMap((grade, g) => subjects.flatMap((subject, s) => i < (g + s) % 8 + 1 ? [{ grade, subject, level: g === 3 ? 'H' : i % 2 ? 'S' : 'A' }] : [])), openedPackages: [], openedPackageRefs: [], streakDays: 0, badgeCount: 0 }));
  await page.addInitScript(() => localStorage.setItem('starline_admin_token', 'test-token'));
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    await route.fulfill({ json: { code: 0, message: 'ok', data: path.endsWith('/auth/me') ? { userId: 'test', name: '测试', roles: ['super_admin'] } : path.endsWith('/students') ? students : [] } });
  });
  await page.goto('/students');
  const overview = page.locator('.opening-overview');
  await expect(overview.locator('tbody tr')).toHaveCount(4);
  await expect(overview.locator('thead th')).toHaveCount(6);
  await overview.screenshot({ path: '/tmp/starline-opening-matrix-desktop.png' });
  expect((await overview.boundingBox())!.height).toBeLessThan(460);
  await page.setViewportSize({ width: 390, height: 844 });
  const scroll = overview.locator('.opening-matrix-scroll');
  expect(await scroll.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
  await scroll.evaluate(el => { el.scrollLeft = el.scrollWidth; });
  await expect(overview.getByRole('button', { name: '七年级 Geography 全部班型 8人', exact: true })).toBeVisible();
});

test('默认展示当前 Term，开通本期时保留隐藏的旧权限且不提交改期', async ({ page }, testInfo) => {
  const student = { id: 'semester-student', name: '学期检查学生', grade: '四年级', phone: '', accountStatus: '正常', learningStatus: '未开始', activeOpenings: [], openedPackages: [], openedPackageRefs: [], streakDays: 0, badgeCount: 0 };
  // 名称刻意不带期次，验证分组使用课程范围的结构化字段。
  const spaces = [
    { id: 'second', name: '英语下阶段', semester: 'S2', subject: 'English' },
    { id: 'first', name: '英语上阶段', semester: 'S1', subject: 'English' },
    { id: 'fourth-term', name: '英语期末阶段', semester: 'S2', phase: 'Q2', subject: 'English' },
    { id: 'second-term', name: '英语进阶阶段', semester: 'S1', phase: 'Q2', subject: 'English' },
    { id: 'locked', name: '数学套餐范围', semester: 'S1', subject: 'Mathematics' },
    { id: 'custom', name: '暑期英语', semester: '暑期', phase: '', subject: 'English' },
    { id: 'missing-phase', name: '未设置阶段的英语', semester: 'S1', phase: '', subject: 'English' }
  ].map(space => ({ grade: '四年级', phase: 'Q1', level: 'S', status: '启用', ...space }));
  const matrix = [...spaces, { id: 'missing', name: '历史英语范围', subject: 'English' }].map(space => ({
    learningSpaceId: space.id, name: space.name, subject: space.subject, subjectId: space.subject, subjectSortOrder: space.subject === 'English' ? 1 : 2,
    content: ['course', 'handout', 'question', 'download'].map(contentTypeCode => ({
      contentTypeCode,
      opened: space.id === 'locked' || (space.id === 'first' && contentTypeCode === 'question'),
      packageOpened: space.id === 'locked',
      directOpened: space.id === 'first' && contentTypeCode === 'question',
      packageNames: space.id === 'locked' ? ['数学套餐'] : [],
      packageGrants: [],
      items: []
    }))
  }));
  const oldGrant = {
    packageId: 'old-direct', studentId: student.id, isDirect: true, learningSpaceIds: ['first'],
    permissionState: '生效中', contentTypes: ['题'], startsAt: '2026-09-02', effectiveUntil: '2027-01-04'
  };
  let currentTerm: { semester: string; phase: string } | undefined = { semester: 'S1', phase: 'Q2' };
  const defaults = { startsAt: '2026-11-17', endsAt: '2027-01-15' };
  let saved: unknown;
  await page.addInitScript(() => localStorage.setItem('starline_admin_token', 'test-token'));
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    let data: unknown = [];
    if (path.endsWith('/auth/me')) data = { userId: 'test', name: '测试管理员', roles: ['super_admin'] };
    else if (path.endsWith('/grants/direct') && route.request().method() === 'PUT') {
      saved = route.request().postDataJSON(); data = { studentName: student.name };
    } else if (path.endsWith('/grants/direct/default')) data = { ...defaults, currentTerm };
    else if (path.endsWith('/students/semester-student')) data = { student, grants: [oldGrant], openingMatrix: matrix, permissions: {}, learningRecords: [], notices: [], logs: [] };
    else if (path.endsWith('/students')) data = [student];
    else if (path.endsWith('/learning-spaces')) data = spaces;
    await route.fulfill({ json: { code: 0, message: 'ok', data } });
  });
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto('/students');
  await page.getByRole('button', { name: '课程开通', exact: true }).click();
  const drawer = page.getByRole('dialog');
  const chooseTerm = async (name: string) => {
    await drawer.getByLabel('选择学期').click();
    await page.getByRole('menuitem', { name, exact: true }).click();
  };
  const first = drawer.getByRole('region', { name: 'Term 1 · S1 Q1', exact: true });
  const current = drawer.getByRole('region', { name: 'Term 2 · S1 Q2', exact: true });
  const subjectFilters = drawer.getByRole('group', { name: '科目筛选' });
  await expect(current).toContainText('当前 Term');
  await expect(current).toContainText('英语进阶阶段');
  await expect(current.getByRole('checkbox', { name: '课程学习' })).toBeInViewport();
  await expect(first.getByRole('checkbox', { name: '课程学习' }).first()).not.toBeVisible();

  await chooseTerm('Term 1 · S1 Q1');
  await expect(first).toContainText('英语上阶段');
  await expect(first.locator('.ant-card').filter({ hasText: '英语上阶段' }).getByRole('checkbox', { name: '习题练习' })).toBeChecked();
  const locked = first.locator('.ant-card').filter({ hasText: '数学套餐范围' });
  await expect(locked.getByRole('checkbox', { name: '课程学习' })).toBeDisabled();
  await expect(locked.getByRole('checkbox', { name: '课程学习' })).toBeChecked();
  await chooseTerm('Term 3 · S2 Q1');
  await expect(drawer.getByRole('region', { name: 'Term 3 · S2 Q1', exact: true })).toContainText('英语下阶段');
  await chooseTerm('Term 4 · S2 Q2');
  await expect(drawer.getByRole('region', { name: 'Term 4 · S2 Q2', exact: true })).toContainText('英语期末阶段');
  await chooseTerm('暑期 · 未设置阶段');
  await expect(drawer.getByRole('region', { name: '暑期 · 未设置阶段', exact: true })).toContainText('暑期英语');
  await chooseTerm('S1 第一学期 · 未设置阶段');
  await expect(drawer.getByRole('region', { name: 'S1 第一学期 · 未设置阶段', exact: true })).toContainText('未设置阶段的英语');
  await chooseTerm('未设置学期');
  await expect(drawer.getByRole('region', { name: '未设置学期', exact: true })).toContainText('历史英语范围');

  await chooseTerm('Term 2 · S1 Q2');
  await subjectFilters.getByRole('button', { name: /English/ }).click();
  const currentCourse = current.getByRole('checkbox', { name: '课程学习' });
  await currentCourse.check();
  await expect(current.getByRole('checkbox', { name: '讲义查看' })).toBeChecked();
  await subjectFilters.getByRole('button', { name: /Mathematics/ }).click();
  await expect(currentCourse).not.toBeVisible();
  await subjectFilters.getByRole('button', { name: /English/ }).click();
  await expect(currentCourse).toBeChecked();

  const endingDate = drawer.getByLabel('结束日期');
  await endingDate.fill('2027-02-02');
  await endingDate.fill(defaults.endsAt);
  const summary = drawer.locator('.student-opening-actions');
  await expect(summary).toContainText('Term 2');
  await expect(summary).toContainText('英语进阶阶段');
  await page.mouse.move(0, 0);
  await page.screenshot({ path: testInfo.outputPath('current-term-opening-desktop.png'), animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await current.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  currentTerm = { semester: 'S2', phase: 'Q1' };
  await drawer.getByRole('button', { name: /保存变更/ }).click();
  const calendarChange = page.getByRole('dialog', { name: '校历或默认有效期已更新' });
  await expect(calendarChange).toContainText('Term 3');
  await calendarChange.getByRole('button', { name: '返回核对' }).click();
  expect(saved).toBeUndefined();
  await expect(currentCourse).toBeChecked();
  currentTerm = { semester: 'S1', phase: 'Q2' };
  await drawer.getByRole('button', { name: /保存变更/ }).click();
  await expect.poll(() => saved).toEqual({ studentId: student.id, revokeDirectLearningSpaceIds: [], selections: [
    { learningSpaceId: 'first', contentTypeCodes: ['question'] },
    { learningSpaceId: 'second-term', contentTypeCodes: ['course', 'handout', 'question', 'download'] }
  ] });

  currentTerm = undefined;
  await page.reload();
  await page.getByRole('button', { name: '课程开通', exact: true }).click();
  await expect(drawer.getByLabel('选择学期')).toBeVisible();
  await expect(currentCourse).not.toBeVisible();
  await expect(first.getByRole('checkbox', { name: '课程学习' }).first()).not.toBeVisible();
  await chooseTerm('Term 1 · S1 Q1');
  await expect(first.locator('.ant-card').filter({ hasText: '英语上阶段' }).getByRole('checkbox', { name: '习题练习' })).toBeChecked();
});

test('课程开通失败后说明原因并保留勾选，可重试保存', async ({ page }, testInfo) => {
  const student = { id: 'retry-student', name: '测试学生', grade: '四年级', phone: '', accountStatus: '正常', learningStatus: '未开始', activeOpenings: [], openedPackages: [], openedPackageRefs: [], streakDays: 0, badgeCount: 0 };
  const space = { id: 'science', name: '四年级科学 S1Q2', grade: '四年级', subject: 'Science', semester: 'S1', phase: 'Q2', level: 'S', status: '启用' };
  let defaultsCalls = 0;
  let writes = 0;
  let saved = false;
  let failReadback = false;
  await page.addInitScript(() => localStorage.setItem('starline_admin_token', 'test-token'));
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    let data: unknown = [];
    if (path.endsWith('/auth/me')) data = { userId: 'test', name: '管理员', roles: ['super_admin'] };
    else if (path.endsWith('/grants/direct/default')) {
      defaultsCalls++;
      if (defaultsCalls === 2) {
        await route.fulfill({ status: 503, json: { code: 1, message: '校历暂不可用' } });
        return;
      }
      data = { startsAt: '2026-12-02', endsAt: '2027-01-14', currentTerm: { semester: 'S1', phase: 'Q2' } };
    } else if (path.endsWith('/grants/direct') && route.request().method() === 'PUT') {
      writes++;
      if (writes === 1) {
        await route.fulfill({ status: 400, json: { code: 1, message: '课程范围暂不可用' } });
        return;
      }
      saved = true;
      failReadback = true;
      data = { studentName: student.name };
    } else if (path.endsWith('/students/retry-student')) {
      if (failReadback) {
        await route.fulfill({ status: 503, json: { code: 1, message: '详情暂不可用' } });
        return;
      }
      data = {
        student, grants: saved ? [{ isDirect: true, permissionState: '生效中', learningSpaceIds: ['science'], contentTypes: ['课程', '讲义', '题', '下载'], packageId: 'direct', packageName: '单独开通' }] : [],
        openingMatrix: [{ learningSpaceId: 'science', name: space.name, subject: 'Science', subjectId: 'science', subjectSortOrder: 1, content: ['course', 'handout', 'question', 'download'].map(contentTypeCode => ({ contentTypeCode, opened: saved, directOpened: saved, packageOpened: false, packageNames: [], packageGrants: [], items: [] })) }], permissions: {}, learningRecords: [], notices: [], logs: []
      };
    } else if (path.endsWith('/students')) data = [student];
    else if (path.endsWith('/learning-spaces')) data = [space];
    await route.fulfill({ json: { code: 0, message: 'ok', data } });
  });
  await page.goto('/students');
  await page.getByRole('button', { name: '课程开通', exact: true }).click();
  const drawer = page.getByRole('dialog');
  const save = drawer.getByRole('button', { name: '保存变更' });
  const course = drawer.getByRole('checkbox', { name: '课程学习' });
  await expect(save).toBeDisabled();
  await expect(drawer.getByText('勾选或取消课程范围的开通权限后即可保存。')).toBeVisible();
  await course.check();
  await drawer.getByLabel('结束日期').fill('2026-11-30');
  await expect(drawer.getByText('结束日期不能早于开通日期，请调整日期。')).toBeVisible();
  await expect(save).toBeDisabled();
  await drawer.getByLabel('结束日期').fill('2027-01-14');
  await save.click();
  await expect(drawer.getByRole('alert').filter({ hasText: '校历暂不可用' })).toBeVisible();
  await expect(course).toBeChecked();
  await save.click();
  await expect(drawer.getByRole('alert').filter({ hasText: '课程范围暂不可用' })).toBeVisible();
  await drawer.screenshot({ path: testInfo.outputPath('opening-save-error.png'), animations: 'disabled' });
  await expect(course).toBeChecked();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(course).toBeChecked();
  await expect(save).toBeEnabled();
  await save.click();
  await expect.poll(() => writes).toBe(2);
  await expect(drawer.getByText(/提交已成功，但刷新开通结果失败/)).toBeVisible({ timeout: 15000 });
  await expect(course).toBeDisabled();
  await expect(save).toBeDisabled();
  await drawer.locator('.ant-drawer-close').click();
  await expect(page.getByRole('dialog', { name: '课程开通变更尚未保存' })).toHaveCount(0);
  failReadback = false;
  await page.getByRole('button', { name: '课程开通', exact: true }).click();
  await expect(course).toBeChecked();
  await expect(drawer.getByText(/提交已成功，但刷新开通结果失败/)).toHaveCount(0);
});
