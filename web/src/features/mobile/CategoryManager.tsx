import { SearchSelect } from '@/components/ui/SearchSelect';
import { Archive, ArrowLeft, ChevronDown, ChevronRight, Plus, RotateCcw, Save } from 'lucide-react';
import { type FormEvent, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type Category, type CategoryCreateInput, type CategoryUpdateInput } from '@/lib/api/ledger';
import { useImeInput } from '@/hooks/useImeInput';
import './category-manager.css';

type CategoryDirection = CategoryCreateInput['direction'];
type CategoryManagerProps = {
  canManageCategories: boolean;
  categories: Category[];
  defaultDirection?: CategoryDirection;
  onDirectionChange: (direction: CategoryDirection) => void;
  isBusy: boolean;
  isLoading: boolean;
  mode: 'manage' | 'edit' | 'create';
  categoryId: string;
  onBack: () => void;
  onEdit: (categoryId: string) => void;
  onCreate: () => void;
  onCreateCategory: (input: CategoryCreateInput) => Promise<boolean>;
  onUpdateCategory: (categoryId: string, input: CategoryUpdateInput) => Promise<boolean>;
};

type CategoryNode = { category: Category; children: CategoryNode[] };
type CategoryDraft = {
  archived: boolean;
  direction: CategoryDirection;
  name: string;
  parentId: string;
};

// Build a stable forest, keeping every category accessible even if legacy data contains a missing parent.
function buildForest(categories: Category[]): CategoryNode[] {
  const byId = new Map(categories.map((category) => [category.id, category]));
  const children = new Map<string, Category[]>();
  const ordered = [...categories].sort(
    (left, right) =>
      Number(left.archived) - Number(right.archived) ||
      left.sortOrder - right.sortOrder ||
      left.name.localeCompare(right.name),
  );
  const roots = ordered.filter((category) => {
    const parent = category.parentId ? byId.get(category.parentId) : undefined;
    if (!parent || parent.direction !== category.direction) return true;
    const siblings = children.get(parent.id) ?? [];
    siblings.push(category);
    children.set(parent.id, siblings);
    return false;
  });
  const visited = new Set<string>();
  function visit(category: Category): CategoryNode {
    visited.add(category.id);
    return {
      category,
      children: (children.get(category.id) ?? []).filter((child) => !visited.has(child.id)).map(visit),
    };
  }
  const forest = roots.map(visit);
  for (const category of ordered) {
    if (!visited.has(category.id)) forest.push(visit(category));
  }
  return forest;
}

function filterForest(nodes: CategoryNode[], query: string): CategoryNode[] {
  if (!query) return nodes;
  return nodes.flatMap((node) => {
    const matchingChildren = filterForest(node.children, query);
    if (node.category.name.toLocaleLowerCase().includes(query)) return [node];
    return matchingChildren.length ? [{ ...node, children: matchingChildren }] : [];
  });
}

