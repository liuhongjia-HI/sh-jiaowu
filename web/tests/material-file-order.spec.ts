import { test, expect, type Page } from '@playwright/test';
import { parseMaterialLessonNumber } from '../src/pages/resources/materialDisplayOrder';

const course = { id: 'c1', name: '五年级英语', grade: '五年级', subject: 'English', semester: 'S1', phase: 'Q1', learningSpaceId: 'e1', status: '启用', curriculum: [{ id: 'l1', name: '第一课', type: 'lesson', sortOrder: 1 }, { id: 'l2', name: '第二课', type: 'lesson', sortOrder: 2 }] };
const initial = [
  { id: 'm1', fileName: '阅读讲义.pdf', lessonId: 'l1', tagCode: 'HD', createdAt: '2026-11-01 09:12:30' },
  { id: 'm2', fileName: '课后练习.pdf', lessonId: 'l1', tagCode: 'HW', createdAt: '2026-11-02 10:20:40' },
  { id: 'm3', fileName: '空白讲义.pdf', lessonId: 'l1', tagCode: 'Blank', createdAt: '' },
  { id: 'm4', fileName: '第二课讲义.pdf', lessonId: 'l2', tagCode: 'HD', createdAt: '2026-11-03 11:30:50' }
].map((item, index) => ({ ...item, title: item.fileName, courseId: 'c1', course: course.name, learningSpaceId: 'e1', sortOrder: index + 1, status: '启用', publishStatus: '已发布', previewStatus: '可预览' }));

async function setup(page: Page, fail = false, readonly = false, fixture = initial, syncLessonId = '') {
  let materials = fixture.map(item => ({ ...item, fileId: item.id }));
  const writes: { courseId: string; lessonId?: string; materialIds: string[] }[] = [];
  const syncRequests: { materialIds: string[] }[] = [];
  const target = { ...course, id: 'c2', name: '平行班课程', learningSpaceId: 'e2' };
  const user = { userId: 'user-super', name: '管理员', roles: [readonly ? 'teacher' : 'super_admin'], canUploadHandout: !readonly };
  await page.addInitScript(user => { localStorage.setItem('starline_admin_token', 'local-order-fixture'); localStorage.setItem('starline_admin_user', JSON.stringify(user)); }, user);
  await page.route('**/api/**', async route => {
    const req = route.request(); const url = new URL(req.url()); const path = url.pathname.replace('/api', ''); let data: unknown = [];
    if (path === '/auth/me') data = user;
    if (path === '/courses') data = [course, target];
    if (path === '/learning-spaces') data = [course, target].map(item => ({ id: item.learningSpaceId, name: item.name, grade: item.grade, subject: item.subject, semester: item.semester, phase: item.phase, status: item.status }));
    if (path === '/materials') data = materials.filter(item => !url.searchParams.get('keyword') || item.fileName.includes(url.searchParams.get('keyword')!)).sort((a, b) => a.sortOrder - b.sortOrder);
    if (path === '/materials/reorder') {
      const body = req.postDataJSON(); writes.push(body);
      if (fail) return route.fulfill({ status: 400, json: { code: 400, message: '排序保存失败，请刷新后重试。' } });
      if (body.lessonId) {
        const positions = materials.filter(item => item.courseId === body.courseId && item.lessonId === body.lessonId).map(item => item.sortOrder).sort((a, b) => a - b);
        materials = materials.map(item => item.courseId === body.courseId && item.lessonId === body.lessonId ? { ...item, sortOrder: positions[body.materialIds.indexOf(item.id)], customOrder: true } : item);
      } else materials = materials.map(item => ({ ...item, sortOrder: body.materialIds.indexOf(item.id) + 1 }));
      data = { reordered: true };
    }
    if (path === '/materials/sync-preview') {
      syncRequests.push(req.postDataJSON());
      data = { snapshot: 'test-preview', targets: [] };
    }
    if (path === '/materials/sync') {
      syncRequests.push(req.postDataJSON());
      data = { targets: [{ courseId: target.id, created: fixture.length }] };
    }
    await route.fulfill({ json: { code: 0, message: 'ok', data } });
  });
  await page.goto('/content?tab=materials&courseId=c1' + (syncLessonId ? '&syncLessonId=' + syncLessonId : ''));
  await expect(page.locator('.lesson-pack-file-name')).toHaveCount(fixture.length);
  if (!syncLessonId) await page.getByRole('button', { name: '全部展开', exact: true }).click();
  return { writes, syncRequests, append: (item: typeof initial[number]) => { materials.push({ ...item, fileId: item.id }); } };
}
async function drag(page: Page, source: string, target: string) {
  const transfer = await page.evaluateHandle(() => new DataTransfer());
  await page.getByRole('button', { name: `调整文件顺序：${source}`, exact: true }).dispatchEvent('dragstart', { dataTransfer: transfer });
  await page.locator('.lesson-pack-file').filter({ hasText: target }).dispatchEvent('drop', { dataTransfer: transfer });
}

