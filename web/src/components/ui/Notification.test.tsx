import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Notification } from './Notification';

describe('Notification', () => {
  it('announces success and offers an explicitly labeled dismiss button', () => {
    const dismiss = vi.fn();
    const { rerender } = render(<Notification message="Saved." onDismiss={dismiss} />);
    expect(screen.getByRole('status')).toHaveTextContent('Saved.');
    const close = screen.getByRole('button', { name: 'Dismiss notification' });
    expect(close).toHaveAttribute('type', 'button');
    fireEvent.click(close);
    expect(dismiss).toHaveBeenCalledOnce();
    rerender(<Notification message="Failed." tone="error" onDismiss={dismiss} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Failed.');
  });

  it('keeps undo separate from the dismiss control', () => {
    const dismiss = vi.fn();
    const undo = vi.fn();
    render(<Notification message="Deleted." onDismiss={dismiss} onUndo={undo} />);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(undo).toHaveBeenCalledOnce();
    expect(dismiss).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }));
    expect(undo).toHaveBeenCalledOnce();
    expect(dismiss).toHaveBeenCalledOnce();
  });
});
