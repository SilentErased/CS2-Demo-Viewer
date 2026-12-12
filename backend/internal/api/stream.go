package api

import (
	"context"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"cs2viewer.local/companion/internal/storage"
	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
)

func (s *Server) stream_import(w http.ResponseWriter, r *http.Request) {
	if !extension_origin.MatchString(r.Header.Get("Origin")) {
		fail(w, 403, "use the FACEIT extension to stream the demo")
		return
	}
	id := r.PathValue("id")
	if !valid_id.MatchString(id) {
		fail(w, 400, "invalid match ID")
		return
	}
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true})
	if err != nil {
		return
	}
	defer conn.CloseNow()
	conn.SetReadLimit(256 << 10)
	ctx, cancel := context.WithTimeout(s.context, 10*time.Minute)
	defer cancel()
	dir, initial, _ := s.begin_import(id)
	if dir == "" {
		if initial.State == "receiving" {
			initial.State = "pending"
		}
		wsjson.Write(ctx, conn, initial)
		conn.Close(websocket.StatusNormalClosure, "")
		return
	}
	if err := wsjson.Write(ctx, conn, initial); err != nil {
		s.fail_upload(id, dir, "Chrome closed the demo upload")
		return
	}
	if err := receive_demo(ctx, conn, filepath.Join(dir, "input")); err != nil {
		s.fail_upload(id, dir, err.Error())
		wsjson.Write(ctx, conn, status{ID: id, State: "failed", Error: err.Error()})
	} else {
		go s.process(id, dir, "")
		wsjson.Write(ctx, conn, status{ID: id, State: "parsing"})
	}
	conn.Close(websocket.StatusNormalClosure, "")
}

func receive_demo(ctx context.Context, conn *websocket.Conn, path string) error {
	file, err := os.OpenFile(path, os.O_RDWR|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return errors.New("could not save the demo upload")
	}
	defer file.Close()
	var received int64
	for {
		kind, reader, err := conn.Reader(ctx)
		if err != nil {
			return errors.New("Chrome interrupted the demo upload")
		}
		if kind == websocket.MessageText {
			command, err := io.ReadAll(io.LimitReader(reader, 8))
			if err != nil || string(command) != "finish" {
				return errors.New("invalid end of demo upload")
			}
			break
		}
		count, err := io.Copy(file, io.LimitReader(reader, storage.MaxUpload-received+1))
		received += count
		if received > storage.MaxUpload {
			return errors.New("the demo exceeds 1024 MiB")
		}
		if err != nil {
			return errors.New("could not write the demo upload")
		}
	}
	var magic [8]byte
	if _, err := file.ReadAt(magic[:], 0); err != nil || !storage.DemoSignature(magic[:]) {
		return errors.New("FACEIT returned an unrecognized demo file")
	}
	if err := file.Close(); err != nil {
		return errors.New("could not finish writing the demo upload")
	}
	return nil
}
