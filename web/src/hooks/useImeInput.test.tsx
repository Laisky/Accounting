import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Sheet } from '@/components/ui';
import { normalizeImeNumber, useImeInput } from './useImeInput';
import { useImeKeyboardGuard } from './useImeKeyboardGuard';

describe('IME input', () => {
  it('renders the intermediate draft without sending it to commit observers', () => {
    const committed = vi.fn();
    function Harness() {
      const [value, setValue] = useState('');
      return (
        <input
          aria-label="search"
          {...useImeInput(value, (next) => {
            committed(next);
            setValue(next);
          })}
        />
      );
    }
    render(<Harness />);
    const input = screen.getByRole('textbox');
    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: 'nihon' } });
    expect(input).toHaveValue('nihon');
    expect(committed).not.toHaveBeenCalled();
    fireEvent.compositionEnd(input, { data: '日本', target: { value: '日本' } });
    expect(input).toHaveValue('日本');
    expect(committed).toHaveBeenCalledWith('日本');
    fireEvent.change(input, { target: { value: 'ordinary' } });
    expect(committed).toHaveBeenLastCalledWith('ordinary');
  });

  it('retains focus across rerenders and declines candidate Escape/Enter but allows ordinary submission', () => {
    const close = vi.fn();
    const submit = vi.fn();
    function Harness() {
      useImeKeyboardGuard();
      const [value, setValue] = useState('');
      return (
        <Sheet open title="Edit" onClose={() => close()}>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <input aria-label="name" value={value} onChange={(event) => setValue(event.target.value)} />
          </form>
        </Sheet>
      );
    }
    render(<Harness />);
    const input = screen.getByRole('textbox');
    input.focus();
    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: '候' } });
    expect(input).toHaveFocus();
    fireEvent.keyDown(input, { key: 'Escape', isComposing: true });
    expect(close).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    fireEvent.submit(input.closest('form')!);
    expect(submit).not.toHaveBeenCalled();
    fireEvent.compositionEnd(input);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('normalizes full-width numeric text only', () => {
    expect(normalizeImeNumber('１２３．４５')).toBe('123.45');
    expect(normalizeImeNumber('日本語')).toBe('日本語');
  });
});
