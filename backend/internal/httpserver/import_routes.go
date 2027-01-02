package httpserver

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"hash/fnv"
	"io"
	"math/big"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/Laisky/errors/v2"
	gmw "github.com/Laisky/gin-middlewares/v7"
	glog "github.com/Laisky/go-utils/v6/log"
	"github.com/Laisky/zap"
	"github.com/gin-gonic/gin"

	"github.com/Laisky/Accounting/backend/internal/audit"
	"github.com/Laisky/Accounting/backend/internal/auth"
	importsvc "github.com/Laisky/Accounting/backend/internal/imports"
	"github.com/Laisky/Accounting/backend/internal/ledger"
	"github.com/Laisky/Accounting/backend/internal/logger"
)

const maxImportUploadBytes = 6 * 1024 * 1024
const maxImportPreviewResponseRows = 500
const wacaiImportAccountGroupName = "Wacai Import"

// A fixed stripe array serializes same-book import reference resolution inside
// this instance without an unbounded per-book lock map. Durable SQL source claims
// remain the authoritative cross-instance entry deduplication guard.
var wacaiImportLocks [64]sync.Mutex

// Account groups belong to the uploader, not to a destination ledger. A
// separate stripe array protects their materialization across simultaneous
// imports into different ledgers without coupling either scoped claim.
var wacaiAccountMaterializeLocks [64]sync.Mutex

func lockWacaiAccountMaterialization(userID string) func() {
	h := fnv.New32a()
	_, _ = h.Write([]byte(userID))
	lock := &wacaiAccountMaterializeLocks[h.Sum32()%uint32(len(wacaiAccountMaterializeLocks))]
	lock.Lock()
	return lock.Unlock
}

func lockWacaiBook(bookID string) func() {
	h := fnv.New32a()
	_, _ = h.Write([]byte(bookID))
	lock := &wacaiImportLocks[h.Sum32()%uint32(len(wacaiImportLocks))]
	lock.Lock()
	return lock.Unlock
}

