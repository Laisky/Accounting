import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { EntityLink } from '@/components/EntityLink';
import { ConfirmDialog } from '@/components/ui';
import { useNotice } from '@/contexts/NoticeContext';
import { useSession } from '@/contexts/SessionContext';
import { useBookMembersQuery } from '@/hooks/useBookMembers';
import { useBookSubjectsQuery, useBookSubjectMutations } from '@/hooks/useBookSubjects';
import type { BookListItem, BookMember, BookSubject, BookSubjectUpdateInput } from '@/lib/api/ledger';
import './book-subjects.css';

export function BookSubjectsView({ book }: { book?: BookListItem }) {
  const { t } = useTranslation();
  const { notifyStatus, notifyError } = useNotice();
  const subjects = useBookSubjectsQuery(book?.id);
  const members = useBookMembersQuery(book?.id);
  const mutations = useBookSubjectMutations(book?.id ?? '');
  const [name, setName] = useState('');
  const [linkedMemberUserId, setLinkedMemberUserId] = useState('');
  const [archiving, setArchiving] = useState<BookSubject | null>(null);
  const canManage = book?.role === 'owner' || book?.role === 'administrator';
  const busy = mutations.create.isPending || mutations.update.isPending;

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage || busy || !name.trim()) return;
    try {
      await mutations.create.mutateAsync({ name: name.trim(), linkedMemberUserId: linkedMemberUserId || null });
      setName('');
      setLinkedMemberUserId('');
      notifyStatus(t('mobile.subjects.created'));
    } catch {
      notifyError(t('mobile.subjects.error'));
    }
  }

  async function update(subject: BookSubject, input: BookSubjectUpdateInput) {
    try {
      await mutations.update.mutateAsync({ subjectId: subject.id, input });
      notifyStatus(t('mobile.subjects.updated'));
    } catch {
      notifyError(t('mobile.subjects.error'));
    }
  }

  if (!book) return null;

  return (
    <article className="accountSection bookSubjects" id="book-subjects" aria-label={t('mobile.subjects.title')}>
      <header className="accountSectionHeader bookMemberHeader">
        <span>
          {t('mobile.subjects.title')} <small>({subjects.data?.length ?? 0})</small>
        </span>
      </header>
      <p className="bookMemberHint">{t('mobile.subjects.description')}</p>
      {subjects.isError ? (
        <p className="bookMemberHint" role="alert">
          {t('mobile.subjects.error')}
        </p>
      ) : null}
      <div className="subjectRows">
        {subjects.data?.length ? (
          subjects.data.map((subject) => (
            <SubjectRow
              key={subject.id + ':' + subject.updatedAt}
              subject={subject}
              members={members.data ?? []}
              canManage={canManage}
              busy={busy}
              onUpdate={(input) => void update(subject, input)}
              onArchive={() => setArchiving(subject)}
            />
          ))
        ) : (
          <p className="bookMemberHint">{t('mobile.subjects.empty')}</p>
        )}
      </div>
      {canManage ? (
        <form className="accountCreateForm" aria-label={t('mobile.subjects.create')} onSubmit={create}>
          <h2 className="accountFormTitle">{t('mobile.subjects.create')}</h2>
          <label>
            <span>{t('mobile.subjects.name')}</span>
            <input value={name} maxLength={120} onChange={(event) => setName(event.target.value)} disabled={busy} />
          </label>
          <MemberSelection
            members={members.data ?? []}
            value={linkedMemberUserId}
            onChange={setLinkedMemberUserId}
            busy={busy}
          />
          <button type="submit" disabled={busy || !name.trim()}>
            {t('mobile.subjects.create')}
          </button>
        </form>
      ) : null}
      <ConfirmDialog
        open={Boolean(archiving)}
        title={t('mobile.subjects.archive')}
        description={t('mobile.subjects.archiveConfirm', { name: archiving?.name })}
        confirmLabel={t('mobile.subjects.archive')}
        onConfirm={() => {
          if (archiving && !busy) {
            void update(archiving, { archived: true });
            setArchiving(null);
          }
        }}
        onCancel={() => setArchiving(null)}
      />
    </article>
  );
}

function linkedMemberLabel(
  member: BookMember,
  currentUserId: string,
  t: (key: string, options?: { id: string }) => string,
) {
  if (member.displayName && member.displayName !== member.userId) return member.displayName;
  return member.userId === currentUserId
    ? t('mobile.subjects.yourAccount')
    : t('mobile.subjects.memberAccount', { id: member.userId.slice(-8) });
}

function MemberSelection({
  members,
  value,
  onChange,
  busy,
}: {
  members: BookMember[];
  value: string;
  onChange: (value: string) => void;
  busy: boolean;
}) {
  const { t } = useTranslation();
  const { actor } = useSession();
  return (
    <label>
      <span>{t('mobile.subjects.linkedMember')}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)} disabled={busy}>
        <option value="">{t('mobile.subjects.unlinked')}</option>
        {members.map((member) => (
          <option key={member.userId} value={member.userId}>
            {linkedMemberLabel(member, actor.userId, t)}
          </option>
        ))}
      </select>
    </label>
  );
}

function SubjectRow({
  subject,
  members,
  canManage,
  busy,
  onUpdate,
  onArchive,
}: {
  subject: BookSubject;
  members: BookMember[];
  canManage: boolean;
  busy: boolean;
  onUpdate: (input: BookSubjectUpdateInput) => void;
  onArchive: () => void;
}) {
  const { t } = useTranslation();
  const { actor } = useSession();
  const [name, setName] = useState(subject.name);
  const [link, setLink] = useState(subject.linkedMemberUserId ?? '');
  const linked = members.find((member) => member.userId === subject.linkedMemberUserId);
  const changed = name.trim() !== subject.name || link !== (subject.linkedMemberUserId ?? '');
  return (
    <section className="subjectRow" aria-label={subject.name}>
      <div className="subjectHeading">
        <strong>
          <EntityLink kind="subject" value={subject.id} bookId={subject.bookId}>
            {subject.name}
          </EntityLink>
        </strong>
        {subject.archived ? <small>{t('mobile.subjects.archived')}</small> : null}
      </div>
      <span className="bookMemberHint">
        {linked ? linkedMemberLabel(linked, actor.userId, t) : t('mobile.subjects.unlinked')}
      </span>
      {canManage ? (
        <form
          className="accountCreateForm subjectEditForm"
          onSubmit={(event) => {
            event.preventDefault();
            if (!name.trim() || busy || !changed) return;
            onUpdate({
              ...(name.trim() !== subject.name ? { name: name.trim() } : {}),
              ...(link !== (subject.linkedMemberUserId ?? '') ? { linkedMemberUserId: link || null } : {}),
            });
          }}
        >
          <label>
            <span>{t('mobile.subjects.name')}</span>
            <input maxLength={120} value={name} onChange={(event) => setName(event.target.value)} disabled={busy} />
          </label>
          <MemberSelection members={members} value={link} onChange={setLink} busy={busy} />
          <button type="submit" disabled={!changed || !name.trim() || busy}>
            {t('mobile.subjects.save')}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={subject.archived ? () => onUpdate({ archived: false }) : onArchive}
          >
            {t(subject.archived ? 'mobile.subjects.restore' : 'mobile.subjects.archive')}
          </button>
        </form>
      ) : null}
    </section>
  );
}
