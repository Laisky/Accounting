package httpserver

import (
	"bytes"
	"encoding/json"
	"net/http"
	"strings"

	"github.com/Laisky/errors/v2"
	gmw "github.com/Laisky/gin-middlewares/v7"
	"github.com/gin-gonic/gin"

	"github.com/Laisky/Accounting/backend/internal/audit"
	"github.com/Laisky/Accounting/backend/internal/auth"
	"github.com/Laisky/Accounting/backend/internal/ledger"
)

type subjectCreateRequest struct {
	Name               string `json:"name"`
	LinkedMemberUserID string `json:"linkedMemberUserId"`
	MemberIdentifier   string `json:"memberIdentifier"`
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
	MemberIdentifier   string            `json:"memberIdentifier"`
	Archived           *bool             `json:"archived"`
	LinkedMemberUserID subjectUpdateLink `json:"linkedMemberUserId"`
}

// registerBookSubjectRoutes registers attribution subjects separately from membership and ACLs.
func registerBookSubjectRoutes(api *gin.RouterGroup, ledgerService *ledger.Service, authService *auth.Service, auditService *audit.Service) {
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
		identifier := strings.TrimSpace(request.MemberIdentifier)
		if identifier != "" {
			if strings.TrimSpace(request.LinkedMemberUserID) != "" {
				respondAPIMessage(c, http.StatusBadRequest, "invalid member identifier")
				return
			}
			linkedID, ok := resolveSubjectMemberIdentifier(c, ledgerService, authService, actor.UserID, identifier)
			if !ok {
				return
			}
			request.LinkedMemberUserID = linkedID
		}
		subject, err := ledgerService.CreateBookSubject(c.Request.Context(), ledger.CreateBookSubjectRequest{
			Actor: ledger.Actor{UserID: actor.UserID}, BookID: c.Param("bookID"),
			Name: request.Name, LinkedMemberUserID: request.LinkedMemberUserID,
		})
		if err != nil {
			if identifier != "" && errors.Is(err, ledger.ErrInvalidInput) {
				respondAPIMessage(c, http.StatusBadRequest, "no matching active ledger member")
				return
			}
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
		identifier := strings.TrimSpace(request.MemberIdentifier)
		if identifier != "" {
			if request.LinkedMemberUserID.Value != nil {
				respondAPIMessage(c, http.StatusBadRequest, "invalid member identifier")
				return
			}
			linkedID, ok := resolveSubjectMemberIdentifier(c, ledgerService, authService, actor.UserID, identifier)
			if !ok {
				return
			}
			request.LinkedMemberUserID.Value = &linkedID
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
			if identifier != "" && errors.Is(err, ledger.ErrInvalidInput) {
				respondAPIMessage(c, http.StatusBadRequest, "no matching active ledger member")
				return
			}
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

// resolveSubjectMemberIdentifier checks manager authority before any exact registration lookup.
// The mutation subsequently validates current membership again; neither path grants access.
func resolveSubjectMemberIdentifier(c *gin.Context, ledgerService *ledger.Service, authService *auth.Service, userID, identifier string) (string, bool) {
	if len(identifier) > 254 {
		respondAPIMessage(c, http.StatusBadRequest, "invalid member identifier")
		return "", false
	}
	book, err := ledgerService.GetBook(c.Request.Context(), ledger.GetBookRequest{
		Actor: ledger.Actor{UserID: userID}, BookID: c.Param("bookID"),
	})
	if err != nil {
		respondLedgerError(c, gmw.GetLogger(c), err)
		return "", false
	}
	if book.Role != ledger.RoleOwner && book.Role != ledger.RoleAdministrator {
		respondAPIMessage(c, http.StatusForbidden, "ledger access denied")
		return "", false
	}
	lookup := auth.ResolveUserRequest{UserID: identifier}
	if strings.Contains(identifier, "@") {
		lookup = auth.ResolveUserRequest{Email: identifier}
	}
	user, err := authService.ResolveUser(c.Request.Context(), lookup)
	if err != nil || ledgerService.ValidateSubjectMemberLink(c.Request.Context(), ledger.Actor{UserID: userID}, c.Param("bookID"), user.ID) != nil {
		respondAPIMessage(c, http.StatusBadRequest, "no matching active ledger member")
		return "", false
	}
	return user.ID, true
}
