import { describe, expect, it } from 'vitest';
import { actionHintText } from './actionHintPolicy';

describe('action hints', () => {
  it('suppresses self-explanatory visible labels regardless of case or whitespace', () => {
    expect(actionHintText('HOME', ' Home  ')).toBeNull();
    expect(actionHintText('Open calculator', 'Calculator')).toBeNull();
    expect(actionHintText('Save', 'Save')).toBeNull();
    expect(actionHintText('ホーム', 'ホーム')).toBeNull();
    expect(actionHintText('Cash CAD', 'Cash CAD', 'Cash')).toBeNull();
  });
  it('preserves accessible names for icon-only controls and useful explicit details', () => {
    expect(actionHintText('More options', '')).toBe('More options');
    expect(actionHintText('More options', '⋯')).toBe('More options');
    expect(actionHintText('/', '÷', 'Divide')).toBe('Divide');
    expect(actionHintText('CAD', 'CAD', 'Show CAD balance')).toBe('Show CAD balance');
    expect(actionHintText('電卓', '', '除算')).toBe('除算');
  });
});
