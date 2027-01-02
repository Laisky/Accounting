import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SearchSelect } from './SearchSelect';

describe('SearchSelect labels', () => {
  it('distinguishes empty, stale and explicitly empty options', () => {
    const renderSelect = (value: string, placeholder?: string) => (
      <SearchSelect aria-label="Currency" value={value} placeholder={placeholder} onChange={vi.fn()}>
        <option value="USD">USD</option>
      </SearchSelect>
    );
    const { rerender } = render(renderSelect(''));
    expect(screen.getByRole('combobox')).toHaveTextContent('Select option');
    rerender(renderSelect('', 'Choose currency'));
    expect(screen.getByRole('combobox')).toHaveTextContent('Choose currency');
    rerender(renderSelect('EUR'));
    expect(screen.getByRole('combobox')).toHaveTextContent('Option unavailable');
    rerender(renderSelect('USD'));
    expect(screen.getByRole('combobox')).toHaveTextContent('USD');
    rerender(
      <SearchSelect aria-label="Category" value="" onChange={vi.fn()}>
        <option value="">No parent</option>
      </SearchSelect>,
    );
    expect(screen.getByRole('combobox')).toHaveTextContent('No parent');
  });
});
