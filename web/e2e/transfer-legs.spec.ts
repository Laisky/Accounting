import { expect, test } from '@playwright/test';
import { registerAndSignIn } from './helpers';

test('explicit cross-currency transfer requires both amounts and fee review and preserves both legs', async ({
  page,
}) => {
  test.setTimeout(90000);
  await registerAndSignIn(page, 'transfer-legs');
  const response = await page.request.post('/api/v1/books', {
    data: { name: 'Synthetic transfer book', reportingCurrency: 'USD' },
  });
  expect(response.status()).toBe(201);
  const book = await response.json();
  const groupResponse = await page.request.post('/api/v1/accounts/groups', {
    data: { name: 'Synthetic transfer wallets', sortOrder: 0 },
  });
  expect(groupResponse.status()).toBe(201);
  const group = await groupResponse.json();
  const accounts = [];
  for (const currency of ['CNY', 'USD']) {
    const created = await page.request.post('/api/v1/accounts', {
      data: {
        name: 'Synthetic ' + currency,
        groupId: group.id,
        type: 'cash',
        currency,
        openingBalanceCents: 0,
        sharedBookIds: [book.id],
      },
    });
    expect(created.status()).toBe(201);
    accounts.push(await created.json());
  }
  await page.goto('/record');
  await page.getByRole('tab', { name: 'Transfer' }).click();
  await page.getByLabel('Book', { exact: true }).selectOption(book.id);
  await page.getByLabel('Account', { exact: true }).selectOption(accounts[0].id);
  await page.getByLabel('To account', { exact: true }).selectOption(accounts[1].id);
  await page.getByRole('button', { name: '7', exact: true }).click();
  await page.getByRole('button', { name: '2', exact: true }).click();
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await expect(save).toBeDisabled();
  await page.getByLabel('Destination principal', { exact: true }).fill('10');
  await expect(save).toBeDisabled();
  await page.getByRole('checkbox', { name: /I confirm these principal amounts/ }).check();
  await expect(save).toBeEnabled();
  await page.getByLabel('Destination principal', { exact: true }).fill('11');
  await expect(save).toBeDisabled();
  await page.getByLabel('Destination principal', { exact: true }).fill('10');
  await page.getByRole('checkbox', { name: /I confirm these principal amounts/ }).check();
  await page.getByPlaceholder('Add a note...').fill('Synthetic FX transfer');
  await save.click();
  await expect(page.getByText('Entry posted.')).toBeVisible();
  const list = await page.request.get('/api/v1/books/' + book.id + '/entries');
  expect(list.ok()).toBeTruthy();
  const entry = (await list.json()).entries.find((item: { note: string }) => item.note === 'Synthetic FX transfer');
  expect(entry.transferLegs).toEqual({
    sourceAmountCents: 7200,
    sourceCurrency: 'CNY',
    destinationAmountCents: 1000,
    destinationCurrency: 'USD',
    reportingAmountCents: 1000,
    reportingCurrency: 'USD',
    feeTreatment: 'none',
  });
  expect(
    (
      await page.request.patch('/api/v1/books/' + book.id + '/entries/' + entry.id, {
        data: { note: 'Synthetic edited note' },
      })
    ).status(),
  ).toBe(200);
  const refetched = await page.request.get('/api/v1/books/' + book.id + '/entries');
  expect((await refetched.json()).entries.find((item: { id: string }) => item.id === entry.id).transferLegs).toEqual(
    entry.transferLegs,
  );
});
