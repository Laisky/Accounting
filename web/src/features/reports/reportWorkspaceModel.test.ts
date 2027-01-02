import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';
import type { BookSubject, Category, Entry } from '@/lib/api/ledger';
import {
  buildDimensionFlowSections,
  buildRankedItems,
  buildSubjectFlowSections,
  buildTrendData,
  filterEntries,
} from './reportWorkspaceModel';

const t = ((key: string) => key) as TFunction;
const date = '2026-07-01T00:00:00Z';
const root: Category = {
  id: 'food',
  bookId: 'household',
  name: 'Food',
  direction: 'expense',
  sortOrder: 0,
  archived: false,
  createdAt: date,
  updatedAt: date,
};
const child: Category = { ...root, id: 'groceries', name: 'Groceries', parentId: root.id };
const otherChild: Category = { ...root, id: 'restaurants', name: 'Restaurants', parentId: root.id };
const orphan: Category = { ...root, id: 'orphan', name: 'Orphan', parentId: 'missing' };
const entry = (id: string, categoryId: string, amountCents: number): Entry => ({
  id,
  bookId: 'household',
  creatorUserId: 'user',
  informational: false,
  subjectId: 'subject-1',
  type: 'expense',
  accountId: 'wallet',
  categoryId,
  amountCents,
  transactionCurrency: 'USD',
  accountCurrency: 'USD',
  bookReportingCurrency: 'USD',
  occurredAt: date,
  createdAt: date,
  updatedAt: date,
});
const entries = [entry('a', root.id, 1000), entry('b', child.id, 2500), entry('c', otherChild.id, 1500)];
const rates = new Map([['USD', 1]]);

describe('category hierarchy dimensions', () => {
  it('rolls sibling leaves and direct parent records into a single high-level category', () => {
    const categories = [root, child, otherChild];
    const category = buildRankedItems(t, entries, 'category', categories, [], 'USD', rates);
    expect(category).toEqual([{ id: root.id, label: 'Food', amountCents: 5000, count: 3, percent: 100 }]);
    const subcategory = buildRankedItems(t, entries, 'subcategory', categories, [], 'USD', rates);
    expect(subcategory.map(({ id, amountCents, count }) => ({ id, amountCents, count }))).toEqual([
      { id: child.id, amountCents: 2500, count: 1 },
      { id: otherChild.id, amountCents: 1500, count: 1 },
      { id: root.id, amountCents: 1000, count: 1 },
    ]);
    const sections = buildDimensionFlowSections(
      t,
      entries,
      'category',
      categories,
      [],
      'year',
      new Date(date),
      'USD',
      rates,
    );
    expect(sections.find((s) => s.flow === 'expense')?.items[0]?.amountCents).toBe(5000);
    expect(sections.find((s) => s.flow === 'balance')?.items[0]?.amountCents).toBe(-5000);
  });
  it('does not discard entries when a parent is missing or a legacy category hierarchy is cyclic', () => {
    const cycleA = { ...root, id: 'cycle-a', parentId: 'cycle-b' };
    const cycleB = { ...root, id: 'cycle-b', parentId: 'cycle-a' };
    const items = buildRankedItems(
      t,
      [entry('a', orphan.id, 100), entry('b', cycleA.id, 200)],
      'category',
      [root, orphan, cycleA, cycleB],
      [],
      'USD',
      rates,
    );
    expect(items.map((i) => i.id)).toEqual([cycleA.id, orphan.id]);
    expect(items.reduce((sum, i) => sum + i.amountCents, 0)).toBe(300);
  });
});

describe('subject dimensions', () => {
  it('groups by attribution ID, preserves archived subjects, and excludes the total from chart segments', () => {
    const subject: BookSubject = {
      id: 'subject-1',
      bookId: 'household',
      name: 'Family shared',
      archived: false,
      createdAt: date,
      updatedAt: date,
    };
    const historical: BookSubject = { ...subject, id: 'subject-2', name: 'Archived subject', archived: true };
    const fixture = [
      entry('a', root.id, 1000),
      { ...entry('b', root.id, 2000), creatorUserId: 'other' },
      { ...entry('c', root.id, 500), subjectId: historical.id },
      { ...entry('d', root.id, 4000), type: 'income' as const, subjectId: historical.id },
    ];
    const sections = buildSubjectFlowSections(t, fixture, [subject, historical], 'month', new Date(date), 'USD', rates);
    const expense = sections.find((s) => s.flow === 'expense')!;
    expect(expense.items.map(({ id, label, amountCents, count }) => ({ id, label, amountCents, count }))).toEqual([
      { id: 'subject-total', label: 'reports.subject.total', amountCents: 3500, count: 3 },
      { id: subject.id, label: 'Family shared', amountCents: 3000, count: 2 },
      { id: historical.id, label: 'Archived subject', amountCents: 500, count: 1 },
    ]);
    expect(expense.segments.map((s) => s.id)).toEqual([subject.id, historical.id]);
    expect(sections.find((s) => s.flow === 'balance')?.items[0]?.amountCents).toBe(500);
  });
});

describe('expense reversals and historical amount handling', () => {
  it('nets refunds against spending and excludes zero historical records without distorting breakdown geometry', () => {
    const fixtures: Entry[] = [
      entry('expense', root.id, 1000),
      { ...entry('refund', root.id, 250), type: 'refund' },
      { ...entry('refund-other', child.id, 1200), type: 'refund' },
      { ...entry('history', child.id, 0), informational: true },
      { ...entry('income', root.id, 3000), type: 'income' },
    ];
    const filtered = filterEntries(fixtures, 'expense', 'month', new Date(date));
    expect(filtered.map((item) => item.id)).toEqual(['expense', 'refund', 'refund-other']);
    const sections = buildDimensionFlowSections(
      t,
      fixtures,
      'subcategory',
      [root, child],
      [],
      'month',
      new Date(date),
      'USD',
      rates,
    );
    const expense = sections.find((section) => section.flow === 'expense')!;
    expect(expense.items.reduce((sum, item) => sum + item.amountCents, 0)).toBe(-450);
    expect(expense.items.reduce((sum, item) => sum + item.percent, 0)).toBeCloseTo(100);
    expect(expense.items.every((item) => item.percent >= 0 && item.percent <= 100)).toBe(true);
    const trend = buildTrendData(fixtures, 'month', new Date(date), 'USD', rates);
    expect(trend).toMatchObject({ incomeCents: 3000, expenseCents: -450, balanceCents: 3450, entryCount: 4 });
  });
});
