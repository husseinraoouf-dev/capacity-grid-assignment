package httpapi

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"

	"capacity/api/internal/capacity"
)

// maxCursorLen is far above any real name, and keeps a junk cursor from
// costing anything to decode.
const maxCursorLen = 1024

var errBadCursor = errors.New("after must be a nextCursor from a previous page")

// cursorJSON is what a cursor carries. Clients treat it as opaque; it is
// base64url JSON rather than anything cleverer only so it reads in a log.
// Name is a pointer so a cursor without one is rejected, not read as "".
type cursorJSON struct {
	Name *string `json:"name"`
	ID   int     `json:"id"`
}

func encodeCursor(c capacity.Cursor) string {
	b, _ := json.Marshal(cursorJSON{Name: &c.Name, ID: c.ID})
	return base64.RawURLEncoding.EncodeToString(b)
}

func decodeCursor(s string) (capacity.Cursor, error) {
	if len(s) > maxCursorLen {
		return capacity.Cursor{}, errBadCursor
	}
	b, err := base64.RawURLEncoding.DecodeString(s)
	if err != nil {
		return capacity.Cursor{}, errBadCursor
	}
	dec := json.NewDecoder(bytes.NewReader(b))
	dec.DisallowUnknownFields()
	var c cursorJSON
	if err := dec.Decode(&c); err != nil || c.Name == nil || c.ID < 1 {
		return capacity.Cursor{}, errBadCursor
	}
	if err := dec.Decode(&struct{}{}); err != io.EOF {
		return capacity.Cursor{}, errBadCursor
	}
	return capacity.Cursor{Name: *c.Name, ID: c.ID}, nil
}
