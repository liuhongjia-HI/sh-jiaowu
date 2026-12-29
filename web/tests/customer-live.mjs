// Driven by TestCustomerMySQL with STARLINE_CUSTOMER_BROWSER=1. All traffic stays on loopback.
import { createServer } from 'vite';
import { chromium, expect } from '@playwright/test';
const target = process.env.CUSTOMER_TEST_API;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(target)) throw Error('Expected a loopback test server');
const vite = await createServer({ server: { host: '127.0.0.1', port: 0, proxy: { '/api': target } } });
let browser;
try {
  await vite.listen();
  const base = 'http://127.0.0.1:' + vite.httpServer.address().port;
  browser = await chromium.launch({ timeout: 30000 });
  const page = await browser.newPage();
  page.setDefaultTimeout(9000);
  page.on('pageerror', e => console.error(e.message));
  await page.route('**/*', route => route.request().url().startsWith(base + '/') ? route.continue() : route.abort());
  await page.addInitScript(({ token, user }) => {
    localStorage.setItem('starline_admin_token', token);
    localStorage.setItem('starline_admin_user', user);
  }, { token: process.env.CUSTOMER_TEST_ROOT, user: process.env.CUSTOMER_TEST_USER });
  const check = async (status, token = process.env.CUSTOMER_TEST_STUDENT) => {
    const response = await fetch(target + '/api/student/demo/options', {
      headers: { Authorization: 'Bearer ' + token }
    });
    expect(response.status).toBe(status);
  };
  await page.goto(base + '/customers');
  await page.locator('input[placeholder]').first().waitFor().catch(async e => { console.error((await page.locator('body').innerText()).slice(0,150)); throw e; });
  const input = page.getByPlaceholder(/手机号或尾四位/);
  await input.fill(process.env.CUSTOMER_TEST_ID);
  await input.press('Enter');
  await expect(page.locator('tbody tr[data-row-key]')).toHaveCount(1);
  const row = page.locator('tbody tr[data-row-key="' + process.env.CUSTOMER_TEST_ID + '"]');
  await check(403);
  await row.getByRole('button', { name: '设为管理员' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '确认设置' }).click();
  await expect(row.getByRole('button', { name: '取消管理员' })).toBeEnabled();
  await check(200);
  await row.getByRole('button', { name: '取消管理员' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '确认取消' }).click();
  await expect(row.getByRole('button', { name: '设为管理员' })).toBeEnabled();
  await check(403);

  await input.fill(process.env.CUSTOMER_TEST_HISTORY);
  await input.press('Enter');
  const legacy = page.getByRole('row').filter({ hasText: '小林' });
  await expect(legacy).toContainText('未记录');
  await expect(legacy).not.toContainText(/核验|历史绑定/);
  await legacy.getByRole('button', { name: '设为管理员' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '确认设置' }).click();
  await expect(legacy.getByRole('button', { name: '取消管理员' })).toBeEnabled();
  await check(403);
  const login = await fetch(target + '/api/auth/wechat-login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: 'legacy' })
  });
  const { data } = await login.json();
  expect(data.user.customerId).toBe(await legacy.getAttribute('data-row-key'));
  await check(200, data.token);
  await page.reload();
  await input.fill(process.env.CUSTOMER_TEST_HISTORY);
  await input.press('Enter');
  await expect(legacy).not.toContainText('未记录');
  await legacy.getByRole('button', { name: '取消管理员' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '确认取消' }).click();
  await expect(legacy.getByRole('button', { name: '设为管理员' })).toBeEnabled();
  await check(403, data.token);
} finally {
  await browser?.close();
  await vite.close();
}
