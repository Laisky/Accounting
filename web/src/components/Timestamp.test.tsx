import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CalendarPeriod, Timestamp } from './Timestamp';

describe('Timestamp', () => {
  it('retains the compact label and exposes an exact UTC title and semantic datetime', () => {
    render(
      <Timestamp value="2026-12-29T08:00:01.123456789-05:00" focusable>
        8:00 am
      </Timestamp>,
    );
    const value = screen.getByText('8:00 am');
    expect(value.tagName).toBe('TIME');
    expect(value).toHaveAttribute('title', '2026-12-29T13:00:01.123456789Z');
    expect(value).toHaveAttribute('datetime', '2026-12-29T13:00:01.123456789Z');
    expect(value).toHaveAttribute('tabindex', '0');
    expect(value).toHaveAttribute('aria-description', '2026-12-29T13:00:01.123456789Z');
  });
  it('does not nest a second tab stop in a row button', () => {
    render(
      <button>
        <Timestamp value="2026-12-29T08:00:00Z">08:00</Timestamp>
      </button>,
    );
    expect(screen.getByText('08:00')).not.toHaveAttribute('tabindex');
  });
  it('does not treat a calendar label or raw source date as a UTC instant', () => {
    render(
      <>
        <CalendarPeriod value="2026-12">December</CalendarPeriod>
        <Timestamp value="2026-12-29" />
      </>,
    );
    expect(screen.getByText('December')).toHaveAttribute('title', '2026-12');
    expect(screen.getByText('2026-12-29')).not.toHaveAttribute('datetime');
  });
});
