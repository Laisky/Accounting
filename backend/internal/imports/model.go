// Package imports contains source-file import preview and staging use cases.
package imports

import (
	"time"

	"github.com/Laisky/errors/v2"
)

// ErrInvalidInput indicates that import input failed validation.
var ErrInvalidInput = errors.New("import input is invalid")

// ErrNotFound indicates that an import resource does not exist.
var ErrNotFound = errors.New("import resource not found")

// ErrConflict indicates an import batch is not in the state a state transition requires
// (e.g. a concurrent apply already claimed it, or it is already applied).
var ErrConflict = errors.New("import batch state conflict")

// ErrLegacyTruncated means re-upload cannot replace a completed truncated legacy batch.
var ErrLegacyTruncated = errors.New("completed legacy import may be incomplete")

// ErrImportRowLimit indicates the complete file exceeds the supported safe row bound.
var ErrImportRowLimit = errors.New("import exceeds supported row limit")

// PreviewRequest contains actor and uploaded source file data for a Wacai preview.
type PreviewRequest struct {
	Actor       Actor
	Filename    string
	ContentType string
	Data        []byte
}

// BatchRequest contains actor identity and batch id for loading a stored import batch.
type BatchRequest struct {
	Actor   Actor
	BatchID string
	BookID  string
	ClaimID string
}

// MarkAppliedRequest contains actor identity and durable commit metadata for an import batch.
type MarkAppliedRequest struct {
	Actor       Actor
	BatchID     string
	BookID      string
	ClaimID     string
	EntryIDs    []string
	SkippedRows []AppliedSkippedRow
}

// Actor carries the authenticated user identity for import ownership.
type Actor struct {
	UserID string
}

// BatchStatus identifies the lifecycle state for an import batch.
type BatchStatus string

const (
	// BatchStatusPreview identifies an import batch that has only been parsed for review.
	BatchStatusPreview BatchStatus = "preview"

	// BatchStatusApplied identifies an import batch that has already been committed to a book.
	BatchStatusApplied BatchStatus = "applied"

	// BatchStatusApplying identifies an import batch whose apply has been claimed and is in
	// flight. The preview→applying claim is the CAS that serializes concurrent applies.
	BatchStatusApplying BatchStatus = "applying"
)

// Batch contains stored import batch metadata and preview rows.
type Batch struct {
	ID                 string              `json:"id"`
	UserID             string              `json:"userId"`
	Source             string              `json:"source"`
	Filename           string              `json:"filename"`
	ContentType        string              `json:"contentType"`
	SourceHash         string              `json:"sourceHash"`
	ParserVersion      string              `json:"parserVersion"`
	Status             BatchStatus         `json:"status"`
	ClaimID            string              `json:"-"`
	DetectedSchema     DetectedSchema      `json:"detectedSchema"`
	Rows               []PreviewRow        `json:"rows"`
	Detected           DetectedValues      `json:"detected"`
	ErrorCount         int                 `json:"errorCount"`
	WarningCount       int                 `json:"warningCount"`
	AppliedBookID      string              `json:"appliedBookId,omitempty"`
	AppliedEntryIDs    []string            `json:"appliedEntryIds,omitempty"`
	AppliedSkippedRows []AppliedSkippedRow `json:"appliedSkippedRows,omitempty"`
	AppliedAt          *time.Time          `json:"appliedAt,omitempty"`
	CreatedAt          time.Time           `json:"createdAt"`
	UpdatedAt          time.Time           `json:"updatedAt"`
}

// DuplicateSourceRowReason identifies a safely skipped source identity.
const DuplicateSourceRowReason = "source row already imported"

// AppliedSkippedRow contains a row skipped during import apply and its stable reason.
type AppliedSkippedRow struct {
	RowNumber int    `json:"rowNumber"`
	Reason    string `json:"reason"`
}

// DetectedSchema describes the source header mapping used by the parser.
type DetectedSchema struct {
	Columns map[string]string `json:"columns"`
	Missing []string          `json:"missing,omitempty"`
}

// PreviewRow contains one parsed source row and row-level diagnostics.
type PreviewRow struct {
	// LegacyIdentityConflict is computed only on a candidate presentation, never persisted.
	LegacyIdentityConflict bool              `json:"-"`
	RowNumber              int               `json:"rowNumber"`
	Raw                    map[string]string `json:"raw"`
	Type                   string            `json:"type,omitempty"`
	SourceType             string            `json:"sourceType,omitempty"`
	OccurredAt             string            `json:"occurredAt,omitempty"`
	Amount                 string            `json:"amount,omitempty"`
	Currency               string            `json:"currency,omitempty"`
	Account                string            `json:"account,omitempty"`
	DestinationAccount     string            `json:"destinationAccount,omitempty"`
	Category               string            `json:"category,omitempty"`
	Book                   string            `json:"book,omitempty"`
	Member                 string            `json:"member,omitempty"`
	PayerPayee             string            `json:"payerPayee,omitempty"`
	Participants           []string          `json:"participants,omitempty"`
	Merchant               string            `json:"merchant,omitempty"`
	Attribute              string            `json:"attribute,omitempty"`
	Note                   string            `json:"note,omitempty"`
	Tags                   []string          `json:"tags,omitempty"`
	Warnings               []string          `json:"warnings,omitempty"`
	Errors                 []string          `json:"errors,omitempty"`
}

// DetectedValues contains unique values discovered during preview parsing.
type DetectedValues struct {
	Books      []string `json:"books,omitempty"`
	Accounts   []string `json:"accounts,omitempty"`
	Categories []string `json:"categories,omitempty"`
	Currencies []string `json:"currencies,omitempty"`
	Members    []string `json:"members,omitempty"`
	Merchants  []string `json:"merchants,omitempty"`
	Tags       []string `json:"tags,omitempty"`
}
