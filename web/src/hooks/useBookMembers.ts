import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  addBookMember,
  fetchBookMembers,
  removeBookMember,
  updateBookMemberRole,
  type BookMemberCreateInput,
  type BookMemberRole,
} from '@/lib/api/ledger';
import { queryKeys } from './queryKeys';

// useBookMembersQuery loads a book's explicit members through the shared Query cache.
export function useBookMembersQuery(bookId: string | undefined) {
  return useQuery({
    enabled: Boolean(bookId),
    queryFn: ({ signal }) => fetchBookMembers(bookId ?? '', signal),
    staleTime: 5 * 60_000,
    queryKey: queryKeys.books.members(bookId ?? 'none'),
  });
}

// useBookMemberMutations shares one invalidation policy for membership changes.
export function useBookMemberMutations(bookId: string) {
  const queryClient = useQueryClient();
  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['books', bookId, 'members'] }),
      queryClient.invalidateQueries({ queryKey: queryKeys.books.subjects(bookId) }),
      queryClient.invalidateQueries({ queryKey: ['books', 'list'] }),
      queryClient.invalidateQueries({ queryKey: queryKeys.ledger.summary() }),
    ]);
  };
  const add = useMutation({
    mutationFn: (input: BookMemberCreateInput) => addBookMember(bookId, input),
    onSuccess: refresh,
  });
  const update = useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: BookMemberRole }) =>
      updateBookMemberRole(bookId, userId, role),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: (userId: string) => removeBookMember(bookId, userId),
    onSuccess: refresh,
  });
  return { add, update, remove };
}
