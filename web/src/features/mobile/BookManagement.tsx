import { SearchSelect } from '@/components/ui/SearchSelect';
import { useNavigate } from 'react-router';
import { withBook } from '@/lib/routeQuery';
import { subjectMemberLabel } from './subject-member-label';
import { CircleUserRound } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ConfirmDialog } from '@/components/ui';
import { useBook } from '@/contexts/BookContext';
import { useNotice } from '@/contexts/NoticeContext';
import { useSession } from '@/contexts/SessionContext';
import { useBookMemberMutations, useBookMembersQuery } from '@/hooks/useBookMembers';
import type { useCreateBookMutation } from '@/hooks/useBooks';
import type { BookListItem, BookMember, BookMemberCreateInput, BookMemberRole } from '@/lib/api/ledger';
import { supportedCurrencies } from '@/lib/money';

const assignableRoles: BookMemberCreateInput['role'][] = ['member', 'viewer', 'administrator'];

export function CreateBookForm({
  defaultCurrency,
  isBusy,
  createBook,
}: {
  defaultCurrency: string;
  isBusy: boolean;
  createBook: ReturnType<typeof useCreateBookMutation>;
}) {
  const { t } = useTranslation();
  const { setSelectedBookId } = useBook();
  const navigate = useNavigate();
  const { notifyError, notifyStatus } = useNotice();
  const [name, setName] = useState('');
  const [currency, setCurrency] = useState(defaultCurrency);
  const canCreate = Boolean(name.trim()) && !isBusy;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canCreate) return;
    try {
      const book = await createBook.mutateAsync({ name: name.trim(), reportingCurrency: currency });
      setSelectedBookId(book.id);
      navigate(withBook('/accounts?section=ledger', book.id));
      setName('');
      notifyStatus(t('mobile.accounts.bookCreated'));
    } catch {
      notifyError(t('mobile.accounts.bookCreateFailed'));
    }
  }

  return (
    <form className="accountCreateForm" aria-label={t('mobile.accounts.createBook')} onSubmit={handleSubmit}>
      <h2 className="accountFormTitle">{t('mobile.accounts.createBook')}</h2>
      <label>
        <span>{t('mobile.accounts.newBookName')}</span>
        <input maxLength={120} value={name} onChange={(event) => setName(event.target.value)} disabled={isBusy} />
      </label>
      <label>
        <span>{t('mobile.accounts.reportingCurrency')}</span>
        <SearchSelect
          aria-label={t('mobile.accounts.reportingCurrency')}
          value={currency}
          onChange={(event) => setCurrency(event.target.value)}
          disabled={isBusy}
        >
          {supportedCurrencies.map((code) => (
            <option key={code} value={code}>
              {code}
            </option>
          ))}
        </SearchSelect>
      </label>
      <button type="submit" disabled={!canCreate}>
        {t('mobile.accounts.createBook')}
      </button>
    </form>
  );
}