// registerImportRoutes receives an API group and registers protected import endpoints.
func registerImportRoutes(api *gin.RouterGroup, importService *importsvc.Service, ledgerService *ledger.Service, auditService *audit.Service) {
	api.POST("/imports/wacai/preview", RequireSession(), func(c *gin.Context) {
		log := gmw.GetLogger(c)

		actor, ok := auth.ActorFromContext(c.Request.Context())
		if !ok {
			log.Debug("actor context missing")
			respondAPIMessage(c, http.StatusUnauthorized, "authentication required")
			return
		}

		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxImportUploadBytes)
		fileHeader, err := c.FormFile("file")
		if err != nil {
			log.Debug("import file missing", zap.Error(err))
			respondAPIMessage(c, http.StatusBadRequest, "import file is required")
			return
		}
		file, err := fileHeader.Open()
		if err != nil {
			log.Debug("open import file failed", zap.Error(err))
			respondAPIMessage(c, http.StatusBadRequest, "import file is invalid")
			return
		}
		defer func() {
			if closeErr := file.Close(); closeErr != nil {
				log.Debug("close import file failed", zap.Error(closeErr))
			}
		}()

		data, err := io.ReadAll(file)
		if err != nil {
			log.Debug("read import file failed", zap.Error(err))
			respondAPIMessage(c, http.StatusBadRequest, "import file is invalid")
			return
		}

		batch, err := importService.PreviewWacaiFile(c.Request.Context(), importsvc.PreviewRequest{
			Actor:       importsvc.Actor{UserID: actor.UserID},
			Filename:    fileHeader.Filename,
			ContentType: fileHeader.Header.Get("Content-Type"),
			Data:        data,
		})
		if err != nil {
			respondImportError(c, log, err)
			return
		}

		log.Debug("wacai import preview created", zap.String("batch_id", batch.ID), zap.String("user_id", actor.UserID))
		recordAuditEvent(c, auditService, audit.RecordRequest{
			ActorID:    actor.UserID,
			ActorEmail: actor.Email,
			Action:     audit.ActionImportPreviewCreated,
			TargetType: "import_batch",
			TargetID:   batch.ID,
			Metadata: map[string]string{
				"source":   batch.Source,
				"filename": batch.Filename,
			},
		})
		importsvc.ProjectWacaiMemberMetadata(&batch)
		totalRows := len(batch.Rows)
		// Bound response payload without changing the persisted rows. Include
		// late row errors preferentially so validation failures are visible.
		batch.Rows = sampleImportPreviewRows(batch.Rows, maxImportPreviewResponseRows)
		c.JSON(http.StatusCreated, struct {
			importsvc.Batch
			TotalRows int `json:"totalRows"`
		}{Batch: batch, TotalRows: totalRows})
	})

	// Plan resolves complete persisted rows against the selected book without creating references.
	api.POST("/books/:bookID/imports/:batchID/account-plan", RequireSession(), func(c *gin.Context) {
		log := gmw.GetLogger(c)
		actor, ok := auth.ActorFromContext(c.Request.Context())
		if !ok {
			respondAPIMessage(c, http.StatusUnauthorized, "authentication required")
			return
		}
		var request wacaiAccountPlanRequest
		if !decodeStrictJSON(c, &request) {
			return
		}
		bookID := c.Param("bookID")
		ledgerActor := ledger.Actor{UserID: actor.UserID}
		if err := authorizeWacaiBookWriter(c.Request.Context(), ledgerService, ledgerActor, bookID); err != nil {
			respondLedgerError(c, log, err)
			return
		}
		batch, err := importService.Batch(c.Request.Context(), importsvc.BatchRequest{Actor: importsvc.Actor{UserID: actor.UserID}, BatchID: c.Param("batchID")})
		if err != nil {
			respondImportError(c, log, err)
			return
		}
		if batch.Source != "wacai" || batch.SourceHash != strings.TrimSpace(request.SourceHash) {
			respondAPIMessage(c, http.StatusConflict, "import batch source hash mismatch")
			return
		}
		_, candidates, err := candidateWacaiRows(c.Request.Context(), ledgerService, ledgerActor, bookID, batch)
		if err != nil {
			respondLedgerError(c, log, err)
			return
		}
		plan, err := planWacaiAccounts(c.Request.Context(), ledgerService, ledgerActor, bookID, batch, candidates, request.AccountMappings, request.TransferLegMappings)
		if err != nil {
			respondLedgerError(c, log, err)
			return
		}
		plan.Review, err = accountReviewPage(plan, batch.Rows, request.ReviewGroup, request.ReviewPage)
		if err != nil {
			respondLedgerError(c, log, err)
			return
		}
		c.JSON(http.StatusOK, plan)
	})

	api.POST("/books/:bookID/imports/:batchID/apply", RequireSession(), func(c *gin.Context) {
		log := gmw.GetLogger(c)

		actor, ok := auth.ActorFromContext(c.Request.Context())
		if !ok {
			log.Debug("actor context missing")
			respondAPIMessage(c, http.StatusUnauthorized, "authentication required")
			return
		}

		var request importCommitRequest
		if !decodeStrictJSON(c, &request) {
			return
		}

		bookID := c.Param("bookID")
		ledgerActor := ledger.Actor{UserID: actor.UserID}
		if err := authorizeWacaiBookWriter(c.Request.Context(), ledgerService, ledgerActor, bookID); err != nil {
			respondLedgerError(c, log, err)
			return
		}
		batchRequest := importsvc.BatchRequest{Actor: importsvc.Actor{UserID: actor.UserID}, BatchID: c.Param("batchID"), BookID: bookID}
		batch, err := importService.BatchForBook(c.Request.Context(), batchRequest)
		if err != nil {
			respondImportError(c, log, err)
			return
		}
		if batch.Source != "wacai" {
			respondAPIMessage(c, http.StatusBadRequest, "invalid import source")
			return
		}
		if strings.TrimSpace(request.SourceHash) == "" || strings.TrimSpace(request.SourceHash) != batch.SourceHash {
			respondAPIMessage(c, http.StatusConflict, "import batch source hash mismatch")
			return
		}
		if batch.ErrorCount > 0 {
			respondAPIMessage(c, http.StatusBadRequest, "import batch has row errors")
			return
		}
		if len(batch.Rows) == 0 {
			// A valid header-only export is a preview/no-action result, never
			// an apply claim, reference write, or empty commit.
			respondAPIMessage(c, http.StatusBadRequest, "empty import has no source rows")
			return
		}
		if importsvc.PossiblyTruncatedPreview(batch) && batch.Status != importsvc.BatchStatusApplied {
			respondAPIMessage(c, http.StatusConflict, "legacy preview may be incomplete; stage the original file again")
			return
		}
		// Large, bounded authenticated applies legitimately exceed the general
		// 30s server budget. Extend only this validated batch route and keep a
		// shorter work deadline; ordinary HTTP endpoints retain their timeout.
		if err := http.NewResponseController(c.Writer).SetWriteDeadline(time.Now().Add(110 * time.Second)); err != nil && !errors.Is(err, http.ErrNotSupported) {
			respondAPIMessage(c, http.StatusServiceUnavailable, "import response deadline unavailable")
			return
		}
		workCtx, cancelWork := context.WithTimeout(c.Request.Context(), 100*time.Second)
		defer cancelWork()
		c.Request = c.Request.WithContext(workCtx)

		if batch.Status == importsvc.BatchStatusApplied {
			response, err := appliedWacaiBatch(c.Request.Context(), ledgerService, ledgerActor, bookID, batch)
			if err != nil {
				respondLedgerError(c, log, err)
				return
			}

			log.Debug("wacai import replayed",
				zap.String("batch_id", batch.ID),
				zap.String("book_id", response.BookID),
				zap.Int("imported_count", response.ImportedCount))
			redactForeignEntrySources(response.Entries, ledgerActor.UserID)
			c.JSON(http.StatusOK, response)
			return
		}

		// Claim only this destination application. Other authorized ledgers may
		// independently apply the same immutable uploader-owned artifact.
		// Same-ledger concurrent losers replay a completed receipt or get 409.
		claimed, err := importService.ClaimForApply(c.Request.Context(), batchRequest)
		if err != nil {
			if errors.Is(err, importsvc.ErrConflict) {
				latest, lookupErr := importService.BatchForBook(c.Request.Context(), batchRequest)
				if lookupErr == nil && latest.Status == importsvc.BatchStatusApplied {
					response, replayErr := appliedWacaiBatch(c.Request.Context(), ledgerService, ledgerActor, bookID, latest)
					if replayErr != nil {
						respondLedgerError(c, log, replayErr)
						return
					}
					redactForeignEntrySources(response.Entries, ledgerActor.UserID)
					c.JSON(http.StatusOK, response)
					return
				}
				respondAPIMessage(c, http.StatusConflict, "import apply already in progress")
				return
			}
			respondImportError(c, log, err)
			return
		}

		// The scoped claim returns the authoritative immutable source rows and
		// a private generation token, not the possibly older pre-claim snapshot.
		batch = claimed
		response, err := commitWacaiBatch(c.Request.Context(), ledgerService, ledgerActor, bookID, batch, request.SubjectMappings, request.AccountMappings, request.TransferLegMappings, request.ReadyOnly)
		if err != nil {
			// Compensate only this generation of this ledger application.
			revertCtx, cancelRevert := context.WithTimeout(context.WithoutCancel(c.Request.Context()), 10*time.Second)
			defer cancelRevert()
			if revertErr := importService.RevertToPreview(revertCtx, importsvc.BatchRequest{
				Actor:   importsvc.Actor{UserID: actor.UserID},
				BatchID: batch.ID,
				BookID:  bookID,
				ClaimID: claimed.ClaimID,
			}); revertErr != nil {
				log.Error("revert import batch after failed apply", logger.StorageFailureFields(revertErr)...)
			}
			respondLedgerError(c, log, err)
			return
		}
		finishCtx, cancelFinish := context.WithTimeout(context.WithoutCancel(c.Request.Context()), 10*time.Second)
		defer cancelFinish()
		if response.PendingCount > 0 {
			// Durable per-book source identities record every committed entry.
			// Keep the immutable source preview open for remaining monetary review.
			if err := importService.RevertToPreview(finishCtx, importsvc.BatchRequest{
				Actor: importsvc.Actor{UserID: actor.UserID}, BatchID: batch.ID, BookID: bookID, ClaimID: claimed.ClaimID,
			}); err != nil {
				respondImportError(c, log, err)
				return
			}
		} else if _, err := importService.FinalizeApplied(finishCtx, importsvc.MarkAppliedRequest{
			Actor:       importsvc.Actor{UserID: actor.UserID},
			BatchID:     batch.ID,
			BookID:      bookID,
			ClaimID:     claimed.ClaimID,
			EntryIDs:    entryIDsForImportResponse(response.Entries),
			SkippedRows: importSkippedRowsForService(response.SkippedRows),
		}); err != nil {
			respondImportError(c, log, err)
			return
		}

		log.Debug("wacai import committed",
			zap.String("batch_id", batch.ID),
			zap.String("book_id", response.BookID),
			zap.Int("imported_count", response.ImportedCount))
		auditRequests := []audit.RecordRequest{{
			ActorID:    actor.UserID,
			ActorEmail: actor.Email,
			Action:     audit.ActionImportCommitted,
			TargetType: "import_batch",
			TargetID:   batch.ID,
			Metadata: map[string]string{
				"source":         batch.Source,
				"source_hash":    batch.SourceHash,
				"book_id":        response.BookID,
				"imported_count": strconv.Itoa(response.ImportedCount),
				"skipped_count":  strconv.Itoa(len(response.SkippedRows)),
				"pending_count":  strconv.Itoa(response.PendingCount),
			},
		}}
		for _, entry := range response.Entries {
			auditRequests = append(auditRequests, audit.RecordRequest{
				ActorID:    actor.UserID,
				ActorEmail: actor.Email,
				Action:     audit.ActionEntryCreated,
				TargetType: "entry",
				TargetID:   entry.ID,
				Metadata: map[string]string{
					"book_id": entry.BookID,
					"type":    string(entry.Type),
					"source":  batch.Source,
				},
			})
		}
		if auditService != nil {
			if _, err := auditService.RecordMany(finishCtx, auditRequests); err != nil {
				log.Error("import audit batch record failed", logger.StorageFailureFields(err)...)
			}
		}
		redactForeignEntrySources(response.Entries, ledgerActor.UserID)
		c.JSON(http.StatusCreated, response)
	})
}

