package httpserver

import (
	"bytes"
	"encoding/json"
	"net/http"

	gmw "github.com/Laisky/gin-middlewares/v7"
	"github.com/gin-gonic/gin"

	"github.com/Laisky/Accounting/backend/internal/audit"
	"github.com/Laisky/Accounting/backend/internal/auth"
	"github.com/Laisky/Accounting/backend/internal/ledger"
)

type subjectCreateRequest struct {
	Name               string `json:"name"`
	LinkedMemberUserID string `json:"linkedMemberUserId"`
}

// subjectUpdateLink distinguishes omitted association (unchanged) from literal null (unlink).
type subjectUpdateLink struct {
	Value *string
}

func (link *subjectUpdateLink) UnmarshalJSON(data []byte) error {
	var userID string
	if !bytes.Equal(bytes.TrimSpace(data), []byte("null")) {
		if err := json.Unmarshal(data, &userID); err != nil {
			return err
		}
	}
	link.Value = &userID
	return nil
}

type subjectUpdateRequest struct {
	Name               *string           `json:"name"`
	Archived           *bool             `json:"archived"`
	LinkedMemberUserID subjectUpdateLink `json:"linkedMemberUserId"`
}

// registerBookSubjectRoutes registers attribution subjects separately from membership and ACLs.
func registerBookSubjectRoutes(api *gin.RouterGroup, ledgerService *ledger.Service, auditService *audit.Service) {
	api.GET("/books/:bookID/subjects", RequireSession(), func(c *gin.Context) {
		log := gmw.GetLogger(c)
		actor, ok := auth.ActorFromContext(c.Request.Context())
		if !ok {
			respondAPIMessage(c, http.StatusUnauthorized, "authentication required")
			return
		}
		pagination, ok := parseEntryPagination(c)
		if !ok {
			return
		}
		page, err := ledgerService.ListBookSubjects(c.Request.Context(), ledger.ListBookSubjectsRequest{
			Actor: ledger.Actor{UserID: actor.UserID}, BookID: c.Param("bookID"),
			Page: pagination.Page, PageSize: pagination.PageSize,
		})
		if err != nil {
			respondLedgerError(c, log, err)
			return
		}
		c.JSON(http.StatusOK, page)
	})

	api.POST("/books/:bookID/subjects", RequireSession(), func(c *gin.Context) {
		log := gmw.GetLogger(c)
		actor, ok := auth.ActorFromContext(c.Request.Context())
		if !ok {
			respondAPIMessage(c, http.StatusUnauthorized, "authentication required")
			return
		}
		var request subjectCreateRequest
		if !decodeStrictJSON(c, &request) {
			return
		}
		subject, err := ledgerService.CreateBookSubject(c.Request.Context(), ledger.CreateBookSubjectRequest{
			Actor: ledger.Actor{UserID: actor.UserID}, BookID: c.Param("bookID"),
			Name: request.Name, LinkedMemberUserID: request.LinkedMemberUserID,
		})
		if err != nil {
			respondLedgerError(c, log, err)
			return
		}
		recordAuditEvent(c, auditService, audit.RecordRequest{
			ActorID: actor.UserID, ActorEmail: actor.Email, Action: audit.ActionBookSubjectCreated,
			TargetType: "book_subject", TargetID: subject.ID, Metadata: map[string]string{"book_id": subject.BookID},
		})
		c.JSON(http.StatusCreated, subject)
	})

	api.PATCH("/books/:bookID/subjects/:subjectID", RequireSession(), func(c *gin.Context) {
		log := gmw.GetLogger(c)
		actor, ok := auth.ActorFromContext(c.Request.Context())
		if !ok {
			respondAPIMessage(c, http.StatusUnauthorized, "authentication required")
			return
		}
		var request subjectUpdateRequest
		if !decodeStrictJSON(c, &request) {
			return
		}
		if request.Name == nil && request.Archived == nil && request.LinkedMemberUserID.Value == nil {
			respondAPIMessage(c, http.StatusBadRequest, "at least one subject field is required")
			return
		}
		subject, err := ledgerService.UpdateBookSubject(c.Request.Context(), ledger.UpdateBookSubjectRequest{
			Actor: ledger.Actor{UserID: actor.UserID}, BookID: c.Param("bookID"), SubjectID: c.Param("subjectID"),
			Name: request.Name, Archived: request.Archived, LinkedMemberUserID: request.LinkedMemberUserID.Value,
		})
		if err != nil {
			respondLedgerError(c, log, err)
			return
		}
		recordAuditEvent(c, auditService, audit.RecordRequest{
			ActorID: actor.UserID, ActorEmail: actor.Email, Action: audit.ActionBookSubjectUpdated,
			TargetType: "book_subject", TargetID: subject.ID, Metadata: map[string]string{"book_id": subject.BookID},
		})
		c.JSON(http.StatusOK, subject)
	})
}
