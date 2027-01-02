import type { BookSubject } from '@/lib/api/ledger';

// Historical attribution is a subject ID, independent of a transaction's audit actor.
export function subjectName(subjectId: string, subjects: BookSubject[], fallback: string): string {
  return subjects.find((subject) => subject.id === subjectId)?.name ?? fallback;
}
