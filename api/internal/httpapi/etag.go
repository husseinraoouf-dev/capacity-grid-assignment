package httpapi

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"strconv"
	"strings"
	"sync"
)

// maxPooledBody keeps one huge response from pinning its buffer in the pool.
const maxPooledBody = 4 << 20

var bodyBuffers = sync.Pool{New: func() any { return new(bytes.Buffer) }}

// etag makes successful GETs revalidatable. The body is buffered and tagged
// with a hash of its bytes, so the tag changes exactly when the data does,
// with no version bookkeeping in the store: a PATCH that moves a person over
// capacity changes the cells, the summary and the people list, and each of
// their tags with them.
//
// "private, no-cache" lets the browser keep a copy but makes it ask every
// time; an unchanged answer then costs a 304 instead of the JSON. The query
// still runs, so this saves transfer and parsing, not database time.
//
// It must sit inside compress, so the tag is of the plain JSON and one tag
// covers both encodings (compress marks it weak when it gzips). Writes get
// no-store: their responses describe one moment and must never be replayed.
func etag(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Cache-Control", "no-store")
			next.ServeHTTP(w, r)
			return
		}

		buf := bodyBuffers.Get().(*bytes.Buffer)
		buf.Reset()
		defer func() {
			if buf.Cap() <= maxPooledBody {
				bodyBuffers.Put(buf)
			}
		}()

		ew := &etagWriter{ResponseWriter: w, buf: buf}
		next.ServeHTTP(ew, r)
		if ew.passthrough {
			return
		}

		sum := sha256.Sum256(buf.Bytes())
		tag := `"` + hex.EncodeToString(sum[:16]) + `"`
		h := w.Header()
		h.Set("ETag", tag)
		h.Set("Cache-Control", "private, no-cache")
		if noneMatch(r.Header.Get("If-None-Match"), tag) {
			h.Del("Content-Type")
			h.Del("Content-Length")
			w.WriteHeader(http.StatusNotModified)
			return
		}
		h.Set("Content-Length", strconv.Itoa(buf.Len()))
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(buf.Bytes())
	})
}

// etagWriter holds back a 200 until the whole body is known. Any other
// status goes straight through: errors are never tagged or cached.
type etagWriter struct {
	http.ResponseWriter
	buf         *bytes.Buffer
	status      int
	passthrough bool
}

func (e *etagWriter) WriteHeader(code int) {
	if code < 200 { // informational; the real status is still to come
		e.ResponseWriter.WriteHeader(code)
		return
	}
	if e.status != 0 {
		return
	}
	e.status = code
	if code != http.StatusOK {
		e.passthrough = true
		e.ResponseWriter.WriteHeader(code)
	}
}

func (e *etagWriter) Write(b []byte) (int, error) {
	if e.status == 0 {
		e.WriteHeader(http.StatusOK)
	}
	if e.passthrough {
		return e.ResponseWriter.Write(b)
	}
	return e.buf.Write(b)
}

func (e *etagWriter) Unwrap() http.ResponseWriter { return e.ResponseWriter }

// noneMatch reports whether an If-None-Match header ("*" or a list of
// possibly weak tags) matches tag. If-None-Match always compares weakly, so
// W/"x" matches "x"; that is what lets a tag seen on a gzipped response
// revalidate a plain one and the other way round.
func noneMatch(header, tag string) bool {
	if header == "" {
		return false
	}
	want := strings.TrimPrefix(tag, "W/")
	for _, candidate := range strings.Split(header, ",") {
		candidate = strings.TrimSpace(candidate)
		if candidate == "*" || strings.TrimPrefix(candidate, "W/") == want {
			return true
		}
	}
	return false
}
