import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createBookSubject,
  fetchBookSubjects,
  updateBookSubject,
  type BookSubject,
  type BookSubjectCreateInput,
  type BookSubjectUpdateInput,
} from '@/lib/api/ledger';
import { queryKeys } from './queryKeys';

// Subjects are ledger attribution data independent of authenticated membership.
export function useBookSubjectsQuery(bookId: string | undefined) {
  return useQuery({
    enabled: Boolean(bookId),
    queryFn: ({ signal }) => fetchBookSubjects(bookId ?? '', signal),
    staleTime: 5 * 60_000,
    queryKey: queryKeys.books.subjects(bookId ?? 'none'),
  });
}

export function useBookSubjectMutations(bookId: string) {
  const queryClient = useQueryClient();
  const refresh = (subject: BookSubject) => {
    queryClient.setQueryData<BookSubject[]>(queryKeys.books.subjects(bookId), (current) =>
      current ? [...current.filter((item) => item.id !== subject.id), subject] : current,
    );
    void queryClient.invalidateQueries({ queryKey: queryKeys.books.subjects(bookId) });
    void queryClient.invalidateQueries({ queryKey: ['reports'] });
  };
  return {
    create: useMutation({
      mutationFn: (input: BookSubjectCreateInput) => createBookSubject(bookId, input),
      onSuccess: refresh,
    }),
    update: useMutation({
      mutationFn: ({ subjectId, input }: { subjectId: string; input: BookSubjectUpdateInput }) =>
        updateBookSubject(bookId, subjectId, input),
      onSuccess: refresh,
    }),
  };
}