// CategoryManager renders one hierarchical list or one focused editor, never inline forms for every category.
export function CategoryManager({
  canManageCategories,
  categories,
  defaultDirection = 'expense',
  onDirectionChange,
  isBusy,
  isLoading,
  mode,
  categoryId,
  onBack,
  onEdit,
  onCreate,
  onCreateCategory,
  onUpdateCategory,
}: CategoryManagerProps) {
  const { t } = useTranslation();
  const [queryByDirection, setQueryByDirection] = useState<Record<CategoryDirection, string>>({
    expense: '',
    income: '',
  });
  const query = queryByDirection[defaultDirection];
  function setQuery(value: string) {
    setQueryByDirection((current) => ({ ...current, [defaultDirection]: value }));
  }
  const searchInput = useImeInput(query, setQuery);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const forest = useMemo(() => buildForest(categories), [categories]);
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const visible = filterForest(
    forest.filter((node) => node.category.direction === defaultDirection),
    normalizedQuery,
  );
  const category = categories.find((item) => item.id === categoryId);
  function toggle(id: string) {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  if (isLoading) {
    return (
      <p className="emptyState" role="status">
        {t('mobile.categories.loading')}
      </p>
    );
  }
  if (!canManageCategories) {
    return <p className="emptyState">{t('mobile.categories.forbidden')}</p>;
  }

  return (
    <section className="categoryManager" aria-label={t('mobile.categories.title')}>
      {mode !== 'manage' ? (
        <>
          <button type="button" className="categoryManagerBack mobileSecondaryButton" onClick={onBack}>
            <ArrowLeft size={18} aria-hidden="true" />
            {t('mobile.categories.back')}
          </button>
          {mode === 'edit' && !category ? (
            <p className="emptyState">{t('mobile.categories.notFound')}</p>
          ) : (
            <CategoryEditor
              key={mode === 'create' ? 'create' : categoryId + ':' + category?.name}
              category={mode === 'edit' ? category : undefined}
              categories={categories}
              defaultDirection={defaultDirection}
              isBusy={isBusy}
              onCreateCategory={onCreateCategory}
              onUpdateCategory={onUpdateCategory}
              onBack={onBack}
            />
          )}
        </>
      ) : (
        <>
          <div className="categoryManagerTabs" role="tablist" aria-label={t('mobile.record.typeLabel')}>
            {(['expense', 'income'] as const).map((direction) => (
              <button
                key={direction}
                id={'category-tab-' + direction}
                type="button"
                role="tab"
                aria-selected={defaultDirection === direction}
                aria-controls="category-manager-panel"
                tabIndex={defaultDirection === direction ? 0 : -1}
                onClick={() => {
                  onDirectionChange(direction);
                }}
                onKeyDown={(event) => {
                  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                  event.preventDefault();
                  const next =
                    event.key === 'Home'
                      ? 'expense'
                      : event.key === 'End'
                        ? 'income'
                        : direction === 'expense'
                          ? 'income'
                          : 'expense';
                  onDirectionChange(next);
                  document.getElementById('category-tab-' + next)?.focus();
                }}
              >
                {t('mobile.record.types.' + direction)}
              </button>
            ))}
          </div>
          <div
            id="category-manager-panel"
            className="categoryManagerPanel"
            role="tabpanel"
            aria-labelledby={'category-tab-' + defaultDirection}
          >
            <div className="categoryManagerToolbar">
              <label className="categoryManagerSearch">
                <span>{t('mobile.record.searchCategories')}</span>
                <input {...searchInput} placeholder={t('mobile.record.searchCategoriesPlaceholder')} />
              </label>
              <button type="button" className="mobilePrimaryButton" onClick={onCreate}>
                <Plus size={18} aria-hidden="true" />
                {t('mobile.categories.create')}
              </button>
            </div>
            {visible.length ? (
              <div className="categoryManagerDirection">
                <ul className="categoryManagerTree">
                  {visible.map((node) => (
                    <CategoryTreeNode
                      key={node.category.id}
                      node={node}
                      expanded={expanded}
                      onToggle={toggle}
                      onEdit={onEdit}
                      searching={Boolean(normalizedQuery)}
                    />
                  ))}
                </ul>
              </div>
            ) : (
              <p className="emptyState">{t('mobile.categories.empty')}</p>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function CategoryTreeNode({
  node,
  expanded,
  onToggle,
  onEdit,
  searching,
}: {
  node: CategoryNode;
  expanded: Set<string>;
  onToggle: (id: string) => void;
  onEdit: (id: string) => void;
  searching: boolean;
}) {
  const { t } = useTranslation();
  const { category, children } = node;
  const open = searching || expanded.has(category.id);
  return (
    <li>
      <div className="categoryTreeRow">
        {children.length ? (
          <button
            type="button"
            className="categoryTreeToggle"
            aria-expanded={open}
            aria-label={t(open ? 'mobile.categories.collapse' : 'mobile.categories.expand', { name: category.name })}
            onClick={() => onToggle(category.id)}
            disabled={searching}
          >
            {open ? <ChevronDown size={18} aria-hidden="true" /> : <ChevronRight size={18} aria-hidden="true" />}
          </button>
        ) : (
          <span className="categoryTreeSpacer" />
        )}
        <button
          type="button"
          className={`categoryTreeEdit${category.archived ? ' categoryArchived' : ''}`}
          aria-label={t('mobile.categories.editNamed', { name: category.name })}
          onClick={() => onEdit(category.id)}
        >
          <span>{category.name}</span>
          {category.archived ? <small>{t('mobile.categories.archived')}</small> : null}
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      </div>
      {children.length && open ? (
        <ul className="categoryManagerTree">
          {children.map((child) => (
            <CategoryTreeNode
              key={child.category.id}
              node={child}
              expanded={expanded}
              onToggle={onToggle}
              onEdit={onEdit}
              searching={searching}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

// Build parent options from matching transaction directions, excluding descendants and the current category.
function parentOptions(categories: Category[], direction: CategoryDirection, categoryId?: string) {
  const result: Array<{ id: string; label: string }> = [];
  function visit(nodes: CategoryNode[], ancestors: string[]) {
    for (const node of nodes) {
      if (node.category.id === categoryId) continue;
      const path = [...ancestors, node.category.name];
      if (node.category.direction === direction) {
        result.push({ id: node.category.id, label: path.join(' / ') });
        visit(node.children, path);
      }
    }
  }
  visit(buildForest(categories), []);
  return result;
}

function CategoryEditor({
  category,
  categories,
  defaultDirection,
  isBusy,
  onCreateCategory,
  onUpdateCategory,
  onBack,
}: {
  category?: Category;
  categories: Category[];
  defaultDirection: CategoryDirection;
  isBusy: boolean;
  onCreateCategory: (input: CategoryCreateInput) => Promise<boolean>;
  onUpdateCategory: (categoryId: string, input: CategoryUpdateInput) => Promise<boolean>;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<CategoryDraft>(() => ({
    archived: category?.archived ?? false,
    direction: category?.direction ?? defaultDirection,
    name: category?.name ?? '',
    parentId: category?.parentId ?? '',
  }));
  const nameInput = useImeInput(draft.name, (name) => setDraft((current) => ({ ...current, name })));
  const parents = parentOptions(categories, draft.direction, category?.id);
  const hasChildren = category ? categories.some((item) => item.parentId === category.id) : false;
  const hasChanges =
    !category ||
    draft.name.trim() !== category.name ||
    draft.direction !== category.direction ||
    draft.archived !== category.archived ||
    draft.parentId !== (category.parentId ?? '');
  const canSave = Boolean(draft.name.trim()) && hasChanges && !isBusy;

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSave) return;
    if (category) {
      await onUpdateCategory(category.id, {
        archived: draft.archived,
        direction: draft.direction,
        ...(draft.name.trim() !== category.name ? { name: draft.name.trim() } : {}),
        parentId: draft.parentId,
      });
    } else if (
      await onCreateCategory({
        name: draft.name.trim(),
        direction: draft.direction,
        ...(draft.parentId ? { parentId: draft.parentId } : {}),
      })
    ) {
      onBack();
    }
  }
  const nameLabel = category ? t('mobile.categories.nameFor', { name: category.name }) : t('mobile.categories.name');
  const directionLabel = category
    ? t('mobile.categories.directionFor', { name: category.name })
    : t('mobile.categories.direction');
  return (
    <form
      className="categoryEditorForm"
      aria-label={t(category ? 'mobile.categories.edit' : 'mobile.categories.create')}
      onSubmit={handleSave}
    >
      <label>
        <span>{nameLabel}</span>
        <input
          aria-label={nameLabel}
          maxLength={120}
          {...nameInput}
          placeholder={t('mobile.categories.namePlaceholder')}
          disabled={isBusy}
        />
      </label>
      <label>
        <span>{directionLabel}</span>
        <SearchSelect
          aria-label={directionLabel}
          value={draft.direction}
          disabled={isBusy || hasChildren}
          onChange={(event) =>
            setDraft((current) => ({ ...current, direction: event.target.value as CategoryDirection, parentId: '' }))
          }
        >
          <option value="expense">{t('mobile.record.types.expense')}</option>
          <option value="income">{t('mobile.record.types.income')}</option>
        </SearchSelect>
      </label>
      {hasChildren ? <small>{t('mobile.categories.directionLocked')}</small> : null}
      <label>
        <span>{t('mobile.categories.parent')}</span>
        <SearchSelect
          aria-label={t('mobile.categories.parent')}
          value={draft.parentId}
          disabled={isBusy}
          onChange={(event) => setDraft((current) => ({ ...current, parentId: event.target.value }))}
        >
          <option value="">{t('mobile.categories.noParent')}</option>
          {parents.map((parent) => (
            <option key={parent.id} value={parent.id}>
              {parent.label}
            </option>
          ))}
        </SearchSelect>
      </label>
      <div className="categoryEditorActions">
        {category ? (
          <button
            type="button"
            className="mobileSecondaryButton"
            disabled={isBusy}
            onClick={() => setDraft((current) => ({ ...current, archived: !current.archived }))}
          >
            {draft.archived ? <RotateCcw size={16} aria-hidden="true" /> : <Archive size={16} aria-hidden="true" />}
            {draft.archived ? t('mobile.categories.restore') : t('mobile.categories.archive')}
          </button>
        ) : null}
        <button type="submit" className="mobilePrimaryButton" disabled={!canSave}>
          <Save size={16} aria-hidden="true" />
          {t(category ? 'mobile.categories.save' : 'mobile.categories.create')}
        </button>
      </div>
    </form>
  );
}