// sampleImportPreviewRows retains leading rows and prioritizes later errors
// within the bounded response; all rows remain in the stored batch.
func sampleImportPreviewRows(rows []importsvc.PreviewRow, limit int) []importsvc.PreviewRow {
	if len(rows) <= limit {
		return rows
	}
	out := make([]importsvc.PreviewRow, 0, limit)
	seen := make(map[int]bool, limit)
	appendRow := func(row importsvc.PreviewRow) {
		if len(out) >= limit || seen[row.RowNumber] {
			return
		}
		seen[row.RowNumber] = true
		out = append(out, row)
	}
	for _, row := range rows[:min(4, limit)] {
		appendRow(row)
	}
	for _, row := range rows {
		if len(row.Errors) > 0 {
			appendRow(row)
		}
	}
	for _, row := range rows {
		appendRow(row)
	}
	return out
}

type importReadyOnly struct {
	ReadyCount  int   `json:"readyCount"`
	PendingRows []int `json:"pendingRows"`
}

type importCommitRequest struct {
	ReadyOnly           *importReadyOnly            `json:"readyOnly,omitempty"`
	SourceHash          string                      `json:"sourceHash"`
	SubjectMappings     map[string]string           `json:"subjectMappings"`
	AccountMappings     map[string]string           `json:"accountMappings"`
	TransferLegMappings map[int]ledger.TransferLegs `json:"transferLegMappings"`
}

type importCommitResponse struct {
	BatchID                string             `json:"batchId"`
	BookID                 string             `json:"bookId"`
	Status                 string             `json:"status"`
	PendingCount           int                `json:"pendingCount,omitempty"`
	ImportedCount          int                `json:"importedCount"`
	NewlyImportedCount     int                `json:"newlyImportedCount"`
	Replayed               bool               `json:"replayed"`
	SkippedCount           int                `json:"skippedCount"`
	Entries                []ledger.Entry     `json:"entries"`
	SkippedRows            []importSkippedRow `json:"skippedRows,omitempty"`
	AutomaticRefundCount   int                `json:"automaticRefundCount"`
	InformationalZeroCount int                `json:"informationalZeroCount"`
	AutomaticTransferCount int                `json:"automaticTransferCount"`
}

