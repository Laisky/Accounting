package logger

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"github.com/Laisky/zap/zapcore"
	"github.com/stretchr/testify/require"
)

func TestStorageFailureFieldsNeverExposeWrappedPayload(t *testing.T) {
	for _, tc := range []struct {
		err  error
		kind string
	}{
		{errors.New("synthetic private record and credential fixture"), "storage_error"},
		{fmt.Errorf("synthetic private SQL argument: %w", context.DeadlineExceeded), "deadline_exceeded"},
		{fmt.Errorf("synthetic private SQL argument: %w", context.Canceled), "canceled"},
	} {
		enc := zapcore.NewMapObjectEncoder()
		for _, field := range StorageFailureFields(tc.err) {
			field.AddTo(enc)
		}
		require.Equal(t, map[string]any{"error_kind": tc.kind}, enc.Fields)
	}
}
