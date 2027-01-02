package httpserver

import (
	"net/http"
	"strconv"
	"time"

	"github.com/Laisky/Accounting/backend/internal/auth"
	"github.com/Laisky/Accounting/backend/internal/ledger"
	"github.com/Laisky/errors/v2"
	gmw "github.com/Laisky/gin-middlewares/v7"
	"github.com/Laisky/zap"
	"github.com/gin-gonic/gin"
)

func registerReportRoutes(api *gin.RouterGroup, service *ledger.Service) {
	api.GET("/books/:bookID/report", RequireSession(), func(c *gin.Context) {
		log := gmw.GetLogger(c)
		actor, ok := auth.ActorFromContext(c.Request.Context())
		if !ok {
			respondAPIMessage(c, http.StatusUnauthorized, "authentication required")
			return
		}
		from, e1 := time.Parse(time.RFC3339, c.Query("from"))
		before, e2 := time.Parse(time.RFC3339, c.Query("before"))
		page, e3 := strconv.Atoi(c.DefaultQuery("page", "1"))
		if e1 != nil || e2 != nil || e3 != nil {
			respondAPIMessage(c, http.StatusBadRequest, "invalid report filters")
			return
		}
		result, err := service.Report(c.Request.Context(), ledger.ReportRequest{Actor: ledger.Actor{UserID: actor.UserID}, BookID: c.Param("bookID"), From: from, Before: before, Page: page, Dimension: c.Query("dimension"), Currency: c.Query("currency"), SubjectID: c.Query("subject")})
		if err != nil {
			log.Debug("report failed", zap.Error(err))
			switch {
			case errors.Is(err, ledger.ErrAccessDenied):
				respondAPIMessage(c, http.StatusForbidden, "book access denied")
			case errors.Is(err, ledger.ErrInvalidInput):
				respondAPIMessage(c, http.StatusBadRequest, "invalid report filters")
			default:
				respondAPIMessage(c, http.StatusInternalServerError, "report unavailable")
			}
			return
		}
		c.JSON(http.StatusOK, result)
	})
}
