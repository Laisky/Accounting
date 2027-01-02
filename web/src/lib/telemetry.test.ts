import { afterEach, describe, expect, it, vi } from 'vitest';
import { reportClientError } from './telemetry';

describe('client telemetry privacy', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.history.replaceState(null, '', '/');
  });

  it('never transmits arbitrary path segments, query, error name or error text', async () => {
    const beacons: Blob[] = [];
    const original = Object.getOwnPropertyDescriptor(navigator, 'sendBeacon');
    Object.defineProperty(navigator, 'sendBeacon', {
      configurable: true,
      value: (_url: string, blob: Blob) => {
        beacons.push(blob);
        return true;
      },
    });
    try {
      const error = new Error('private-fixture-secret amount 123');
      error.name = 'private-fixture-secret';
      window.history.replaceState(null, '', '/entries/private-fixture-secret/edit?note=private-fixture-secret');
      reportClientError({ error });
      window.history.replaceState(null, '', '/unmatched/private-fixture-secret');
      reportClientError({ error });
      const first = JSON.parse(await beacons[0]!.text());
      const second = JSON.parse(await beacons[1]!.text());
      expect(first.routePattern).toBe('/entries/:entryId/edit');
      expect(second.routePattern).toBe('unmatched');
      expect(first.errorName).toBe('Error');
      expect(first.errorMessageHash).toBeUndefined();
      expect(first.componentStackHash).toBeUndefined();
      expect(JSON.stringify([first, second])).not.toContain('private-fixture-secret');
    } finally {
      if (original) Object.defineProperty(navigator, 'sendBeacon', original);
      else Reflect.deleteProperty(navigator, 'sendBeacon');
    }
  });
});
