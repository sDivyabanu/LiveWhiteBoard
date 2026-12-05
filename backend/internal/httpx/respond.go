// Package httpx contains shared HTTP helpers: JSON responses, typed API
// errors, request decoding and middleware.
package httpx

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strings"
)

// Error is an API error with a stable machine-readable code and a message
// that is safe to show to end users. Internal causes are never serialized.
type Error struct {
	Status  int
	Code    string
	Message string
	Cause   error
}

func (e *Error) Error() string {
	if e.Cause != nil {
		return fmt.Sprintf("%s: %s: %v", e.Code, e.Message, e.Cause)
	}
	return e.Code + ": " + e.Message
}

func (e *Error) Unwrap() error { return e.Cause }

// Constructors for common API errors.
func BadRequest(code, msg string) *Error { return &Error{Status: 400, Code: code, Message: msg} }
func Unauthorized(msg string) *Error     { return &Error{Status: 401, Code: "unauthorized", Message: msg} }
func Forbidden(code, msg string) *Error  { return &Error{Status: 403, Code: code, Message: msg} }
func NotFound(msg string) *Error         { return &Error{Status: 404, Code: "not_found", Message: msg} }
func Conflict(code, msg string) *Error   { return &Error{Status: 409, Code: code, Message: msg} }
func Gone(code, msg string) *Error       { return &Error{Status: 410, Code: code, Message: msg} }
func TooMany(code, msg string) *Error    { return &Error{Status: 429, Code: code, Message: msg} }
func Unavailable(code, msg string) *Error {
	return &Error{Status: 503, Code: code, Message: msg}
}

// JSON writes v as a JSON response with the given status.
func JSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	if v != nil {
		_ = json.NewEncoder(w).Encode(v)
	}
}

// NoContent writes a 204 response.
func NoContent(w http.ResponseWriter) { w.WriteHeader(http.StatusNoContent) }

// WriteError converts err into a JSON error response. Unknown errors become a
// generic 500 and are logged with their cause; the cause is never returned.
func WriteError(w http.ResponseWriter, r *http.Request, err error) {
	var apiErr *Error
	if !errors.As(err, &apiErr) {
		slog.ErrorContext(r.Context(), "internal error", "err", err, "path", r.URL.Path, "request_id", RequestID(r.Context()))
		apiErr = &Error{Status: 500, Code: "internal", Message: "Something went wrong. Please try again."}
	} else if apiErr.Status >= 500 {
		slog.ErrorContext(r.Context(), "server error", "err", err, "path", r.URL.Path, "request_id", RequestID(r.Context()))
	}
	if apiErr.Status == http.StatusTooManyRequests {
		w.Header().Set("Retry-After", "30")
	}
	JSON(w, apiErr.Status, map[string]any{
		"error": map[string]string{"code": apiErr.Code, "message": apiErr.Message},
	})
}

// Handler is an http handler that returns an error.
type Handler func(w http.ResponseWriter, r *http.Request) error

// H adapts a Handler to http.HandlerFunc.
func H(h Handler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if err := h(w, r); err != nil {
			WriteError(w, r, err)
		}
	}
}

// Decode reads a JSON body into dst, rejecting unknown fields, trailing
// data and non-JSON content types.
func Decode(r *http.Request, dst any) error {
	ct := r.Header.Get("Content-Type")
	if ct != "" && !strings.HasPrefix(strings.ToLower(ct), "application/json") {
		return &Error{Status: 415, Code: "unsupported_media_type", Message: "Expected application/json."}
	}
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			return &Error{Status: 413, Code: "body_too_large", Message: "Request body is too large."}
		}
		if errors.Is(err, io.EOF) {
			return BadRequest("invalid_body", "Request body is required.")
		}
		return BadRequest("invalid_body", "Request body is not valid JSON.")
	}
	if dec.More() {
		return BadRequest("invalid_body", "Request body must contain a single JSON object.")
	}
	return nil
}
