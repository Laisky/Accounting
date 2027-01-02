package logger

import (
	"context"
	"errors"

	"github.com/Laisky/zap"
)

// StorageFailureFields emits a bounded operation failure category, never the
// driver's wrapped error text (which may contain record values or credentials).
// Callers retain their fixed log message and existing request/trace context.
func StorageFailureFields(err error) []zap.Field {
	kind := "storage_error"
	switch {
	case errors.Is(err, context.DeadlineExceeded):
		kind = "deadline_exceeded"
	case errors.Is(err, context.Canceled):
		kind = "canceled"
	}
	return []zap.Field{zap.String("error_kind", kind)}
}
