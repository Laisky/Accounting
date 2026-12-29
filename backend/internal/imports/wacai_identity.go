package imports

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"math/big"
	"slices"
	"strconv"
	"strings"
	"time"
)

// WacaiRowIdentities returns versioned source identities, independent of file bytes,
// row order, destination mapping, and local edits. A source transaction ID is
// preferred when the export explicitly provides it; otherwise normalized source
// content plus occurrence number preserves multiplicity of identical transactions.
func WacaiRowIdentities(rows []PreviewRow) map[int]string {
	result := make(map[int]string, len(rows))
	counts := make(map[string]int)
	for _, row := range rows {
		if id := wacaiSourceID(row.Raw); id != "" {
			result[row.RowNumber] = "wacai:v1:id:" + hashWacaiIdentity([]string{row.Book, id})
			continue
		}
		tags := append([]string{}, row.Tags...)
		participants := append([]string{}, row.Participants...)
		slices.Sort(tags)
		slices.Sort(participants)
		amount := strings.ReplaceAll(strings.TrimSpace(row.Amount), ",", "")
		if decimal, ok := new(big.Rat).SetString(amount); ok {
			amount = decimal.RatString()
		}
		date := strings.TrimSpace(row.OccurredAt)
		for _, layout := range []string{time.RFC3339, "2006-01-02 15:04:05", "2006-01-02 15:04", time.DateOnly, "2006/01/02 15:04:05", "2006/01/02"} {
			if occurredAt, err := time.ParseInLocation(layout, date, time.UTC); err == nil {
				date = occurredAt.UTC().Format(time.RFC3339Nano)
				break
			}
		}
		fields := []any{date, row.Type, amount, row.Currency, row.Account, row.DestinationAccount,
			row.Category, row.Book, row.Member, participants, row.Merchant, row.Attribute, row.Note, tags}
		fingerprint := hashWacaiIdentity(fields)
		counts[fingerprint]++
		result[row.RowNumber] = "wacai:v1:row:" + fingerprint + ":" + strconv.Itoa(counts[fingerprint])
	}
	return result
}

func wacaiSourceID(raw map[string]string) string {
	var id string
	for header, value := range raw {
		switch strings.ToLower(strings.TrimSpace(header)) {
		case "transaction id", "transaction_id", "transactionid", "交易id", "交易编号":
			value = strings.TrimSpace(value)
			if value == "" {
				continue
			}
			if id != "" && id != value {
				return ""
			}
			id = value
		}
	}
	return id
}

func hashWacaiIdentity(value any) string {
	// All callers marshal scalar/string lists; none can fail encoding.
	data, _ := json.Marshal(value)
	digest := sha256.Sum256(data)
	return hex.EncodeToString(digest[:])
}