type importSkippedRow struct {
	RowNumber int    `json:"rowNumber"`
	Reason    string `json:"reason"`
}

// wacaiEntrySourceMetadata preserves original literals, including an explicitly
// absent account, and the deterministic source classification without changing
// durable import identity.
type wacaiEntrySourceMetadata struct {
	Source                   string   `json:"source"`
	PayerPayee               string   `json:"payerPayee,omitempty"`
	Member                   string   `json:"member,omitempty"`
	Participants             []string `json:"participants,omitempty"`
	SourceType               string   `json:"sourceType"`
	SourceAmount             string   `json:"sourceAmount"`
	SourceCurrency           string   `json:"sourceCurrency"`
	SourceCategory           string   `json:"sourceCategory,omitempty"`
	SourceAccount            string   `json:"sourceAccount"`
	SourceDestinationAccount string   `json:"sourceDestinationAccount,omitempty"`
	SourceBook               string   `json:"sourceBook,omitempty"`
	SourceSubject            string   `json:"sourceSubject,omitempty"`
	AutomaticRefund          bool     `json:"automaticRefund,omitempty"`
	AutomaticTransfer        bool     `json:"automaticTransfer,omitempty"`
	Informational            bool     `json:"informational,omitempty"`
}

func (r *importCommitResponse) countSourceClassifications() {
	for _, entry := range r.Entries {
		var meta wacaiEntrySourceMetadata
		if json.Unmarshal([]byte(entry.RawSource), &meta) != nil || meta.Source != "wacai" {
			continue
		}
		if meta.AutomaticRefund {
			r.AutomaticRefundCount++
		}
		if meta.AutomaticTransfer {
			r.AutomaticTransferCount++
		}
		if meta.Informational {
			r.InformationalZeroCount++
		}
	}
}

// reviewedWacaiIdentities keeps existing ordinary/source-ID identities exactly.
// Only complete unequal source legs acquire a v2 content fingerprint covering
// both native amounts and strict account labels. Legacy occurrence families
// remain explicit review blockers instead of guessed duplicate matches.
func reviewedWacaiIdentities(batch importsvc.Batch) (map[int]string, map[int]string) {
	identities := importsvc.WacaiRowIdentities(batch.Rows)
	aliases := map[int]string{}
	counts := map[string]int{}
	for _, row := range batch.Rows {
		legacy := identities[row.RowNumber]
		if row.Type != "transfer" || !strings.HasPrefix(legacy, "wacai:v1:row:") {
			continue
		}
		evidence, ok := wacaiExactNativeEvidence(row, batch.DetectedSchema)
		if !ok || evidence.source == evidence.destination {
			continue
		}
		last := strings.LastIndex(legacy, ":")
		aliases[row.RowNumber] = legacy[:last]
		canonical := row
		canonical.Account = evidence.sourceName
		canonical.DestinationAccount = evidence.destinationName
		key := importsvc.WacaiRowIdentities([]importsvc.PreviewRow{canonical})[row.RowNumber]
		key = key[:strings.LastIndex(key, ":")]
		hash := sha256.Sum256([]byte(fmt.Sprintf("%s\n%d\n%d", key, evidence.source, evidence.destination)))
		fingerprint := fmt.Sprintf("wacai:v2:transfer:%x", hash)
		counts[fingerprint]++
		identities[row.RowNumber] = fingerprint + ":" + strconv.Itoa(counts[fingerprint])
	}
	return identities, aliases
}

// candidateWacaiRows excludes durable previously imported source identities after authorization.
func candidateWacaiRows(ctx context.Context, service *ledger.Service, actor ledger.Actor, bookID string, batch importsvc.Batch) (map[int]string, []importsvc.PreviewRow, error) {
	identities, aliases := reviewedWacaiIdentities(batch)
	keys := make([]string, 0, len(identities))
	for _, key := range identities {
		keys = append(keys, key)
	}
	existing, err := service.ExistingImportKeys(ctx, actor, bookID, keys)
	if err != nil {
		return nil, nil, err
	}
	prefixes := map[string]bool{}
	for row, prefix := range aliases {
		if !existing[identities[row]] {
			prefixes[prefix] = true
		}
	}
	prefixList := make([]string, 0, len(prefixes))
	for prefix := range prefixes {
		prefixList = append(prefixList, prefix)
	}
	old, err := service.ExistingImportIdentityPrefixes(ctx, actor, bookID, prefixList)
	if err != nil {
		return nil, nil, err
	}
	candidates := make([]importsvc.PreviewRow, 0, len(batch.Rows))
	for _, row := range batch.Rows {
		if existing[identities[row.RowNumber]] {
			delete(identities, row.RowNumber)
			continue
		}
		row.LegacyIdentityConflict = old[aliases[row.RowNumber]]
		candidates = append(candidates, row)
	}
	return identities, candidates, nil
}

