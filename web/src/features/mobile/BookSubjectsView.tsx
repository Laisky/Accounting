import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { EntityLink } from '@/components/EntityLink';
import { useNotice } from '@/contexts/NoticeContext';
import { useSession } from '@/contexts/SessionContext';
import { useBookMembersQuery } from '@/hooks/useBookMembers';
import { useBookSubjectsQuery, useBookSubjectMutations } from '@/hooks/useBookSubjects';
import type { BookListItem, BookMember, BookSubject } from '@/lib/api/ledger';
import { subjectMemberLabel } from './subject-member-label';
import './book-subjects.css';

export function BookSubjectsView({ book }: { book?: BookListItem }) {
  const { t } = useTranslation();
  const { notifyStatus, notifyError } = useNotice();
  const subjects = useBookSubjectsQuery(book?.id);
  const members = useBookMembersQuery(book?.id);
  const mutations = useBookSubjectMutations(book?.id ?? '');
  const [name, setName] = useState('');
  const canManage = book?.role === 'owner' || book?.role === 'administrator';
  const busy = mutations.create.isPending || mutations.update.isPending;

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage || busy || !name.trim()) return;
    try {
      await mutations.create.mutateAsync({ name: name.trim(), linkedMemberUserId: null });
      setName('');
      notifyStatus(t('mobile.subjects.created'));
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
            <SubjectRow key={subject.id + ':' + subject.updatedAt} subject={subject} members={members.data ?? []} />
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
          <button type="submit" disabled={busy || !name.trim()}>
            {t('mobile.subjects.create')}
          </button>
        </form>
      ) : null}
    </article>
  );
}

function SubjectRow({ subject, members }: { subject: BookSubject; members: BookMember[] }) {
  const { t } = useTranslation();
  const { actor } = useSession();
  const linked = members.find((member) => member.userId === subject.linkedMemberUserId);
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
        {linked ? subjectMemberLabel(linked, actor, t) : t('mobile.subjects.unlinked')}
      </span>
    </section>
  );
}
