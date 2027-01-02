package httpserver

import "github.com/Laisky/Accounting/backend/internal/ledger"

// Raw import provenance can contain personal source account names and source
// identifiers. It belongs to the recorder, not every member of the ledger.
// Shared entry amount, subject, category, and other ledger fields stay visible.
func redactForeignEntrySource(entry ledger.Entry, actorID string) ledger.Entry {
	if entry.CreatorUserID != actorID {
		entry.RawSource = ""
	}
	return entry
}

func redactForeignEntrySources(entries []ledger.Entry, actorID string) {
	for i := range entries {
		entries[i] = redactForeignEntrySource(entries[i], actorID)
	}
}