// commitWacaiBatch plans all account mappings before making any subject or reference writes.
func commitWacaiBatch(ctx context.Context, ledgerService *ledger.Service, actor ledger.Actor, bookID string, batch importsvc.Batch, subjectMappings map[string]string, accountMappings map[string]string, transferMappings map[int]ledger.TransferLegs, readyOnly *importReadyOnly) (importCommitResponse, error) {
	unlock := lockWacaiBook(bookID)
	defer unlock()
	identities, candidates, err := candidateWacaiRows(ctx, ledgerService, actor, bookID, batch)
	if err != nil {
		return importCommitResponse{}, err
	}
	plan, err := planWacaiAccounts(ctx, ledgerService, actor, bookID, batch, candidates, accountMappings, transferMappings)
	if err != nil {
		return importCommitResponse{}, err
	}
	pending := map[int]bool{}
	if readyOnly != nil {
		// Narrow opt-in: only exact, confirmable receiving-currency ambiguities
		// may be deferred. No account blockers, malformed source or history conflict.
		rows := slices.Clone(plan.MonetaryReviewRows)
		expected := slices.Clone(readyOnly.PendingRows)
		slices.Sort(rows)
		slices.Sort(expected)
		if len(rows) == 0 || len(rows) != plan.UnresolvedCount ||
			len(rows) != len(plan.TransferReviews) || !slices.Equal(rows, expected) ||
			len(candidates)-len(rows) != readyOnly.ReadyCount || readyOnly.ReadyCount <= 0 {
			return importCommitResponse{}, errors.Wrap(ledger.ErrInvalidInput, "ready import plan changed or cannot defer these issues")
		}
		for _, row := range rows {
			pending[row] = true
		}
		ready := make([]importsvc.PreviewRow, 0, readyOnly.ReadyCount)
		for _, row := range candidates {
			if !pending[row.RowNumber] {
				ready = append(ready, row)
			}
		}
		candidates = ready
		// Re-plan only ready candidates, retaining the full source for validating
		// mapping keys and preserving occurrence identities. No pending reference writes.
		plan, err = planWacaiAccounts(ctx, ledgerService, actor, bookID, batch, candidates, accountMappings, transferMappings)
		if err != nil {
			return importCommitResponse{}, err
		}
	}
	if len(plan.MonetaryReviewRows) > 0 {
		return importCommitResponse{}, errors.Wrap(ledger.ErrInvalidInput, "monetary source rows require explicit amount/currency/reversal/fee review before apply")
	}
	if plan.UnresolvedCount > 0 {
		return importCommitResponse{}, errors.Wrap(ledger.ErrInvalidInput, "resolve all Wacai account mappings before apply")
	}
	subjects, err := resolveWacaiSubjectMappings(ctx, ledgerService, actor, bookID, candidates, subjectMappings)
	if err != nil {
		return importCommitResponse{}, err
	}
	resolvedAccounts, err := materializeWacaiAccounts(ctx, ledgerService, actor, bookID, plan)
	if err != nil {
		return importCommitResponse{}, err
	}
	categories, err := ensureWacaiImportCategories(ctx, ledgerService, actor, bookID, candidates)
	if err != nil {
		return importCommitResponse{}, err
	}
	response := importCommitResponse{BatchID: batch.ID, BookID: bookID, Status: "applied", Entries: []ledger.Entry{}}
	if len(pending) > 0 {
		response.Status = "partial"
		response.PendingCount = len(pending)
	}
	var requests []ledger.CreateEntryRequest
	var rowNumbers []int
	for _, row := range batch.Rows {
		if pending[row.RowNumber] {
			continue
		}
		identity, missing := identities[row.RowNumber]
		if !missing {
			response.SkippedRows = append(response.SkippedRows, importSkippedRow{RowNumber: row.RowNumber, Reason: importsvc.DuplicateSourceRowReason})
			continue
		}
		request, skipped, err := buildWacaiEntryRequest(actor, bookID, subjects[row.RowNumber], identity, row, batch.DetectedSchema, resolvedAccounts[row.RowNumber], categories)
		if err != nil {
			return importCommitResponse{}, err
		}
		if skipped != nil {
			return importCommitResponse{}, errors.Wrapf(ledger.ErrInvalidInput, "row %d requires review before import", row.RowNumber)
		}
		requests = append(requests, request)
		rowNumbers = append(rowNumbers, row.RowNumber)
	}
	for start := 0; start < len(requests); start += ledger.MaxImportWriteBatch {
		end := min(start+ledger.MaxImportWriteBatch, len(requests))
		results, err := ledgerService.CreateImportedEntries(ctx, requests[start:end])
		if err != nil {
			return importCommitResponse{}, errors.Wrap(err, "create imported entries")
		}
		for i, result := range results {
			if result.Duplicate {
				response.SkippedRows = append(response.SkippedRows, importSkippedRow{RowNumber: rowNumbers[start+i], Reason: importsvc.DuplicateSourceRowReason})
			} else {
				response.Entries = append(response.Entries, result.Entry)
			}
		}
	}
	response.ImportedCount = len(response.Entries)
	response.NewlyImportedCount = response.ImportedCount
	response.SkippedCount = len(response.SkippedRows)
	response.countSourceClassifications()
	if response.ImportedCount == 0 && response.SkippedCount == 0 {
		return importCommitResponse{}, errors.Wrap(ledger.ErrInvalidInput, "no import rows could be committed")
	}
	return response, nil
}

// authorizeWacaiBookWriter authorizes the destination independently of
// ownership of the uploaded source. Viewer and outsider access never reaches
// scoped application claims or receipt inspection.
func authorizeWacaiBookWriter(ctx context.Context, service *ledger.Service, actor ledger.Actor, bookID string) error {
	book, err := service.GetBook(ctx, ledger.GetBookRequest{Actor: actor, BookID: bookID})
	if err != nil {
		return err
	}
	switch book.Role {
	case ledger.RoleOwner, ledger.RoleAdministrator, ledger.RoleMember:
		return nil
	default:
		return errors.Wrap(ledger.ErrAccessDenied, "authorize import writer")
	}
}