export function BookMembersView({ book }: { book?: BookListItem }) {
  const { t } = useTranslation();
  const { actor } = useSession();
  const { notifyError, notifyStatus } = useNotice();
  const query = useBookMembersQuery(book?.id);
  const members = query.data ?? [];
  const mutations = useBookMemberMutations(book?.id ?? '');
  const [uid, setUid] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<BookMemberCreateInput['role']>('member');
  const [removing, setRemoving] = useState<BookMember | null>(null);
  const canManage = book?.role === 'owner' || book?.role === 'administrator';
  const busy = mutations.add.isPending || mutations.update.isPending || mutations.remove.isPending;
  const duplicate = members.some((member) => member.userId === uid.trim());

  async function addMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage || !uid.trim() || duplicate || busy) return;
    try {
      await mutations.add.mutateAsync({ userId: uid.trim(), displayName: name.trim() || undefined, role });
      setUid('');
      setName('');
      setRole('member');
      notifyStatus(t('mobile.accounts.memberAdded'));
    } catch {
      notifyError(t('mobile.accounts.memberUpdateFailed'));
    }
  }

  async function updateRole(member: BookMember, newRole: BookMemberRole) {
    try {
      await mutations.update.mutateAsync({ userId: member.userId, role: newRole });
      notifyStatus(t('mobile.accounts.memberUpdated'));
    } catch {
      notifyError(t('mobile.accounts.memberUpdateFailed'));
    }
  }

  async function confirmRemoval() {
    if (!removing || busy) return;
    try {
      await mutations.remove.mutateAsync(removing.userId);
      notifyStatus(t('mobile.accounts.memberRemoved'));
    } catch {
      notifyError(t('mobile.accounts.memberUpdateFailed'));
    } finally {
      setRemoving(null);
    }
  }

  return (
    <article className="accountSection accountSectionOpen bookMembers" aria-label={t('mobile.accounts.bookMembers')}>
      <header className="accountSectionHeader bookMemberHeader">
        <span>
          {t('mobile.accounts.bookMembers')} <small>({members.length})</small>
        </span>
      </header>
      <p className="bookMemberHint">{t('mobile.accounts.membersExplanation')}</p>
      {query.isError ? (
        <p className="bookMemberHint" role="alert">
          {t('mobile.accounts.membersLoadFailed')}
        </p>
      ) : null}
      <ul>
        {members.length ? (
          members.map((member) => (
            <li key={`${member.bookId}:${member.userId}`}>
              <span className="accountRowIcon">
                <CircleUserRound size={20} />
              </span>
              <div>
                <strong>{subjectMemberLabel(member, actor, t)}</strong>
              </div>
              <b>{t('mobile.accounts.roles.' + member.role, { defaultValue: member.role })}</b>
              {canManage && member.role !== 'owner' && member.userId !== actor.userId ? (
                <MemberRoleForm
                  key={member.role}
                  member={member}
                  busy={busy}
                  updateRole={updateRole}
                  remove={() => setRemoving(member)}
                />
              ) : null}
            </li>
          ))
        ) : (
          <li className="accountEmptyRow">{t('mobile.accounts.noMembers')}</li>
        )}
      </ul>
      {canManage ? (
        <form
          className="accountCreateForm bookMemberInvite"
          aria-label={t('mobile.accounts.addMember')}
          onSubmit={addMember}
        >
          <h2 className="accountFormTitle">{t('mobile.accounts.addMember')}</h2>
          <label>
            <span>{t('mobile.accounts.memberUid')}</span>
            <input
              aria-label={t('mobile.accounts.memberUid')}
              aria-describedby="book-member-uid-hint"
              value={uid}
              onChange={(event) => setUid(event.target.value)}
              disabled={busy}
              maxLength={128}
            />
            <small id="book-member-uid-hint" className="bookMemberHint">
              {t('mobile.accounts.memberUidHint')}
            </small>
          </label>
          <label>
            <span>{t('mobile.accounts.memberDisplayName')}</span>
            <input value={name} onChange={(event) => setName(event.target.value)} disabled={busy} maxLength={120} />
          </label>
          <label>
            <span>{t('mobile.accounts.memberRole')}</span>
            <SearchSelect
              aria-label={t('mobile.accounts.memberRole')}
              value={role}
              onChange={(event) => setRole(event.target.value as BookMemberCreateInput['role'])}
              disabled={busy}
            >
              {assignableRoles.map((value) => (
                <option key={value} value={value}>
                  {t('mobile.accounts.roles.' + value)}
                </option>
              ))}
            </SearchSelect>
          </label>
          <button type="submit" disabled={!uid.trim() || duplicate || busy}>
            {t('mobile.accounts.addMember')}
          </button>
        </form>
      ) : null}
      <ConfirmDialog
        open={Boolean(removing)}
        destructive
        title={t('mobile.accounts.removeMember')}
        description={t('mobile.accounts.removeMemberDescription', {
          name: removing ? subjectMemberLabel(removing, actor, t) : '',
        })}
        confirmLabel={t('mobile.accounts.removeMember')}
        onConfirm={() => void confirmRemoval()}
        onCancel={() => {
          if (!busy) setRemoving(null);
        }}
      />
    </article>
  );
}

function MemberRoleForm({
  member,
  busy,
  updateRole,
  remove,
}: {
  member: BookMember;
  busy: boolean;
  updateRole: (member: BookMember, role: BookMemberRole) => Promise<void>;
  remove: () => void;
}) {
  const { t } = useTranslation();
  const [role, setRole] = useState(member.role as BookMemberRole);
  return (
    <form
      className="accountCreateForm bookMemberActions"
      onSubmit={(event) => {
        event.preventDefault();
        if (busy || role === member.role) return;
        void updateRole(member, role);
      }}
    >
      <label>
        <span>{t('mobile.accounts.memberRole')}</span>
        <SearchSelect
          aria-label={t('mobile.accounts.memberRole')}
          value={role}
          onChange={(event) => setRole(event.target.value as BookMemberRole)}
          disabled={busy}
        >
          {assignableRoles.map((value) => (
            <option key={value} value={value}>
              {t('mobile.accounts.roles.' + value)}
            </option>
          ))}
        </SearchSelect>
      </label>
      <button type="submit" disabled={busy || role === member.role}>
        {t('mobile.accounts.saveMemberRole')}
      </button>
      <button type="button" onClick={remove} disabled={busy}>
        {t('mobile.accounts.removeMember')}
      </button>
    </form>
  );
}
