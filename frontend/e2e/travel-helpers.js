import { expect } from '@playwright/test';

export async function openVariation(page) {
  await page.goto('/#/plan?from=saigon-weekend');
  if (!(await page.locator('[data-form="build"]').count())) {
    await page.goto('/#/');
    await page.getByRole('button', { name: 'Mở lịch trình mẫu' }).click();
    await page.getByRole('link', { name: 'Tạo bản mới từ lịch này' }).click();
  }
  await expect(page.locator('[data-form="build"]')).toBeVisible();
}
