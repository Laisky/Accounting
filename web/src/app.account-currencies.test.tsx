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
    fireEvent.change(currency, { target: { value: 'USD' } });
    const additional = within(form).getByRole('combobox', { name: 'Additional currencies' });
    const add = within(form).getByRole('button', { name: 'Add currency' });
    expect(add).toBeDisabled();
    expect(within(additional).queryByRole('option', { name: 'USD' })).not.toBeInTheDocument();
    fireEvent.change(additional, { target: { value: 'CAD' } });
    expect(add).toBeEnabled();
    fireEvent.click(add);
    expect(within(additional).queryByRole('option', { name: 'CAD' })).not.toBeInTheDocument();
    fireEvent.change(additional, { target: { value: 'EUR' } });
    fireEvent.click(add);
    fireEvent.click(within(form).getByRole('button', { name: 'Remove EUR' }));
    expect(within(additional).getByRole('option', { name: 'EUR' })).toBeInTheDocument();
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
    const edit = screen.getByRole('button', { name: 'Edit currencies for Global wallet' });
    fireEvent.click(edit);
    const dialog = await screen.findByRole('dialog', { name: 'Edit currencies for Global wallet' });
    expect(within(dialog).getByRole('button', { name: 'Save currencies' })).toBeDisabled();
    expect(within(dialog).queryByRole('button', { name: 'Remove CAD' })).not.toBeInTheDocument();
    expect(within(dialog).getByText('Default currency: USD')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Additional currencies' }), {
      target: { value: 'EUR' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add currency' }));

    const original = vi.mocked(fetch).getMockImplementation() as typeof fetch;
    let fail = true;
    vi.mocked(fetch).mockImplementation(async (...args) => {
      if (String(args[0]).endsWith('/account-created/currencies') && fail) {
        fail = false;
        return new Response('{}', { status: 500 });
      }
      return original(...args);
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save currencies' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Currencies could not be updated.');
    expect(within(dialog).getByRole('button', { name: 'Remove EUR' })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save currencies' }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(await screen.findByText('Currencies updated.')).toBeInTheDocument();
    await waitFor(() => expect(open).toHaveTextContent('EUR€0.00'));
    expect(fetch).toHaveBeenCalledWith('/api/v1/accounts/account-created/currencies', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currencies: ['USD', 'CAD', 'EUR'] }),
    });
  });
});
