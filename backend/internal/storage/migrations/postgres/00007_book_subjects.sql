-- +goose Up
CREATE TABLE book_subjects (
    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    archived boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    PRIMARY KEY (book_id, id)
);
CREATE TABLE book_subject_links (
    book_id TEXT NOT NULL,
    subject_id TEXT NOT NULL,
    member_user_id TEXT NOT NULL,
    PRIMARY KEY (book_id, subject_id),
    FOREIGN KEY (book_id, subject_id) REFERENCES book_subjects(book_id,id) ON DELETE CASCADE,
    FOREIGN KEY (book_id,member_user_id) REFERENCES book_members(book_id,user_id) ON DELETE CASCADE
);
CREATE INDEX book_subject_links_member_idx ON book_subject_links(book_id,member_user_id);
CREATE TABLE import_subject_mappings (
    book_id TEXT NOT NULL,
    source TEXT NOT NULL,
    source_key TEXT NOT NULL,
    subject_id TEXT NOT NULL,
    PRIMARY KEY (book_id,source,source_key),
    FOREIGN KEY (book_id,subject_id) REFERENCES book_subjects(book_id,id) ON DELETE CASCADE
);
CREATE INDEX import_subject_mappings_subject_idx ON import_subject_mappings(book_id,subject_id);
CREATE UNIQUE INDEX entries_book_id_id_idx ON entries(book_id,id);
CREATE TABLE entry_subjects (
    book_id TEXT NOT NULL,
    entry_id TEXT NOT NULL,
    subject_id TEXT NOT NULL,
    PRIMARY KEY (book_id,entry_id),
    FOREIGN KEY (book_id,entry_id) REFERENCES entries(book_id,id) ON DELETE CASCADE,
    FOREIGN KEY (book_id,subject_id) REFERENCES book_subjects(book_id,id)
);
CREATE INDEX entry_subjects_subject_idx ON entry_subjects(book_id,subject_id);

-- Preserve any previously recorded creator attribution, including departed members.
INSERT INTO book_subjects(book_id,id,name,archived,created_at,updated_at)
SELECT b.id, 'creator:' || b.owner_user_id,
       CASE WHEN trim(m.display_name) <> '' AND trim(m.display_name) <> b.owner_user_id AND position('@' in trim(m.display_name))=0 THEN trim(m.display_name) ELSE 'Me' END,
       false, b.created_at,b.updated_at
FROM books b LEFT JOIN book_members m ON m.book_id=b.id AND m.user_id=b.owner_user_id
WHERE 1=1 ON CONFLICT (book_id,id) DO NOTHING;
INSERT INTO book_subjects(book_id,id,name,archived,created_at,updated_at)
SELECT e.book_id, 'creator:' || e.creator_user_id,
       CASE WHEN trim(m.display_name) <> '' AND trim(m.display_name) <> e.creator_user_id AND position('@' in trim(m.display_name))=0 THEN trim(m.display_name) WHEN e.creator_user_id=b.owner_user_id THEN 'Me' ELSE 'Member' END,
       false, MIN(e.created_at),MAX(e.updated_at)
FROM entries e JOIN books b ON b.id=e.book_id LEFT JOIN book_members m ON m.book_id=e.book_id AND m.user_id=e.creator_user_id
GROUP BY e.book_id,e.creator_user_id,b.owner_user_id,m.display_name
ON CONFLICT (book_id,id) DO NOTHING;
INSERT INTO book_subject_links(book_id,subject_id,member_user_id)
SELECT s.book_id,s.id,m.user_id FROM book_subjects s
JOIN book_members m ON m.book_id=s.book_id AND s.id='creator:' || m.user_id;
INSERT INTO entry_subjects(book_id,entry_id,subject_id)
SELECT book_id,id,'creator:' || creator_user_id FROM entries;

-- +goose Down
-- Subject data and explicit attribution cannot be downgraded without loss.
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM book_subjects) THEN
        RAISE EXCEPTION 'cannot downgrade recorded bookkeeping subjects';
    END IF;
END;
$$;
-- +goose StatementEnd
DROP TABLE entry_subjects;
DROP INDEX entries_book_id_id_idx;
DROP TABLE import_subject_mappings;
DROP TABLE book_subject_links;
DROP TABLE book_subjects;
