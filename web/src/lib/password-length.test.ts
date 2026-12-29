import { describe, expect, it } from 'vitest';
import { isNewPasswordLengthValid } from './password-length';

describe('new password length mirrors the backend Unicode bounds', () => {
  it('accepts the supported range without imposing a 30-character cap', () => {
    for (const size of [8, 30, 64, 1024]) expect(isNewPasswordLengthValid('x'.repeat(size))).toBe(true);
    for (const size of [0, 7, 1025]) expect(isNewPasswordLengthValid('x'.repeat(size))).toBe(false);
  });

  it('counts Unicode code points, not UTF-16 code units', () => {
    expect(isNewPasswordLengthValid('🌟'.repeat(4))).toBe(false);
    expect(isNewPasswordLengthValid('🌟'.repeat(8))).toBe(true);
    expect(isNewPasswordLengthValid('密码安全长度示例')).toBe(true);
  });
});