test('default lesson file order is HD, Blank, HW until an editor saves an order', async ({ page }, testInfo) => {
  const tagCodes = ['Blank', 'HD', 'HW', 'Exam'];
  const fixture = tagCodes.map((tagCode, index) => {
    const fileName = `${tagCode}_G6S1Q2_His_S&S+_3.2_Early Egypt_26-27.pdf`;
    return { ...initial[0], id: `egypt-${index}`, tagCode, fileName, title: fileName, sortOrder: index + 1 };
  });
  const { writes } = await setup(page, false, false, fixture);
  const files = page.locator('.lesson-pack-file-tag');
  await page.locator('.lesson-pack').screenshot({ path: testInfo.outputPath('lesson-files.png') });
  await expect(files).toHaveText(['HD', 'Blank', 'HW', 'Exam']);
  await page.getByText('按文件名', { exact: true }).click();
  await expect(files).toHaveText(['Blank', 'Exam', 'HD', 'HW']);
  await page.getByText('已保存顺序', { exact: true }).click();
  await expect(files).toHaveText(tagCodes);
  expect(writes).toHaveLength(0);

  await page.getByText('默认顺序', { exact: true }).click();
  await page.getByRole('button', { name: `调整文件顺序：${fixture[2].fileName}`, exact: true }).press('ArrowUp');
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toEqual({ courseId: 'c1', lessonId: 'l1', materialIds: ['egypt-1', 'egypt-2', 'egypt-0', 'egypt-3'] });
  await page.reload();
  await page.getByRole('button', { name: '全部展开', exact: true }).click();
  await expect(files).toHaveText(['HD', 'HW', 'Blank', 'Exam']);
});

test('file timestamps and cross-tag order survive reload; pack drag still works', async ({ page }) => {
  const { writes } = await setup(page);
  await page.getByText('已保存顺序', { exact: true }).click();
  for (const item of initial) await expect(page.locator('.lesson-pack-file').filter({ hasText: item.fileName })).toContainText(`上传时间：${item.createdAt || '—'}`);
  await page.getByRole('button', { name: '调整文件顺序：空白讲义.pdf', exact: true }).dragTo(page.locator('.lesson-pack-file').filter({ hasText: '阅读讲义.pdf' }));
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toEqual({ courseId: 'c1', lessonId: 'l1', materialIds: ['m3', 'm1', 'm2'] });
  await page.reload();
  await page.getByRole('button', { name: '全部展开', exact: true }).click();
  await expect(page.locator('.lesson-pack-file-name')).toHaveText(['空白讲义.pdf', '阅读讲义.pdf', '课后练习.pdf', '第二课讲义.pdf']);
  await page.screenshot({ path: '/tmp/starline-material-file-order.png', fullPage: true });
  const packs = page.locator('.material-pack-table .ant-table-tbody > tr');
  const transfer = await page.evaluateHandle(() => new DataTransfer());
  await packs.nth(1).getByTitle('拖动调整同一课程内课节顺序', { exact: true }).dispatchEvent('dragstart', { dataTransfer: transfer });
  await packs.nth(0).dispatchEvent('drop', { dataTransfer: transfer });
  await expect.poll(() => writes.length).toBe(2);
  expect(writes[1].materialIds).toEqual(['m4', 'm3', 'm1', 'm2']);
});

test('cross-lesson drop is rejected; filtered sorting preserves hidden files', async ({ page }) => {
  const { writes } = await setup(page);
  await page.getByText('已保存顺序', { exact: true }).click();
  await drag(page, '阅读讲义.pdf', '第二课讲义.pdf');
  await expect(page.getByText('文件只能在同一课节内调整顺序。')).toBeVisible();
  expect(writes).toHaveLength(0);
  await page.getByPlaceholder('搜索课节或文件名', { exact: true }).fill('讲义');
  await expect(page.locator('.lesson-pack-file-name')).toHaveCount(3);
  await drag(page, '空白讲义.pdf', '阅读讲义.pdf');
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0].materialIds).toEqual(['m3', 'm2', 'm1']);
});

