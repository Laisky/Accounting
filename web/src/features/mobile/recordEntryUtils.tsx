import {
  ArrowLeftRight,
  Banknote,
  Car,
  Flame,
  Fuel,
  Gift,
  Home,
  Package,
  ParkingCircle,
  PiggyBank,
  Smartphone,
  ShoppingBasket,
  GraduationCap,
  HeartPulse,
  Plane,
  Coffee,
  Utensils,
} from 'lucide-react';
import { type TFunction } from 'i18next';
import { type ReactNode } from 'react';
import { type Category, type CategoryUsage, type Entry } from '@/lib/api/ledger';

export type RecordType = 'income' | 'expense' | 'transfer' | 'borrow';

export type CategoryShortcut = {
  category: Category;
  count: number;
};

type CategoryGroup = {
  id: string;
  title: string;
  iconKey?: string;
  categories: Category[];
};

// appendAmountKey appends a numeric key or an arithmetic operator, preserving valid operands.
export function appendAmountKey(current: string, key: string): string {
  if (!/^[0-9.+\-*/]$/.test(key) || current.length >= 48) return current;
  const operator = /^[+\-*/]$/.test(key);
  if (!current) return operator ? '0' + key : key === '.' ? '0.' : key;
  if (operator) {
    if (/[+\-*/]$/.test(current)) return current.slice(0, -1) + key;
    return (current.endsWith('.') ? current + '0' : current) + key;
  }
  const operand = current.split(/[+\-*/]/).at(-1) ?? '';
  if (key === '.') {
    if (operand.includes('.')) return current;
    return current + (operand ? '.' : '0.');
  }
  if (operand === '0') return current.slice(0, -1) + key;
  return (current + key).slice(0, 48);
}

// isRecordAmountInput permits an empty editable value or a bounded decimal with up to two cents digits.
export function isRecordAmountInput(value: string): boolean {
  return /^(?:\d{0,13}(?:\.\d{0,2})?)?$/.test(value) && value !== '.';
}

// appendRecordAmountKey updates a plain monetary amount, not an arithmetic expression.
export function appendRecordAmountKey(current: string, key: string): string {
  if (key === 'backspace') return current.slice(0, -1) || '0';
  if (key === 'clear') return '0';
  if (!/^[0-9.]$/.test(key)) return current;
  const next = !current && key === '.' ? '0.' : current === '0' && key !== '.' ? key : current + key;
  return isRecordAmountInput(next) ? next : current;
}

// parseRecordAmount returns exact integer cents for a validated non-negative monetary input.
export function parseRecordAmount(value: string): number {
  if (!isRecordAmountInput(value) || !value) return 0;
  const [major, minor = ''] = value.split('.');
  const cents = Number(major || '0') * 100 + Number(minor.padEnd(2, '0'));
  return Number.isSafeInteger(cents) && cents >= 0 ? cents : 0;
}

// buildCategoryPreferences receives recent entries and returns last-used choices by category.
export function buildCategoryPreferences(entries: Entry[]): Map<string, { accountId?: string; currency?: string }> {
  const preferences = new Map<string, { accountId?: string; currency?: string }>();
  const sortedEntries = [...entries].sort(
    (left, right) => new Date(right.occurredAt).getTime() - new Date(left.occurredAt).getTime(),
  );
  for (const entry of sortedEntries) {
    if (!entry.categoryId || preferences.has(entry.categoryId)) {
      continue;
    }
    preferences.set(entry.categoryId, {
      accountId: entry.accountId,
      currency: entry.transactionCurrency,
    });
  }

  return preferences;
}

// categoryParentIds receives all categories and returns ids currently used to group child categories.
export function categoryParentIds(categories: Category[]): Set<string> {
  const ids = new Set<string>();
  for (const category of categories) {
    if (!category.archived && category.parentId) {
      ids.add(category.parentId);
    }
  }

  return ids;
}

// Preserve server ranking, matching only live selectable categories.
export function buildCategoryShortcuts(categories: Category[], ranking: CategoryUsage[]): CategoryShortcut[] {
  const byId = new Map(categories.map((category) => [category.id, category]));
  return ranking.flatMap(({ categoryId, count }) => {
    const category = byId.get(categoryId);
    return category && !category.archived ? [{ category, count }] : [];
  });
}

// buildCategoryGroups receives compatible categories and groups them by parent category or direction.
export function buildCategoryGroups(
  categories: Category[],
  sourceCategories: Category[],
  t: TFunction,
): CategoryGroup[] {
  const parentById = new Map(sourceCategories.map((category) => [category.id, category]));
  const groups = new Map<string, CategoryGroup>();

  for (const category of [...categories].sort(
    (left, right) => left.sortOrder - right.sortOrder || left.name.localeCompare(right.name),
  )) {
    const parent = category.parentId ? parentById.get(category.parentId) : undefined;
    const groupId = parent ? `parent-${parent.id}` : `direction-${category.direction}`;
    const title = parent?.name ?? categoryDirectionLabel(category.direction, t);
    const group: CategoryGroup = groups.get(groupId) ?? {
      id: groupId,
      title,
      iconKey: parent?.catalogKey ?? parent?.name ?? category.direction,
      categories: [],
    };
    group.categories.push(category);
    groups.set(groupId, group);
  }

  return [...groups.values()];
}

// categoryDirectionLabel receives a category direction and returns the localized group heading.
function categoryDirectionLabel(direction: string, t: TFunction): string {
  if (direction === 'income') {
    return t('mobile.record.types.income');
  }
  if (direction === 'expense') {
    return t('mobile.record.types.expense');
  }

  return t('mobile.record.uncategorized');
}