// appliedWacaiBatch receives exactly this ledger's applied state and returns its stored commit summary.
func appliedWacaiBatch(ctx context.Context, ledgerService *ledger.Service, actor ledger.Actor, bookID string, batch importsvc.Batch) (importCommitResponse, error) {
	if err := authorizeWacaiBookWriter(ctx, ledgerService, actor, bookID); err != nil {
		return importCommitResponse{}, err
	}
	if batch.Status != importsvc.BatchStatusApplied || batch.AppliedBookID != bookID {
		return importCommitResponse{}, errors.Wrap(ledger.ErrInvalidInput, "invalid applied import scope")
	}
	entries, err := importEntriesByIDs(ctx, ledgerService, actor, bookID, batch.AppliedEntryIDs)
	if err != nil {
		return importCommitResponse{}, err
	}

	response := importCommitResponse{
		BatchID:       batch.ID,
		BookID:        bookID,
		Status:        string(importsvc.BatchStatusApplied),
		ImportedCount: len(batch.AppliedEntryIDs),
		Replayed:      true,
		// The immutable original commit summary is replayed without new writes.
		NewlyImportedCount: 0,
		SkippedCount:       len(batch.AppliedSkippedRows),
		Entries:            entries,
		SkippedRows:        importSkippedRowsFromService(batch.AppliedSkippedRows),
	}
	response.countSourceClassifications()
	return response, nil
}

// importEntriesByIDs receives stored imported entry ids and returns visible entries in stored order.
func importEntriesByIDs(ctx context.Context, ledgerService *ledger.Service, actor ledger.Actor, bookID string, entryIDs []string) ([]ledger.Entry, error) {
	if len(entryIDs) == 0 {
		return []ledger.Entry{}, nil
	}

	return ledgerService.ImportEntriesByIDs(ctx, actor, bookID, entryIDs)
}

// entryIDsForImportResponse receives committed entries and returns their ids in response order.
func entryIDsForImportResponse(entries []ledger.Entry) []string {
	entryIDs := make([]string, 0, len(entries))
	for _, entry := range entries {
		entryIDs = append(entryIDs, entry.ID)
	}

	return entryIDs
}

// importSkippedRowsForService receives API skipped rows and returns import service metadata.
func importSkippedRowsForService(rows []importSkippedRow) []importsvc.AppliedSkippedRow {
	converted := make([]importsvc.AppliedSkippedRow, 0, len(rows))
	for _, row := range rows {
		converted = append(converted, importsvc.AppliedSkippedRow{RowNumber: row.RowNumber, Reason: row.Reason})
	}

	return converted
}

// importSkippedRowsFromService receives import service skipped rows and returns API metadata.
func importSkippedRowsFromService(rows []importsvc.AppliedSkippedRow) []importSkippedRow {
	converted := make([]importSkippedRow, 0, len(rows))
	for _, row := range rows {
		converted = append(converted, importSkippedRow{RowNumber: row.RowNumber, Reason: row.Reason})
	}

	return converted
}

// ensureWacaiImportCategories creates category references only after account planning succeeds.
func ensureWacaiImportCategories(ctx context.Context, ledgerService *ledger.Service, actor ledger.Actor, bookID string, rows []importsvc.PreviewRow) ([]ledger.Category, error) {
	categories, err := listAllImportCategories(ctx, ledgerService, actor, bookID)
	if err != nil {
		return nil, err
	}
	for _, row := range rows {
		classification, classificationErr := classifyWacaiAmount(row)
		if classificationErr != nil || len(row.Errors) > 0 || classification.entryType == ledger.EntryTypeTransfer {
			continue
		}
		categories, err = ensureWacaiImportCategory(ctx, ledgerService, actor, bookID, categories, row.Category, importCategoryDirection(classification.entryType))
		if err != nil {
			return nil, err
		}
	}
	return categories, nil
}

// buildWacaiEntryRequest builds one validated candidate from explicit account mappings.
func buildWacaiEntryRequest(actor ledger.Actor, bookID string, subjectID string, sourceIdentity string, row importsvc.PreviewRow, schema importsvc.DetectedSchema, accounts wacaiResolvedRow, categories []ledger.Category) (ledger.CreateEntryRequest, *importSkippedRow, error) {
	if len(row.Errors) > 0 {
		return ledger.CreateEntryRequest{}, &importSkippedRow{RowNumber: row.RowNumber, Reason: strings.Join(row.Errors, "; ")}, nil
	}

	classification := accounts.classification
	entryType := classification.entryType
	if entryType == "" {
		return ledger.CreateEntryRequest{}, &importSkippedRow{RowNumber: row.RowNumber, Reason: "type is not supported"}, nil
	}
	accountID := accounts.source.id
	if accountID == "" && !classification.informational {
		return ledger.CreateEntryRequest{}, &importSkippedRow{RowNumber: row.RowNumber, Reason: "account is not mapped"}, nil
	}
	destinationAccountID := ""
	if entryType == ledger.EntryTypeTransfer {
		destinationAccountID = accounts.destination.id
		if destinationAccountID == "" && !classification.informational {
			return ledger.CreateEntryRequest{}, &importSkippedRow{RowNumber: row.RowNumber, Reason: "destination account is not mapped"}, nil
		}
	}
	categoryID := ""
	if strings.TrimSpace(row.Category) != "" && entryType != ledger.EntryTypeTransfer {
		direction := importCategoryDirection(entryType)
		categoryID = categoryIDByPathDirection(categories, wacaiCategoryPath(categories, row.Category, direction), direction)
		if categoryID == "" {
			return ledger.CreateEntryRequest{}, &importSkippedRow{RowNumber: row.RowNumber, Reason: "category is not mapped"}, nil
		}
	}
	amountCents := classification.amountCents
	occurredAt, err := importOccurredAt(row.OccurredAt)
	if err != nil {
		return ledger.CreateEntryRequest{}, nil, err
	}

	sourceMeta, err := json.Marshal(wacaiEntrySourceMetadata{
		Source:                   "wacai",
		PayerPayee:               importsvc.WacaiPayerPayee(row),
		Member:                   importsvc.ExplicitWacaiMember(row),
		Participants:             row.Participants,
		SourceType:               wacaiSourceLiteral(row, schema, "type", row.Type),
		SourceAmount:             wacaiSourceLiteral(row, schema, "amount", row.Amount),
		SourceCurrency:           wacaiSourceLiteral(row, schema, "currency", row.Currency),
		SourceCategory:           wacaiSourceLiteral(row, schema, "category", row.Category),
		SourceAccount:            wacaiSourceLiteral(row, schema, "account", row.Account),
		SourceDestinationAccount: row.DestinationAccount,
		SourceBook:               wacaiSourceLiteral(row, schema, "book", row.Book),
		SourceSubject:            importsvc.WacaiSubjectLabel(row),
		AutomaticRefund:          classification.automaticRefund,
		AutomaticTransfer:        accounts.automaticTransfer,
		Informational:            classification.informational,
	})
	if err != nil {
		return ledger.CreateEntryRequest{}, nil, errors.Wrap(err, "encode Wacai source metadata")
	}

	return ledger.CreateEntryRequest{
		ImportIdentity:       sourceIdentity,
		ImportRawSource:      string(sourceMeta),
		TransferLegs:         accounts.transferLegs,
		Informational:        classification.informational,
		Actor:                actor,
		BookID:               bookID,
		SubjectID:            subjectID,
		Type:                 entryType,
		AccountID:            accountID,
		DestinationAccountID: destinationAccountID,
		CategoryID:           categoryID,
		AmountCents:          amountCents,
		TransactionCurrency:  row.Currency,
		AccountCurrency:      accounts.source.currency,
		OccurredAt:           occurredAt,
		Note:                 row.Note,
		Merchant:             row.Merchant,
		Tags:                 row.Tags,
	}, nil, nil
}

