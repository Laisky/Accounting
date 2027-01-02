import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createCategory,
  fetchCategories,
  fetchCategoryShortcuts,
  type CategoryShortcutDirection,
  updateCategory,
  type Category,
  type CategoryCreateInput,
  type CategoryUpdateInput,
} from '@/lib/api/ledger';
import { queryKeys } from './queryKeys';

// useCategoriesQuery loads a book's categories through the shared Query cache.
export function useCategoriesQuery(bookId: string | undefined) {
  const { t } = useTranslation();
  return useQuery({
    enabled: Boolean(bookId),
    staleTime: 5 * 60_000,
    queryFn: () => fetchCategories(bookId ?? ''),
    queryKey: queryKeys.categories.list(bookId ?? 'none'),
    select: (categories) =>
      categories.map((category) =>
        category.catalogKey
          ? { ...category, name: t(`categoryCatalog.${category.catalogKey}`, { defaultValue: category.name }) }
          : category,
      ),
  });
}

export function useCategoryShortcutsQuery(bookId: string | undefined, direction: CategoryShortcutDirection) {
  return useQuery({
    enabled: Boolean(bookId),
    queryFn: ({ signal }) => fetchCategoryShortcuts(bookId ?? '', direction, signal),
    queryKey: ['books', bookId ?? 'none', 'categories', 'shortcuts', direction],
  });
}

// useCreateCategoryMutation creates a category and refreshes the book's category list.
export function useCreateCategoryMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ bookId, input }: { bookId: string; input: CategoryCreateInput }): Promise<Category> =>
      createCategory(bookId, input),
    onSuccess: (_category, { bookId }) => {
      void queryClient.invalidateQueries({ queryKey: ['books', bookId, 'categories'] });
      void queryClient.invalidateQueries({ queryKey: ['reports', bookId] });
    },
  });
}

// useUpdateCategoryMutation patches a category and refreshes the book's category list.
export function useUpdateCategoryMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      bookId,
      categoryId,
      input,
    }: {
      bookId: string;
      categoryId: string;
      input: CategoryUpdateInput;
    }): Promise<Category> => updateCategory(bookId, categoryId, input),
    onSuccess: (_category, { bookId }) => {
      void queryClient.invalidateQueries({ queryKey: ['books', bookId, 'categories'] });
      void queryClient.invalidateQueries({ queryKey: ['reports', bookId] });
    },
  });
}
