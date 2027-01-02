import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { useBook } from '@/contexts/BookContext';
import { useNotice } from '@/contexts/NoticeContext';
import { ImportPreviewView } from '@/features/mobile/ImportPreviewView';
import { useShellOutlet } from '@/features/shell/shellOutlet';
import { useBookSubjectsQuery } from '@/hooks/useBookSubjects';
import { useCreateBookMutation } from '@/hooks/useBooks';
import { queryKeys } from '@/hooks/queryKeys';
import type { ImportApplyResponse } from '@/lib/api/imports';

// ImportsRoute wires the import preview/apply flow to book hooks and refreshes affected caches.
function ImportsRoute() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { books, selectedBookId, setSelectedBookId, bookCurrency, displayCurrency } = useBook();
  const { notifyStatus } = useNotice();
  const activeBook = useRef(selectedBookId);
  useEffect(() => {
    activeBook.current = selectedBookId;
  }, [selectedBookId]);
  const { setProcessing } = useShellOutlet();
  const subjects = useBookSubjectsQuery(selectedBookId).data ?? [];
  const createBook = useCreateBookMutation();

  // handleCreateBook creates a destination book for an import batch and selects it.
  async function handleCreateBook(name: string): Promise<string> {
    const book = await createBook.mutateAsync({
      name,
      reportingCurrency: bookCurrency || displayCurrency || 'USD',
    });
    setSelectedBookId(book.id);
    return book.id;
  }

  // handleApplied refreshes every cache an applied import can touch.
  function handleApplied(result: ImportApplyResponse) {
    const { bookId } = result;
    if (result.newlyImportedCount > 0 && activeBook.current === bookId)
      notifyStatus(
        result.status === 'partial'
          ? t('imports.stage.partialApplied', { imported: result.newlyImportedCount, pending: result.pendingCount })
          : t('imports.stage.applyComplete'),
      );
    void queryClient.invalidateQueries({ queryKey: ['books', bookId, 'entries'] });
    void queryClient.invalidateQueries({ queryKey: ['books', bookId, 'categories'] });
    void queryClient.invalidateQueries({ queryKey: ['accounts'] });
    void queryClient.invalidateQueries({ queryKey: queryKeys.books.subjects(bookId) });
    void queryClient.invalidateQueries({ queryKey: ['books', 'list'] });
    void queryClient.invalidateQueries({ queryKey: queryKeys.ledger.summary() });
    void queryClient.invalidateQueries({ queryKey: ['reports'] });
    void queryClient.invalidateQueries({ queryKey: ['imports', 'account-plan'] });
  }

  return (
    <ImportPreviewView
      books={books}
      subjects={subjects}
      onApplied={handleApplied}
      onCreateBook={handleCreateBook}
      onProcessingChange={setProcessing}
      selectedBookId={selectedBookId}
      setSelectedBookId={setSelectedBookId}
    />
  );
}

export default ImportsRoute;