// listAllImportAccounts receives an actor and returns all personal accounts across bounded pages.
func listAllImportAccounts(ctx context.Context, ledgerService *ledger.Service, actor ledger.Actor) ([]ledger.Account, error) {
	var accounts []ledger.Account
	for page := 1; ; page++ {
		result, err := ledgerService.ListAccounts(ctx, ledger.ListAccountsRequest{Actor: actor, Page: page, PageSize: 100})
		if err != nil {
			return nil, err
		}
		accounts = append(accounts, result.Items...)
		if page*result.PageSize >= result.Total {
			break
		}
	}

	return accounts, nil
}

// listAllImportAccountGroups receives an actor and returns all personal account groups across bounded pages.
func listAllImportAccountGroups(ctx context.Context, ledgerService *ledger.Service, actor ledger.Actor) ([]ledger.AccountGroup, error) {
	var groups []ledger.AccountGroup
	for page := 1; ; page++ {
		result, err := ledgerService.ListAccountGroups(ctx, ledger.ListAccountGroupsRequest{Actor: actor, Page: page, PageSize: 100})
		if err != nil {
			return nil, err
		}
		groups = append(groups, result.Items...)
		if page*result.PageSize >= result.Total {
			break
		}
	}

	return groups, nil
}

// listAllImportCategories receives a book scope and returns all categories across bounded pages.
func listAllImportCategories(ctx context.Context, ledgerService *ledger.Service, actor ledger.Actor, bookID string) ([]ledger.Category, error) {
	var categories []ledger.Category
	for page := 1; ; page++ {
		result, err := ledgerService.ListCategories(ctx, ledger.ListCategoriesRequest{Actor: actor, BookID: bookID, Page: page, PageSize: 100})
		if err != nil {
			return nil, err
		}
		categories = append(categories, result.Items...)
		if page*result.PageSize >= result.Total {
			break
		}
	}

	return categories, nil
}

// ensureWacaiImportCategory receives a source category path and creates missing category tree nodes.
func ensureWacaiImportCategory(ctx context.Context, ledgerService *ledger.Service, actor ledger.Actor, bookID string, categories []ledger.Category, sourcePath string, direction ledger.CategoryDirection) ([]ledger.Category, error) {
	parts := splitWacaiCategoryPath(wacaiCategoryPath(categories, sourcePath, direction))
	if len(parts) == 0 {
		return categories, nil
	}

	parentID := ""
	for index, part := range parts {
		categoryID := categoryIDByParentNameDirection(categories, parentID, part, direction)
		if categoryID != "" {
			parentID = categoryID
			continue
		}

		rawSourceName := part
		if index == len(parts)-1 {
			rawSourceName = strings.TrimSpace(sourcePath)
		}
		category, err := ledgerService.CreateCategory(ctx, ledger.CreateCategoryRequest{
			Actor:         actor,
			BookID:        bookID,
			ParentID:      parentID,
			Name:          part,
			Direction:     direction,
			SortOrder:     len(categories) + 1,
			RawSourceName: rawSourceName,
		})
		if err != nil {
			return nil, errors.Wrapf(err, "create wacai import category %q", sourcePath)
		}
		categories = append(categories, category)
		parentID = category.ID
	}

	return categories, nil
}

// categoryIDByPathDirection receives categories and a source path and returns the matching active leaf id.
func categoryIDByPathDirection(categories []ledger.Category, sourcePath string, direction ledger.CategoryDirection) string {
	parentID := ""
	for _, part := range splitWacaiCategoryPath(sourcePath) {
		categoryID := categoryIDByParentNameDirection(categories, parentID, part, direction)
		if categoryID == "" {
			return ""
		}
		parentID = categoryID
	}

	return parentID
}

