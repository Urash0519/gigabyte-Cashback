import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, resolve } from 'node:path';

// Run against local production builds, or a deployed gateway with CASHBACK_PUBLIC_URL.
// API calls are fulfilled inside the browser so expired/open offers and mixed queues are reproducible.
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = process.env.CASHBACK_PUBLIC_URL || 'http://cashback.test';
const template = JSON.parse(await readFile(new URL('../frontend/apps/admin-web/public/templates/q1-campaign.json', import.meta.url)));
const campaign = { id: 'design-q1', data: { ...template.data, status: 'Active' }, availableMinor: 100000, versions: [], publishedVersion: 1 };
const statuses = ['Submitted', 'UnderReview', 'MoreInfoRequired', 'Approved', 'Draft'];
const claims = statuses.map((reviewStatus, i) => ({
  id: 'case-' + i, reference: 'CASE-' + i, reviewStatus, paymentStatus: 'None', amountMinor: 3000, currency: 'EUR',
  submittedAt: reviewStatus === 'Draft' ? null : '2026-04-01T12:00:00Z', history: [], revisions: [],
  data: { campaignId: campaign.id, market: 'DE', email: '', firstName: 'Test', lastName: 'User', confirmEmail: '', title: '', phone: '', address1: '', address2: '', city: '', state: '', postcode: '', residenceCountry: 'DE', purchaseCountry: 'DE', bankCountry: 'DE', language: 'en', purchaseDate: '2026-04-01', invoiceNumber: '', purchaseAmountMinor: 0, retailerId: '', items: [], attachments: [], bank: {}, legacyFields: {} },
}));
const payments = ['Failed', 'Unknown', 'Succeeded'].map((status, i) => ({ id: 'pay-' + i, claimId: claims[i].id, status, currency: 'EUR', amountMinor: 3000 }));
const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH });
const errors = [];
const captureDir = process.env.OFFER_UI_REPORT_DIR;
if (captureDir) await mkdir(captureDir, { recursive: true });
let authenticated = false;
try {
  const page = await browser.newPage({ viewport: { width: 375, height: 812 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(8000);
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.startsWith('/api/')) {
      let data;
      if (path.endsWith('/session')) data = { isAuthenticated: authenticated, area: 'admin', development: true, email: 'test@example.invalid' };
      else if (path.endsWith('/campaigns')) data = [campaign];
      else if (path.endsWith('/campaign')) data = campaign;
      else if (path.endsWith('/version-check')) data = { needsUpdate: false, campaign };
      else if (path.endsWith('/claims')) data = claims;
      else if (path.endsWith('/payments')) data = payments;
      else if (path.endsWith('/reports')) data = { rows: [], timeZone: 'UTC' };
      else if (/\/(audit|reconciliations|batches)$/.test(path)) data = [];
      else { errors.push('Unexpected API request: ' + path); return route.abort(); }
      return route.fulfill({ json: data });
    }
    if (process.env.CASHBACK_PUBLIC_URL) return route.continue();
    const admin = path.startsWith('/admin/');
    const root = resolve('frontend/apps', admin ? 'admin-web' : 'public-web', 'dist');
    const extension = extname(path);
    const file = extension ? path.slice(admin ? 7 : 1) : 'index.html';
    const mime = { '.js': 'application/javascript', '.css': 'text/css', '.jpg': 'image/jpeg' };
    return route.fulfill({ body: await readFile(resolve(root, file)), contentType: mime[extension] ?? 'text/html' });
  });
  const visit = path => page.goto(base + path);
  const capture = async name => {
    if (captureDir) await page.screenshot({ path: resolve(captureDir, name + '.png') });
  };
  for (const [end, expected] of [['2000-12-09T20:00:00Z', 'Track a claim'], ['2099-12-09T20:00:00Z', 'Start your claim']]) {
    Object.assign(campaign.data, { claimStart: '2000-01-01T00:00:00Z', claimEnd: end, acceptingClaims: true });
    await visit('/reference/');
    const primary = page.locator('.ref-lead-actions').getByRole('button', { name: expected });
    await primary.waitFor();
    const box = await primary.boundingBox();
    assert.ok(box.y >= 0 && box.y + box.height <= 812, 'Primary action fits the first phone screen');
    assert.match(await page.locator('.offer-window').innerText(), end.startsWith('2000') ? /closed/ : /Claim by/);
    if (end.startsWith('2000')) {
      await capture('closed-mobile');
      await primary.click();
      await page.locator('.ref-tracker-search').waitFor();
    } else {
      await primary.click();
      await page.getByRole('heading', { name: 'Your cashback workspace' }).waitFor();
      await visit('/reference/');
    }
  }
  const board = campaign.data.products.find(p => p.category === 'Motherboard');
  await page.getByRole('button', { name: 'Check my product' }).click();
  const search = page.getByRole('searchbox', { name: 'Search all product categories' });
  await search.fill('  ' + board.model.toLowerCase() + '  ');
  const result = page.locator('.ref-products tbody tr').filter({ has: page.getByRole('rowheader', { name: board.model, exact: true }) });
  await result.waitFor();
  assert.match(await result.innerText(), /Motherboard/);
  assert.ok((await result.innerText()).includes('€' + (board.cashbackMinor / 100).toFixed(2)));
  await page.getByRole('button', { name: 'Monitor', exact: true }).click();
  assert.equal(await search.inputValue(), '');
  await visit('/');
  await page.locator('.offer-reward strong').waitFor();
  assert.match(await page.locator('.offer-reward').innerText(), /€180[\s\S]*€30[\s\S]*€90[\s\S]*€60/);
  assert.equal(await page.locator('.reward-seal').count(), 0);
  campaign.data.maxItemsPerCategory = 10;
  await visit('/');
  await page.getByText('Up to €180 for one of each category on one invoice', { exact: true }).waitFor();
  authenticated = true;
  await visit('/reference/#/form?campaign=design-q1&claim=case-4&market=DE');
  const toggle = page.getByRole('button', { name: 'View all steps' });
  await toggle.waitFor();
  assert.equal(await page.locator('#claim-steps').isVisible(), false);
  await capture('draft-mobile');
  await toggle.click();
  await page.locator('#claim-steps').getByRole('button', { name: /Evidence/ }).click();
  assert.match(await page.locator('.claim-mobile-progress').innerText(), /Step 4 of 5/);
  assert.equal(await page.locator('#claim-steps').isVisible(), false);
  await page.getByRole('button', { name: 'Save draft', exact: true }).waitFor();
  await page.setViewportSize({ width: 1440, height: 900 });
  await visit('/');
  await page.locator('.offer-reward').waitFor();
  await capture('original-desktop');
  await visit('/reference/');
  await page.locator('.ref-lead-art img').waitFor();
  await capture('reference-desktop');
  for (const reference of [true, false]) {
    for (const [label, count, selector, filter, expectedRows] of [
      ['Awaiting review', 2, 'Review status', 'Awaiting review', ['CASE-0', 'CASE-1']],
      ['More information', 1, 'Review status', 'MoreInfoRequired', ['CASE-2']],
      ['Payment exceptions', 2, 'Payment status', 'Payment exceptions', ['pay-0', 'pay-1']],
    ]) {
      await visit(reference ? '/admin/reference/' : '/admin/');
      if (reference) await page.getByRole('button', { name: campaign.data.name, exact: true }).click();
      const metric = page.locator(reference ? '.ra-work-queues button' : '.metrics button').filter({ hasText: label });
      await metric.locator("strong").filter({ hasText: new RegExp("^" + count + "$") }).waitFor();
      if (reference && label === "Awaiting review") await capture("dashboard-desktop");
      await metric.click();
      const select = page.getByRole('combobox', { name: selector, exact: true });
      assert.equal(await select.inputValue(), filter);
      const rows = select.locator('xpath=ancestor::section[1]').locator('tbody tr');
      assert.equal(await rows.count(), count);
      for (const id of expectedRows) assert.ok((await rows.allInnerTexts()).some(row => row.includes(id)));
    }
  }
  assert.deepEqual(errors, []);
  console.log('Passed open and closed phone layouts, cross-category model rewards, Q1 invoice total, mobile draft steps and six dashboard-to-queue checks.');
} finally { await browser.close(); }
