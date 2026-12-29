import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NoticeProvider, useNotice } from './NoticeContext';

function Harness({ onUndo }: { onUndo: () => void }) {
  const { status, error, notifyStatus, notifyError, notifyUndo, runUndo, clearNotice } = useNotice();
  return (
    <>
      <button onClick={() => notifyStatus('Saved.')}>Save</button>
      <button onClick={() => notifyError('Failed.')}>Fail</button>
      <button onClick={() => notifyUndo('Deleted.', onUndo)}>Delete</button>
      <button onClick={clearNotice}>Dismiss</button>
      <button onClick={runUndo}>Undo</button>
      <span>{status || error}</span>
    </>
  );
}

describe('NoticeProvider', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('expires operation status and error notifications exactly after five seconds', () => {
    render(
      <NoticeProvider>
        <Harness onUndo={vi.fn()} />
      </NoticeProvider>,
    );
    for (const [button, text] of [
      ['Save', 'Saved.'],
      ['Fail', 'Failed.'],
    ] as const) {
      fireEvent.click(screen.getByRole('button', { name: button }));
      act(() => vi.advanceTimersByTime(4_999));
      expect(screen.getByText(text)).toBeVisible();
      act(() => vi.advanceTimersByTime(1));
      expect(screen.queryByText(text)).not.toBeInTheDocument();
    }
  });

  it('restarts the timer on even the same notification and manual dismissal cancels it', () => {
    render(
      <NoticeProvider>
        <Harness onUndo={vi.fn()} />
      </NoticeProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    act(() => vi.advanceTimersByTime(4_000));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    act(() => vi.advanceTimersByTime(1_000));
    expect(screen.getByText('Saved.')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText('Saved.')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Fail' }));
    act(() => vi.advanceTimersByTime(4_000));
    expect(screen.getByText('Failed.')).toBeVisible();
    act(() => vi.advanceTimersByTime(1_000));
    expect(screen.queryByText('Failed.')).not.toBeInTheDocument();
  });

  it('preserves ten-second undo, and dismiss or unmount cancels its timer/action', () => {
    const action = vi.fn();
    const { unmount } = render(
      <NoticeProvider>
        <Harness onUndo={action} />
      </NoticeProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    act(() => vi.advanceTimersByTime(5_000));
    expect(screen.getByText('Deleted.')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(action).toHaveBeenCalledOnce();
    expect(screen.queryByText('Deleted.')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    act(() => vi.advanceTimersByTime(10_000));
    expect(screen.queryByText('Deleted.')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(action).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