test('failed saves preserve display order; keyboard can move files', async ({ page }) => {
  const { writes } = await setup(page, true);
  await page.getByText('已保存顺序', { exact: true }).click();
  await page.getByRole('button', { name: '调整文件顺序：阅读讲义.pdf', exact: true }).press('ArrowDown');
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0].materialIds).toEqual(['m2', 'm1', 'm3']);
  await expect(page.getByText('排序保存失败，请刷新后重试。')).toBeVisible();
  await expect(page.locator('.lesson-pack-file-name')).toHaveText(initial.map(item => item.fileName));
});

test('view-only teachers see timestamps without reorder controls', async ({ page }) => {
  await setup(page, false, true);
  await expect(page.getByRole('button', { name: /调整文件顺序：/ })).toHaveCount(0);
  await expect(page.locator('.lesson-pack-file').filter({ hasText: '阅读讲义.pdf' }).locator('.lesson-pack-file-uploaded')).toHaveText('上传时间：2026-11-01 09:12:30');
});

const numbered = [
  'HW_G7S1Q2_His_H_9.3 The Daily Life of Romans_26-27.pdf',
  'Review_G7S1Q1_Math_S+_Ch4 Review Test_26-27.pdf',
  'HD_G7S1Q2_His_9.1 The Roman Republic.pdf',
  'HW_G7S1Q2_His_H_9.10 Review_26-27.pdf',
  'Blank_G7S1Q2_His_9.3 The Daily Life of Romans.pdf',
  'HW_G7S1Q2_His_H_9.2 Rome Becomes an Empire_26-27.pdf'
].map((fileName, index) => ({ ...initial[0], id: 'n' + index, fileName, title: 'Unit 9', sortOrder: index + 1 }));

test('only recognized filename positions are used as lesson numbers', () => {
  const dotted = (file: string, parts: number[]) => expect(parseMaterialLessonNumber(file)).toEqual({ family: 'dotted', parts });
  dotted('[MAP Quiz] 2.1 North America.pdf', [2, 1]);
  dotted('HW_ 1.1.1 The Five Themes of Geography.pdf', [1, 1, 1]);
  dotted('HD_G6S1Q1_His_S+_2.7_Persian Empire.pdf', [2, 7]);
  dotted('HD_G6S1Q1 Sci 1.4 Evolution and Classification.pdf', [1, 4]);
  dotted('Blank_2026-2027_G5S1Q1_Geo S&S+_9.1.2 A Long Coastline.pdf', [9, 1, 2]);
  dotted('HW_G4S1Q1 Sci_S_Unit 2 Energy_2.5 Nuclear Energy.pdf', [2, 5]);
  dotted('HW_G6S1Q2_His_S&S+_Topic 3.1 Introducing Ancient Egypt and Kush_26-27.pdf', [3, 1]);
  dotted('HD_G6S1Q2_His_S&S+_Topic3_Lesson01_26-27.pdf', [3, 1]);
  expect(parseMaterialLessonNumber('HD_G4S1Q2_L1_Heat Transfer.pdf')).toEqual({ family: 'lesson', parts: [1] });
  expect(parseMaterialLessonNumber('Blank_G5S1Q2_Geo_S&S+_Ch7_1.1_PhysicalPoliticalGeography_SouthAmerica_26-27.pdf')).toBeNull();
  expect(parseMaterialLessonNumber('HW_G5S1Q2_H_Eng_Extra_Reading_2_The_Gift_of_the_Magi_26-27.pdf')).toBeNull();
  expect(parseMaterialLessonNumber('Review_G6S1Q1_Math_S_Unit 4 Final Practice_26-27.pdf')).toBeNull();
  expect(parseMaterialLessonNumber('HW_G4S1Q1 Sci_S_Unit 2 Energy_3.5 Nuclear Energy.pdf')).toBeNull();
});

