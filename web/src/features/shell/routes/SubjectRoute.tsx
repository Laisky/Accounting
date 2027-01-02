import { type FormEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { ArrowLeft, BarChart3, List, Pencil, UserRound } from 'lucide-react';
import { Button, ConfirmDialog } from '@/components/ui';
import { LoadingOverlay } from '@/components/LoadingOverlay';
import { useBook } from '@/contexts/BookContext';
import { useNotice } from '@/contexts/NoticeContext';
import { useSession } from '@/contexts/SessionContext';
import { useBookMembersQuery } from '@/hooks/useBookMembers';
import { useBookSubjectsQuery, useBookSubjectMutations } from '@/hooks/useBookSubjects';
import { SubjectMemberSelection } from '@/features/mobile/SubjectMemberSelection';
import { subjectMemberLabel } from '@/features/mobile/subject-member-label';
import type { BookListItem, BookMember, BookSubject, BookSubjectUpdateInput } from '@/lib/api/ledger';
import '@/features/mobile/subject-detail.css';

function subjectPath(subjectId: string, bookId: string, editing = false) {
  return (
    '/subjects/' +
    encodeURIComponent(subjectId) +
    (editing ? '/edit' : '') +
    '?' +
    new URLSearchParams({ book: bookId }).toString()
  );
}

function safeReturnPath(state: unknown, fallback: string) {
  if (!state || typeof state !== 'object' || !('returnTo' in state)) return fallback;
  const value = (state as { returnTo?: unknown }).returnTo;
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') ? value : fallback;
}

// A subject identity is scoped to the explicitly requested book. Missing or unknown
// books never fall back to the first ledger, and loading never enables editing.
export default function SubjectRoute({ editing = false }: { editing?: boolean }) {
  const { t } = useTranslation();
  const { subjectId } = useParams();
  const [params] = useSearchParams();
  const requestedBook = params.get('book');
  const { selectedBook, isFoundationLoading } = useBook();
  const book = requestedBook && selectedBook?.id === requestedBook ? selectedBook : undefined;
  const subjects = useBookSubjectsQuery(book?.id);
  const members = useBookMembersQuery(book?.id);
  const subject = subjects.data?.find((item) => item.id === subjectId && item.bookId === book?.id);
  if (isFoundationLoading || (book && (subjects.isLoading || members.isLoading))) {
    return <LoadingOverlay active label={t('common.processing')} delayMs={0} fullScreen />;
  }
  if (!book || !subject || subjects.isError || members.isError) {
    return (
      <section className="subjectDetailPage" aria-label={t('mobile.subjects.detail')}>
        <p className="mobileSearchMessage" role="alert">
          {t('mobile.subjects.notFound')}
        </p>
        <Link
          className="ui-button ui-button-secondary"
          to={
            book
              ? '/accounts?' + new URLSearchParams({ book: book.id, section: 'subjects' }).toString()
              : '/accounts?section=subjects'
          }
        >
          {t('mobile.subjects.back')}
        </Link>
      </section>
    );
  }
  const canManage = book.role === 'owner' || book.role === 'administrator';
  if (editing && !canManage) return <Navigate replace to={subjectPath(subject.id, book.id)} />;
  return (
    <SubjectContent
      key={subject.id + ':' + subject.updatedAt + ':' + editing}
      subject={subject}
      book={book}
      members={members.data ?? []}
      refreshMembers={() => void members.refetch()}
      editing={editing}
      canManage={canManage}
    />
  );
}

function SubjectContent({
  subject,
  book,
  members,
  refreshMembers,
  editing,
  canManage,
}: {
  subject: BookSubject;
  book: BookListItem;
  members: BookMember[];
  refreshMembers: () => void;
  editing: boolean;
  canManage: boolean;
}) {
  const { t } = useTranslation();
  const { actor } = useSession();
  const { notifyStatus, notifyError } = useNotice();
  const location = useLocation();
  const navigate = useNavigate();
  const mutations = useBookSubjectMutations(book.id);
  const busy = mutations.update.isPending;
  const needsMemberRefresh = useRef(false);
  const [name, setName] = useState(subject.name);
  const [link, setLink] = useState(subject.linkedMemberUserId ?? '');
  const [archiving, setArchiving] = useState(false);
  const linked = members.find((member) => member.userId === subject.linkedMemberUserId);
  const displayMember = linked ? subjectMemberLabel(linked, actor, t) : t('mobile.subjects.unlinked');
  const detail = subjectPath(subject.id, book.id);
  const back = safeReturnPath(
    location.state,
    '/accounts?' + new URLSearchParams({ book: book.id, section: 'subjects' }).toString(),
  );
  const changed = name.trim() !== subject.name || link !== (subject.linkedMemberUserId ?? '');
  const transactions = '/search?' + new URLSearchParams({ book: book.id, subject_id: subject.id }).toString();
  const reports = '/reports/category?' + new URLSearchParams({ book: book.id, subject: subject.id }).toString();
  function finishEdit() {
    navigate(detail, { replace: true, state: location.state });
  }
  async function update(input: BookSubjectUpdateInput, finish = false) {
    if (!canManage || busy) return;
    try {
      await mutations.update.mutateAsync({ subjectId: subject.id, input });
      notifyStatus(t('mobile.subjects.updated'));
      if (finish) finishEdit();
    } catch {
      notifyError(t('mobile.subjects.error'));
    }
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim() || !changed || !canManage || busy) return;
    if (link && !members.some((member) => member.userId === link)) return;
    void update(
      {
        ...(name.trim() !== subject.name ? { name: name.trim() } : {}),
        ...(link !== (subject.linkedMemberUserId ?? '') ? { linkedMemberUserId: link || null } : {}),
      },
      true,
    );
  }
  return (
    <section
      className="subjectDetailPage"
      aria-label={editing ? t('mobile.subjects.edit') : t('mobile.subjects.detail')}
    >
      <header className="subjectDetailHeader">
        <Link className="subjectDetailBack" to={editing ? detail : back} state={editing ? location.state : undefined}>
          <ArrowLeft size={17} aria-hidden="true" />
          {editing ? t('mobile.subjects.detail') : t('mobile.subjects.back')}
        </Link>
        <div className="subjectDetailTitle">
          <span className="subjectDetailIcon">
            <UserRound size={27} aria-hidden="true" />
          </span>
          <div className="subjectDetailIdentity">
            <p>{book.name}</p>
            <h1>{editing ? t('mobile.subjects.edit') : subject.name}</h1>
            {subject.archived ? <small>{t('mobile.subjects.archived')}</small> : null}
          </div>
          {!editing && canManage ? (
            <Link
              className="ui-button ui-button-secondary"
              to={subjectPath(subject.id, book.id, true)}
              state={location.state}
            >
              <Pencil size={16} aria-hidden="true" />
              {t('mobile.subjects.edit')}
            </Link>
          ) : null}
        </div>
      </header>
      {editing ? (
        <form className="subjectDetailCard subjectDetailForm" aria-label={t('mobile.subjects.edit')} onSubmit={save}>
          <label className="mobileField">
            <span>{t('mobile.subjects.name')}</span>
            <input value={name} maxLength={120} disabled={busy} onChange={(event) => setName(event.target.value)} />
          </label>
          <SubjectMemberSelection
            members={members}
            value={link}
            onChange={setLink}
            busy={busy}
            onOpen={() => {
              if (needsMemberRefresh.current) {
                needsMemberRefresh.current = false;
                refreshMembers();
              }
            }}
          />
          <p className="bookMemberHint">
            {t('mobile.subjects.memberPrerequisite')}{' '}
            <Link
              className="entityLink"
              to={'/accounts?' + new URLSearchParams({ section: 'members', book: book.id }).toString()}
              target="_blank"
              rel="noopener"
              onClick={() => {
                needsMemberRefresh.current = true;
              }}
            >
              {t('mobile.subjects.openMembers')}
            </Link>
          </p>
          <p className="bookMemberHint">{t('mobile.subjects.description')}</p>
          <div className="subjectDetailActions">
            <Button variant="secondary" disabled={busy} onClick={finishEdit}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={!name.trim() || !changed || busy}>
              {t('mobile.subjects.save')}
            </Button>
          </div>
        </form>
      ) : (
        <>
          <div className="subjectDetailCard">
            <dl className="subjectDetailFacts">
              <div>
                <dt>{t('mobile.subjects.name')}</dt>
                <dd>{subject.name}</dd>
              </div>
              <div>
                <dt>{t('mobile.subjects.linkedMember')}</dt>
                <dd>{displayMember}</dd>
              </div>
            </dl>
            <p className="bookMemberHint">{t('mobile.subjects.description')}</p>
          </div>
          <div className="subjectDetailActions subjectDetailCard">
            <Link className="ui-button ui-button-secondary" to={transactions} state={{ returnTo: detail }}>
              <List size={18} aria-hidden="true" />
              {t('mobile.subjects.transactions')}
            </Link>
            <Link className="ui-button ui-button-secondary" to={reports} state={{ returnTo: detail }}>
              <BarChart3 size={18} aria-hidden="true" />
              {t('mobile.subjects.reports')}
            </Link>
          </div>
          {canManage ? (
            <div className="subjectDetailArchive">
              <Button
                variant={subject.archived ? 'secondary' : 'danger'}
                disabled={busy}
                onClick={() => (subject.archived ? void update({ archived: false }) : setArchiving(true))}
              >
                {t(subject.archived ? 'mobile.subjects.restore' : 'mobile.subjects.archive')}
              </Button>
            </div>
          ) : null}
        </>
      )}
      <ConfirmDialog
        open={archiving}
        title={t('mobile.subjects.archive')}
        description={t('mobile.subjects.archiveConfirm', { name: subject.name })}
        confirmLabel={t('mobile.subjects.archive')}
        onConfirm={() => {
          setArchiving(false);
          void update({ archived: true });
        }}
        onCancel={() => setArchiving(false)}
      />
    </section>
  );
}