// categoryIDByParentNameDirection receives category identity fields and returns the matching active id.
func categoryIDByParentNameDirection(categories []ledger.Category, parentID string, name string, direction ledger.CategoryDirection) string {
	parentID = strings.TrimSpace(parentID)
	name = strings.TrimSpace(name)
	for _, category := range categories {
		if category.ParentID == parentID && category.Name == name && category.Direction == direction && !category.Archived {
			return category.ID
		}
	}

	return ""
}

// splitWacaiCategoryPath receives a Wacai category path and returns normalized hierarchy parts.
func splitWacaiCategoryPath(sourcePath string) []string {
	rawParts := strings.FieldsFunc(sourcePath, func(r rune) bool {
		return r == '/' || r == '\\' || r == '／'
	})
	parts := make([]string, 0, len(rawParts))
	for _, part := range rawParts {
		part = strings.TrimSpace(part)
		if part != "" {
			parts = append(parts, part)
		}
	}

	return parts
}

// importCategoryDirection receives an entry type and returns the category direction used for imported paths.
func importCategoryDirection(entryType ledger.EntryType) ledger.CategoryDirection {
	switch entryType {
	case ledger.EntryTypeIncome, ledger.EntryTypeBorrow, ledger.EntryTypeReimbursement, ledger.EntryTypeRepayment:
		return ledger.CategoryDirectionIncome
	default:
		return ledger.CategoryDirectionExpense
	}
}

// inferWacaiAccountType receives a source account name and returns a broad account type.
func inferWacaiAccountType(name string) ledger.AccountType {
	normalized := strings.ToLower(strings.TrimSpace(name))
	switch {
	case strings.Contains(normalized, "信用卡") || strings.Contains(normalized, "credit"):
		return ledger.AccountTypeCreditCard
	case strings.Contains(normalized, "支付宝") || strings.Contains(normalized, "微信") || strings.Contains(normalized, "paypal"):
		return ledger.AccountTypePaymentPlatform
	case strings.Contains(normalized, "loan") || strings.Contains(normalized, "贷款"):
		return ledger.AccountTypeLoan
	case strings.Contains(normalized, "股票") || strings.Contains(normalized, "基金") || strings.Contains(normalized, "invest"):
		return ledger.AccountTypeInvestment
	case strings.Contains(normalized, "现金") || strings.Contains(normalized, "cash"):
		return ledger.AccountTypeCash
	default:
		return ledger.AccountTypeSavings
	}
}

// importEntryType receives source text and returns the supported ledger entry type.
func importEntryType(raw string) (ledger.EntryType, bool) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "expense":
		return ledger.EntryTypeExpense, true
	case "income":
		return ledger.EntryTypeIncome, true
	case "transfer":
		return ledger.EntryTypeTransfer, true
	case "refund":
		return ledger.EntryTypeRefund, true
	case "reimbursement":
		return ledger.EntryTypeReimbursement, true
	case "borrow":
		return ledger.EntryTypeBorrow, true
	case "lend":
		return ledger.EntryTypeLend, true
	case "repayment":
		return ledger.EntryTypeRepayment, true
	default:
		return "", false
	}
}

// importAmountCents receives a decimal source amount and returns cents.
func importAmountCents(raw string) (int64, error) {
	amount, ok := new(big.Rat).SetString(strings.ReplaceAll(strings.TrimSpace(raw), ",", ""))
	if !ok || amount.Sign() <= 0 {
		return 0, errors.Wrap(ledger.ErrInvalidInput, "import amount requires review")
	}
	cents := new(big.Rat).Mul(amount, big.NewRat(100, 1))
	if !cents.IsInt() || !cents.Num().IsInt64() {
		return 0, errors.Wrap(ledger.ErrInvalidInput, "import amount precision or range requires review")
	}
	return cents.Num().Int64(), nil
}

// importOccurredAt receives a source date string and returns a UTC timestamp.
func importOccurredAt(raw string) (time.Time, error) {
	raw = strings.TrimSpace(raw)
	for _, layout := range []string{time.RFC3339, "2006-01-02 15:04:05", "2006-01-02 15:04", time.DateOnly, "2006/01/02 15:04:05", "2006/01/02"} {
		if occurredAt, err := time.ParseInLocation(layout, raw, time.UTC); err == nil {
			return occurredAt.UTC(), nil
		}
	}

	return time.Time{}, errors.Wrap(ledger.ErrInvalidInput, "import occurredAt is invalid")
}

// respondImportError receives an import service error and writes a stable API response.
func respondImportError(c *gin.Context, log glog.Logger, err error) {
	switch {
	case errors.Is(err, importsvc.ErrImportRowLimit):
		respondAPIMessage(c, http.StatusBadRequest, "import exceeds 20000 nonempty rows; split the source file")
	case errors.Is(err, importsvc.ErrLegacyTruncated):
		respondAPIMessage(c, http.StatusConflict, "completed legacy import was truncated; use a distinct full export to recover missing rows")
	case errors.Is(err, importsvc.ErrConflict):
		respondAPIMessage(c, http.StatusConflict, "import batch state conflict")
	case errors.Is(err, importsvc.ErrInvalidInput):
		log.Debug("import input rejected", zap.Error(err))
		respondAPIMessage(c, http.StatusBadRequest, "invalid import input")
	case errors.Is(err, importsvc.ErrNotFound):
		log.Debug("import resource not found", zap.Error(err))
		respondAPIMessage(c, http.StatusNotFound, "import resource not found")
	default:
		log.Debug("import request failed", zap.Error(err))
		respondAPIMessage(c, http.StatusInternalServerError, "import request failed")
	}
}