test('automatic numbering keeps unnumbered slots and stable ties without saving', async ({ page }) => {
  const { writes, append } = await setup(page, false, false, numbered.slice(0, -1));
  await page.getByText('按编号', { exact: true }).click();
  const files = page.locator('.lesson-pack-file-name');
  const names = (indices: number[]) => indices.map(index => numbered[index].fileName);
  await expect(files).toHaveText(names([2, 1, 0, 4, 3]));
  await expect(page.getByRole('button', { name: /调整文件顺序：/ })).toHaveCount(0);
  append(numbered[5]);
  await page.getByRole('button', { name: '刷新', exact: true }).click();
  await expect(files).toHaveText(names([2, 1, 5, 0, 4, 3]));
  await page.getByPlaceholder('搜索课节或文件名', { exact: true }).fill('26-27');
  await expect(files).toHaveText(names([1, 5, 0, 3]));
  await page.getByPlaceholder('搜索课节或文件名', { exact: true }).fill('');
  await expect(files).toHaveText(names([2, 1, 5, 0, 4, 3]));
  await page.getByText('已保存顺序', { exact: true }).click();
  await expect(files).toHaveText(names([0, 1, 2, 3, 4, 5]));
  await page.getByText('按编号', { exact: true }).click();
  await expect(files).toHaveText(names([2, 1, 5, 0, 4, 3]));
  await page.screenshot({ path: '/tmp/starline-material-number-order.png', fullPage: true });
  expect(writes).toHaveLength(0);
});

test('cross-class sync reads saved order while the admin list is automatically sorted', async ({ page }) => {
  const { writes, syncRequests } = await setup(page, false, false, numbered, 'l1');
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('checkbox', { name: /平行班课程/ }).check();
  await dialog.getByRole('button', { name: '检查同步内容' }).click();
  await expect.poll(() => syncRequests.length).toBe(1);
  expect(syncRequests[0]).toMatchObject({ materialIds: numbered.map(item => item.id) });
  await dialog.getByRole('button', { name: '确认同步到 1 门课程' }).click();
  await expect.poll(() => syncRequests.length).toBe(2);
  expect(syncRequests[1]).toMatchObject({ materialIds: numbered.map(item => item.id), snapshot: 'test-preview' });
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: '全部展开', exact: true }).click();
  await page.getByText('按编号', { exact: true }).click();
  await expect(page.locator('.lesson-pack-file-name')).toHaveText([2, 1, 5, 0, 4, 3].map(index => numbered[index].fileName));
  expect(writes).toHaveLength(0);
});

test('natural filename order supports custom order and preview across reload', async ({ page }) => {
  const fixture = ['W13 Review.pdf', 'W9-10 Review.pdf', 'W2 Review.pdf'].map((fileName, index) => ({ ...initial[0], id: `w${index}`, fileName, title: fileName, sortOrder: index + 1 }));
  const { writes } = await setup(page, false, false, fixture);
  const files = page.locator('.lesson-pack-file-name');
  await expect(files).toHaveText(['W2 Review.pdf', 'W9-10 Review.pdf', 'W13 Review.pdf']);
  await page.getByRole('button', { name: '调整文件顺序：W13 Review.pdf', exact: true }).dragTo(page.locator('.lesson-pack-file').filter({ hasText: 'W2 Review.pdf' }));
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toEqual({ courseId: 'c1', lessonId: 'l1', materialIds: ['w0', 'w2', 'w1'] });
  await expect(page.getByText('自定义顺序', { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: '全部展开', exact: true }).click();
  await expect(files).toHaveText(['W13 Review.pdf', 'W2 Review.pdf', 'W9-10 Review.pdf']);
  await page.screenshot({ path: '/tmp/starline-material-custom-order.png', fullPage: true });
  await page.getByRole('button', { name: '查看文件名顺序' }).click();
  await expect(files).toHaveText(['W2 Review.pdf', 'W9-10 Review.pdf', 'W13 Review.pdf']);
  expect(writes).toHaveLength(1);
});

test('filename keyboard move preserves hidden slots and saves preview order', async ({ page }) => {
  const fixture = ['W13 Review.pdf', 'W5 Hidden.pdf', 'W9 Review.pdf', 'W2 Review.pdf'].map((fileName, index) => ({ ...initial[0], id: `f${index}`, fileName, title: fileName, sortOrder: index + 1 }));
  const { writes } = await setup(page, false, false, fixture);
  await page.getByPlaceholder('搜索课节或文件名', { exact: true }).fill('Review');
  await expect(page.locator('.lesson-pack-file-name')).toHaveText(['W2 Review.pdf', 'W9 Review.pdf', 'W13 Review.pdf']);
  await page.getByRole('button', { name: '调整文件顺序：W13 Review.pdf' }).press('ArrowUp');
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toEqual({ courseId: 'c1', lessonId: 'l1', materialIds: ['f3', 'f1', 'f0', 'f2'] });
  await page.getByPlaceholder('搜索课节或文件名', { exact: true }).fill('');
  await expect(page.locator('.lesson-pack-file-name')).toHaveText(['W2 Review.pdf', 'W5 Hidden.pdf', 'W13 Review.pdf', 'W9 Review.pdf']);
});