type Rational = { numerator: bigint; denominator: bigint };

function decimal(value: string): Rational {
  const [major, minor = ''] = value.split('.');
  return { numerator: BigInt(major + minor), denominator: 10n ** BigInt(minor.length) };
}

function rationalAdd(left: Rational, right: Rational): Rational {
  return {
    numerator: left.numerator * right.denominator + right.numerator * left.denominator,
    denominator: left.denominator * right.denominator,
  };
}

// calculateMoneyExpression evaluates bounded decimal expressions exactly, respecting precedence.
// Returns the rounded nonnegative monetary amount, or null for malformed, negative, divided-by-zero,
// or out-of-range results. Intermediate decimal and rational operations never use floating point.
export function calculateMoneyExpression(expression: string): string | null {
  if (expression.length > 48 || !/^\d+(?:\.\d*)?(?:[+\-*/]\d+(?:\.\d*)?)*$/.test(expression)) return null;
  const tokens = expression.match(/\d+(?:\.\d*)?|[+\-*/]/g) ?? [];
  let total = decimal('0');
  let term = decimal(tokens[0]!);
  for (let index = 1; index < tokens.length; index += 2) {
    const operator = tokens[index];
    const next = decimal(tokens[index + 1]!);
    if (operator === '*')
      term = { numerator: term.numerator * next.numerator, denominator: term.denominator * next.denominator };
    else if (operator === '/') {
      if (next.numerator === 0n) return null;
      term = { numerator: term.numerator * next.denominator, denominator: term.denominator * next.numerator };
    } else {
      total = rationalAdd(total, term);
      term = operator === '-' ? { ...next, numerator: -next.numerator } : next;
    }
  }
  total = rationalAdd(total, term);
  if (total.numerator < 0n) return null;
  const cents = (total.numerator * 200n + total.denominator) / (2n * total.denominator);
  const major = String(cents / 100n);
  if (major.length > 13) return null;
  const minor = cents % 100n;
  return minor === 0n ? major : major + '.' + String(minor).padStart(2, '0').replace(/0$/, '');
}

// categoryIcon receives category text and returns a matching shortcut icon.
export function categoryIcon(value: string): ReactNode {
  const normalized = value.toLowerCase();
  if (normalized.includes('income') || normalized.includes('salary')) {
    return <Banknote size={22} />;
  }
  if (normalized.includes('transfer')) {
    return <ArrowLeftRight size={22} />;
  }
  if (normalized.includes('borrow') || normalized.includes('loan')) {
    return <PiggyBank size={22} />;
  }
  if (normalized.includes('groceries') || normalized.includes('fruit') || normalized.includes('shopping')) {
    return <ShoppingBasket size={22} />;
  }
  if (normalized.includes('coffee') || normalized.includes('drinks')) {
    return <Coffee size={22} />;
  }
  if (
    normalized.includes('food') ||
    normalized.includes('breakfast') ||
    normalized.includes('lunch') ||
    normalized.includes('dining') ||
    normalized.includes('dinner')
  ) {
    return <Utensils size={22} />;
  }
  if (normalized.includes('fuel') || normalized.includes('gas')) {
    return <Fuel size={22} />;
  }
  if (normalized.includes('utility') || normalized.includes('water')) {
    return <Flame size={22} />;
  }
  if (normalized.includes('parking')) {
    return <ParkingCircle size={22} />;
  }
  if (normalized.includes('phone')) {
    return <Smartphone size={22} />;
  }
  if (normalized.includes('rent') || normalized.includes('home')) {
    return <Home size={22} />;
  }
  if (normalized.includes('toy')) {
    return <Package size={22} />;
  }
  if (normalized.includes('gift')) {
    return <Gift size={22} />;
  }
  if (
    normalized.includes('school') ||
    normalized.includes('study') ||
    normalized.includes('tuition') ||
    normalized.includes('education')
  ) {
    return <GraduationCap size={22} />;
  }
  if (normalized.includes('health') || normalized.includes('medical') || normalized.includes('pharmacy')) {
    return <HeartPulse size={22} />;
  }
  if (normalized.includes('travel') || normalized.includes('air-travel')) {
    return <Plane size={22} />;
  }
  if (normalized.includes('transport') || normalized.includes('car')) {
    return <Car size={22} />;
  }

  return <Package size={22} />;
}

// filterCategories receives all categories and the active type and returns compatible shortcuts.
export function filterCategories(categories: Category[], recordType: RecordType): Category[] {
  if (recordType === 'income' || recordType === 'borrow') {
    return categories.filter((category) => category.direction === 'income' && !category.archived);
  }
  if (recordType === 'expense') {
    return categories.filter((category) => category.direction === 'expense' && !category.archived);
  }

  return categories.filter((category) => !category.archived);
}

// toDateTimeLocalValue receives a date and returns a datetime-local input value.
export function toDateTimeLocalValue(value: Date): string {
  // Use local wall-clock components. A datetime-local input is interpreted as
  // local time, and toSafeISOString parses it back with new Date(value) as local
  // time, so building the default from getUTC* would shift occurredAt by the
  // timezone offset (e.g. wrong day/month for users east of UTC).
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  const hour = String(value.getHours()).padStart(2, '0');
  const minute = String(value.getMinutes()).padStart(2, '0');
  return `${year}-${month}-${day}T${hour}:${minute}`;
}

// toSafeISOString receives a local datetime value and returns a safe ISO timestamp.
export function toSafeISOString(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return new Date().toISOString();
  }

  return date.toISOString();
}
