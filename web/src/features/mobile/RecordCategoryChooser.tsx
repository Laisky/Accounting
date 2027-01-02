import { Search, Settings2, Star } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Category } from '@/lib/api/ledger';
import { useImeInput } from '@/hooks/useImeInput';
import { buildCategoryGroups, categoryIcon, type CategoryShortcut } from './recordEntryUtils';
import { PickerGroup } from './PickerGroup';

type Props = {
  categories: Category[];
  sourceCategories: Category[];
  shortcuts?: CategoryShortcut[];
  selectedId?: string;
  canManage: boolean;
  onSelect: (category: Category) => void;
  onManage: () => void;
};

// The inline Record browser and the old deep-linked picker use the same
// local reference-data search and disclosure controls.
export function RecordCategoryBrowser({
  categories,
  sourceCategories,
  shortcuts = [],
  selectedId,
  canManage,
  onSelect,
  onManage,
}: Props) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const searchInput = useImeInput(query, setQuery);
  const match = query.trim().toLocaleLowerCase();
  const groups = buildCategoryGroups(categories, sourceCategories, t).flatMap((group) => {
    if (!match || group.title.toLocaleLowerCase().includes(match)) return [group];
    const matching = group.categories.filter((category) => category.name.toLocaleLowerCase().includes(match));
    return matching.length ? [{ ...group, categories: matching }] : [];
  });
  function renderOptions(items: Category[], frequent = false) {
    return (
      <div className={frequent ? 'categoryShortcutScroll' : 'categorySheetList'}>
        {items.map((category) => (
          <button
            key={category.id}
            type="button"
            className={
              frequent
                ? selectedId === category.id
                  ? 'categoryShortcutActive'
                  : ''
                : 'categorySheetItem' + (selectedId === category.id ? ' categorySheetItemActive' : '')
            }
            data-action-hint={category.name}
            aria-pressed={selectedId === category.id}
            onClick={() => onSelect(category)}
          >
            <span>{categoryIcon(category.catalogKey ?? category.name)}</span>
            <b>{category.name}</b>
          </button>
        ))}
      </div>
    );
  }
  return (
    <div
      className="categoryShortcutGrid recordCategoryBrowser"
      role="group"
      aria-label={t('mobile.record.categoryShortcuts')}
    >
      <div className="categoryShortcutHeader">
        <label className="categorySheetSearch">
          <Search size={18} aria-hidden="true" />
          <input
            aria-label={t('mobile.record.searchCategories')}
            placeholder={t('mobile.record.searchCategoriesPlaceholder')}
            {...searchInput}
          />
        </label>
        {canManage ? (
          <div className="categoryShortcutActions">
            <button
              type="button"
              className="categoryAllShortcut categoryManageShortcut"
              aria-label={t('mobile.record.manageCategories')}
              onClick={onManage}
            >
              <Settings2 size={18} aria-hidden="true" />
            </button>
          </div>
        ) : null}
      </div>
      <div className="recordCategoryBrowserScroll" key={match}>
        {!match && shortcuts.length ? (
          <PickerGroup
            label={t('mobile.record.frequentCategories')}
            icon={<Star size={18} aria-hidden="true" />}
            count={shortcuts.length}
            open
            className="categoryFrequentGroup"
          >
            {renderOptions(
              shortcuts.map((item) => item.category),
              true,
            )}
          </PickerGroup>
        ) : null}
        {groups.map((group) => (
          <PickerGroup
            key={group.id}
            label={group.title}
            icon={categoryIcon(group.iconKey ?? group.title)}
            count={group.categories.length}
            open={Boolean(match)}
          >
            {renderOptions(group.categories)}
          </PickerGroup>
        ))}
        {!groups.length ? <p className="categorySheetEmpty">{t('mobile.categories.empty')}</p> : null}
      </div>
    </div>
  );
}
