import { ChevronDown, Grid2X2, Search, Settings2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type Category } from '@/lib/api/ledger';
import { useImeInput } from '@/hooks/useImeInput';
import { buildCategoryGroups, categoryIcon, type CategoryShortcut } from './recordEntryUtils';

export function RecordFrequentCategories({
  shortcuts,
  selectedId,
  canManage,
  scrollKey,
  onSelect,
  onAll,
  onManage,
}: {
  shortcuts: CategoryShortcut[];
  selectedId?: string;
  canManage: boolean;
  scrollKey: string;
  onSelect: (category: Category) => void;
  onAll: () => void;
  onManage: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="categoryShortcutGrid" role="group" aria-label={t('mobile.record.categoryShortcuts')}>
      <div className="categoryShortcutHeader">
        <strong>
          {t('mobile.record.frequentCategories')} <small>{shortcuts.length}</small>
        </strong>
        <div className="categoryShortcutActions">
          <button
            type="button"
            className="categoryAllShortcut"
            aria-label={t('mobile.record.allCategories')}
            onClick={onAll}
          >
            <Grid2X2 size={18} aria-hidden="true" />
          </button>
          {canManage ? (
            <button
              type="button"
              className="categoryAllShortcut categoryManageShortcut"
              aria-label={t('mobile.record.manageCategories')}
              onClick={onManage}
            >
              <Settings2 size={18} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>
      <div className="categoryShortcutScroll" key={scrollKey}>
        {shortcuts.map(({ category }) => (
          <button
            key={category.id}
            type="button"
            className={selectedId === category.id ? 'categoryShortcutActive' : ''}
            data-action-hint={category.name}
            aria-pressed={selectedId === category.id}
            onClick={() => onSelect(category)}
          >
            <span>{categoryIcon(category.catalogKey ?? category.name)}</span>
            <b>{category.name}</b>
          </button>
        ))}
      </div>
    </div>
  );
}

// CategorySheet shows selectable categories; administration is a separate dialog mode.
export function RecordCategorySheet({
  canManageCategories,
  categories,
  onManage,
  onSelectCategory,
  selectedCategoryId,
  sourceCategories,
}: {
  canManageCategories: boolean;
  categories: Category[];
  onManage: () => void;
  onSelectCategory: (category: Category) => void;
  selectedCategoryId: string;
  sourceCategories: Category[];
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const searchInput = useImeInput(query, setQuery);
  const normalizedQuery = query.trim().toLowerCase();
  const visibleCategories = normalizedQuery
    ? categories.filter((category) => category.name.toLowerCase().includes(normalizedQuery))
    : categories;
  const groups = buildCategoryGroups(visibleCategories, sourceCategories, t);

  return (
    <div className="categorySheet">
      {canManageCategories ? (
        <button type="button" className="mobileSecondaryButton categorySheetManageAction" onClick={onManage}>
          <Settings2 size={18} aria-hidden="true" />
          {t('mobile.record.manageCategories')}
        </button>
      ) : null}
      <label className="categorySheetSearch">
        <Search size={18} aria-hidden="true" />
        <input
          aria-label={t('mobile.record.searchCategories')}
          placeholder={t('mobile.record.searchCategoriesPlaceholder')}
          {...searchInput}
        />
      </label>

      <div className="categorySheetBody">
        {groups.length ? (
          groups.map((group) => (
            <details
              className="categorySheetGroup"
              key={group.id + ':' + normalizedQuery}
              open={Boolean(normalizedQuery)}
            >
              <summary>
                <span>{categoryIcon(group.iconKey ?? group.title)}</span>
                <b>{group.title}</b>
                <ChevronDown className="categorySheetChevron" size={18} aria-hidden="true" />
              </summary>
              <div className="categorySheetList">
                {group.categories.map((category) => (
                  <button
                    key={category.id}
                    type="button"
                    className={
                      category.id === selectedCategoryId
                        ? 'categorySheetItem categorySheetItemActive'
                        : 'categorySheetItem'
                    }
                    onClick={() => onSelectCategory(category)}
                  >
                    <span>{categoryIcon(category.catalogKey ?? category.name)}</span>
                    <b>{category.name}</b>
                  </button>
                ))}
              </div>
            </details>
          ))
        ) : (
          <p className="categorySheetEmpty">{t('mobile.categories.empty')}</p>
        )}
      </div>
    </div>
  );
}
