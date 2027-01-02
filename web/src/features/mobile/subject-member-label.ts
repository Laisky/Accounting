import type { TFunction } from 'i18next';
import type { AuthActor } from '@/lib/api/auth';

export function subjectMemberLabel(member: { userId: string; displayName?: string }, actor: AuthActor, t: TFunction) {
  const name = member.displayName?.trim();
  if (name && name !== member.userId) return name;
  return member.userId === actor.userId
    ? actor.email || t('mobile.subjects.yourAccount')
    : t('mobile.subjects.memberAccount', { id: member.userId.slice(-8) });
}
