import { useTranslation } from 'react-i18next';
import { useSession } from '@/contexts/SessionContext';
import { SearchSelect } from '@/components/ui/SearchSelect';
import type { BookMember } from '@/lib/api/ledger';
import { subjectMemberLabel } from './subject-member-label';

export function SubjectMemberSelection({
  members,
  value,
  onChange,
  busy,
  onOpen,
}: {
  members: BookMember[];
  value: string;
  onChange: (value: string) => void;
  busy: boolean;
  onOpen?: () => void;
}) {
  const { t } = useTranslation();
  const { actor } = useSession();
  return (
    <label>
      <span>{t('mobile.subjects.linkedMember')}</span>
      <SearchSelect
        aria-label={t('mobile.subjects.linkedMember')}
        value={value}
        disabled={busy}
        onOpen={onOpen}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">{t('mobile.subjects.unlinked')}</option>
        {members.map((member) => (
          <option key={member.userId} value={member.userId}>
            {subjectMemberLabel(member, actor, t)}
          </option>
        ))}
      </SearchSelect>
    </label>
  );
}
