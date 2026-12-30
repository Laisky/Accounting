import { describe, expect, it } from 'vitest';
import {
  appendAmountKey,
  appendRecordAmountKey,
  calculateMoneyExpression,
  parseRecordAmount,
} from './recordEntryUtils';

describe('record arithmetic and native amount editing', () => {
  it('respects arithmetic precedence and associativity', () => {
    expect(calculateMoneyExpression('2*3+4/2-1')).toBe('7');
    expect(calculateMoneyExpression('24+6')).toBe('30');
    expect(calculateMoneyExpression('10/2/5')).toBe('1');
    expect(calculateMoneyExpression('1-2*3+4')).toBeNull();
    expect(calculateMoneyExpression('100+4.25')).toBe('104.25');
    expect(calculateMoneyExpression('10.075')).toBe('10.08');
    expect(calculateMoneyExpression('1/3')).toBe('0.33');
    expect(calculateMoneyExpression('0.1+0.2')).toBe('0.3');
    expect(calculateMoneyExpression('99999999999999')).toBeNull();
  });
  it('rejects malformed expressions and division by zero', () => {
    for (const invalid of ['1/0', '2+', '2//4', '2.3.4', '2foo3']) expect(calculateMoneyExpression(invalid)).toBeNull();
  });
  it('prevents duplicate decimal points within one operand and preserves valid next operands', () => {
    expect(appendAmountKey('1.2', '.')).toBe('1.2');
    expect(appendAmountKey('1+', '.')).toBe('1+0.');
    expect(appendAmountKey('1+', '*')).toBe('1*');
    expect(appendRecordAmountKey('10.25', '7')).toBe('10.25');
  });
  it('converts exact integer cents without accepting invalid amounts', () => {
    expect(parseRecordAmount('104.25')).toBe(10425);
    expect(parseRecordAmount('0.03')).toBe(3);
    expect(parseRecordAmount('150.')).toBe(15000);
    expect(parseRecordAmount('2.345')).toBe(0);
    expect(parseRecordAmount('-4')).toBe(0);
  });
});
