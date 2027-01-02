import { chooseTestDropdown, openTestDropdown } from './test/dropdownTestHelper';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { installAppTestFetchMock, renderApp } from './test/appTestHarness';

describe('Account native currency controls', () => {
  beforeEach(installAppTestFetchMock);

  it('adds, removes and deduplicates draft currencies, then keeps history during an edit and retry', async () => {
    renderApp('/accounts');
    const form = await screen.findByRole('form', { name: 'Create account' });
    fireEvent.change(within(form).getByLabelText('Account name'), { target: { value: 'Global wallet' } });
    const currency = within(form).getByRole('combobox', { name: 'Currency' });
    chooseTestDropdown(currency, 'USD');
    const additional = within(form).getByRole('combobox', { name: 'Additional currencies' });
    const add = within(form).getByRole('button', { name: 'Add currency' });
    expect(add).toBeDisabled();
    expect(within(openTestDropdown(additional)).queryByRole('option', { name: 'USD' })).not.toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' });
    chooseTestDropdown(additional, 'CAD');
    expect(add).toBeEnabled();
    fireEvent.click(add);
    expect(within(openTestDropdown(additional)).queryByRole('option', { name: 'CAD' })).not.toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' });
    chooseTestDropdown(additional, 'EUR');
    fireEvent.click(add);
    fireEvent.click(within(form).getByRole('button', { name: 'Remove EUR' }));
    expect(within(openTestDropdown(additional)).getByRole('option', { name: 'EUR' })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' });
    fireEvent.change(within(form).getByRole('textbox', { name: 'Opening balance' }), { target: { value: '123.45' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Create account' }));

    const open = await screen.findByRole('button', { name: 'Open Global wallet transactions' });
    await waitFor(() => expect(open).toHaveTextContent('USD$123.45'));
    expect(open).toHaveTextContent('CADCA$0.00');
    expect(fetch).toHaveBeenCalledWith('/api/v1/accounts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: expect.stringContaining('"currencies":["USD","CAD"]'),
    });
    const edit = screen.getByRole('button', { name: 'Edit Global wallet' });
    fireEvent.click(edit);
    const dialog = await screen.findByRole('dialog', { name: 'Edit Global wallet' });
    expect(within(dialog).getByRole('button', { name: 'Save account' })).toBeDisabled();
    expect(within(dialog).queryByRole('button', { name: 'Remove CAD' })).not.toBeInTheDocument();
    expect(within(dialog).getByText(/Default currency: USD/)).toBeInTheDocument();
    chooseTestDropdown(within(dialog).getByRole('combobox', { name: 'Additional currencies' }), 'EUR');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add currency' }));

    const original = vi.mocked(fetch).getMockImplementation() as typeof fetch;
    let fail = true;
    vi.mocked(fetch).mockImplementation(async (...args) => {
      if (String(args[0]).endsWith('/account-created') && fail) {
        fail = false;
        return new Response('{}', { status: 500 });
      }
      return original(...args);
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save account' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Account could not be updated.');
    expect(within(dialog).getByRole('button', { name: 'Remove EUR' })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save account' }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(await screen.findByText('Account updated.')).toBeInTheDocument();
    await waitFor(() => expect(open).toHaveTextContent('EUR€0.00'));
    expect(fetch).toHaveBeenCalledWith('/api/v1/accounts/account-created', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currencies: ['USD', 'CAD', 'EUR'] }),
    });
  });
});
