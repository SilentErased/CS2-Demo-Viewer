package api

import (
	"bufio"
	"compress/gzip"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"cs2viewer.local/companion/internal/assetsetup"
	"cs2viewer.local/companion/internal/collision"
	"cs2viewer.local/companion/internal/engine"
	"cs2viewer.local/companion/internal/model"
	"cs2viewer.local/companion/internal/storage"
	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
)

var valid_id = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,96}$`)
var extension_origin = regexp.MustCompile(`^chrome-extension://[a-p]{32}$`)

type status struct {
	ID             string `json:"id"`
	State          string `json:"state"`
	Error          string `json:"error,omitempty"`
	RetryInBrowser bool   `json:"retry_in_browser,omitempty"`
}

type job struct {
	status  status
	changed chan struct{}
}

type Server struct {
	context        context.Context
	data           string
	assets         string
	site           fs.FS
	port           string
	jobs           map[string]*job
	mu             sync.Mutex
	slots          chan struct{}
	analysis_slots chan struct{}
}

func New(ctx context.Context, data, assets, port string, site fs.FS) (http.Handler, error) {
	if err := os.MkdirAll(data, 0700); err != nil {
		return nil, err
	}
	s := &Server{context: ctx, data: data, assets: assets, site: site, port: port, jobs: map[string]*job{}, slots: make(chan struct{}, 1), analysis_slots: make(chan struct{}, 1)}
	mux := http.NewServeMux()
	setup := assetsetup.New(assets)
	mux.HandleFunc("POST /api/storage/clear/{group}", func(w http.ResponseWriter, r *http.Request) { s.clear_storage(w, r, setup) })
	mux.HandleFunc("GET /api/storage", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Origin") != "" && r.Header.Get("Origin") != "http://"+r.Host {
			fail(w, 403, "use the local viewer to read storage paths")
			return
		}
		dir, _ := filepath.Abs(s.assets)
		data_dir, _ := filepath.Abs(s.data)
		send(w, 200, map[string]any{"assets": dir, "matches": data_dir, "asset_usage": setup.Usage()})
	})
	mux.HandleFunc("GET /api/matches/{id}/3d", func(w http.ResponseWriter, r *http.Request) {
		match, _, ok := s.match(w, r)
		if ok {
			send(w, http.StatusOK, setup.Status(match.Map))
		}
	})
	mux.HandleFunc("POST /api/matches/{id}/3d", func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if r.Header.Get("X-CS2-Viewer") != "1" || origin != "" && origin != "http://"+r.Host {
			fail(w, 403, "use the local viewer to prepare assets")
			return
		}
		match, _, ok := s.match(w, r)
		if ok {
			send(w, http.StatusAccepted, setup.Start(ctx, match.Map, r.URL.Query().Get("retry") == "1"))
		}
	})
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, _ *http.Request) {
		send(w, http.StatusOK, map[string]any{"status": "ok", "version": 1})
	})
	mux.HandleFunc("POST /api/import", s.import_demo)
	mux.HandleFunc("GET /api/import/{id}/stream", s.stream_import)
	mux.HandleFunc("GET /api/jobs/{id}", s.job_status)
	mux.HandleFunc("GET /api/jobs/{id}/ws", s.watch)
	mux.HandleFunc("GET /api/steam/identity", steam_identity)
	mux.HandleFunc("GET /api/matches", s.library)
	mux.HandleFunc("GET /api/matches/{id}/result", s.replay_result)
	mux.HandleFunc("GET /api/matches/{id}", s.get_match)
	mux.HandleFunc("DELETE /api/matches/{id}", s.delete_match)
	mux.HandleFunc("GET /api/matches/{id}/rounds/{number}", s.get_round)
	mux.HandleFunc("GET /api/matches/{id}/analysis", s.get_analysis)
	mux.HandleFunc("GET /map_assets/{map}/{file}", s.map_asset)
	mux.HandleFunc("GET /maps/{map}/{file}", s.map_asset)
	for _, kind := range []string{"players", "weapons", "viewmodels", "effects", "sounds"} {
		mux.HandleFunc("GET /"+kind+"/{file}", func(w http.ResponseWriter, r *http.Request) {
			file := r.PathValue("file")
			if file == "manifest.json" && !setup.HasKind(kind) {
				w.Header().Set("Cache-Control", "no-store")
				w.WriteHeader(http.StatusNoContent)
				return
			}
			s.scene_asset(w, r, kind, file)
		})
	}
	mux.HandleFunc("GET /match/{id}", func(w http.ResponseWriter, r *http.Request) {
		if !valid_id.MatchString(r.PathValue("id")) {
			http.NotFound(w, r)
			return
		}
		site_index(w, r, site, "replay.html")
	})
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) { site_index(w, r, site, "index.html") })
	mux.HandleFunc("GET /showcase.mp4", func(w http.ResponseWriter, r *http.Request) {
		if try_asset(w, r, os.DirFS("."), "showcase.mp4") {
			return
		}
		if path, err := os.Executable(); err == nil && try_asset(w, r, os.DirFS(filepath.Dir(path)), "showcase.mp4") {
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("GET /setup-3d", func(w http.ResponseWriter, r *http.Request) { site_index(w, r, site, "setup-3d.html") })
	if site != nil {
		mux.Handle("GET /assets/", http.FileServerFS(site))
		for _, file := range []string{"weapons.png", "detail.png", "cs2-logo.svg", "cs2-icon.png", "favicon.ico", "skunk-mark.svg", "skunk-mark-solid.svg"} {
			mux.HandleFunc("GET /"+file, func(w http.ResponseWriter, r *http.Request) { serve_asset(w, r, site, file) })
		}
		mux.HandleFunc("GET /fonts/{file}", func(w http.ResponseWriter, r *http.Request) {
			file := r.PathValue("file")
			if asset_name.MatchString(file) && strings.HasSuffix(file, ".woff2") {
				serve_asset(w, r, site, "fonts/"+file)
				return
			}
			http.NotFound(w, r)
		})
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host := r.Host
		if host != "localhost:"+s.port && host != "127.0.0.1:"+s.port && host != "[::1]:"+s.port {
			fail(w, http.StatusForbidden, "use the localhost companion address")
			return
		}
		origin := r.Header.Get("Origin")
		extension := extension_origin.MatchString(origin)
		local := origin == "" || origin == "http://"+host
		if !local && !extension {
			fail(w, http.StatusForbidden, "origin is not permitted")
			return
		}
		if extension {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type, X-CS2-Viewer")
			w.Header().Add("Vary", "Origin")
		}
		if r.Method == http.MethodOptions && (local || extension) {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		mux.ServeHTTP(w, r)
	}), nil
}

func site_index(w http.ResponseWriter, r *http.Request, site fs.FS, name string) {
	if site == nil {
		fail(w, http.StatusServiceUnavailable, "build the embedded frontend with npm run build in frontend")
		return
	}
	content, err := fs.ReadFile(site, name)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	w.Write(content)
}

func send(w http.ResponseWriter, code int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(value)
}

func fail(w http.ResponseWriter, code int, reason string) {
	send(w, code, map[string]string{"error": reason})
}

func (s *Server) snapshot(id string) (status, <-chan struct{}, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if j := s.jobs[id]; j != nil {
		return j.status, j.changed, true
	}
	if _, err := os.Stat(filepath.Join(s.data, id, "match.json")); err == nil {
		return status{ID: id, State: "ready"}, nil, true
	}
	return status{}, nil, false
}

func (s *Server) job_status(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !valid_id.MatchString(id) {
		http.NotFound(w, r)
		return
	}
	state, _, ok := s.snapshot(id)
	if !ok {
		fail(w, 404, "import not found")
		return
	}
	send(w, 200, state)
}

func (s *Server) watch(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !valid_id.MatchString(id) {
		http.NotFound(w, r)
		return
	}
	if _, _, ok := s.snapshot(id); !ok {
		fail(w, 404, "import not found")
		return
	}
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true})
	if err != nil {
		return
	}
	defer conn.CloseNow()
	ctx := conn.CloseRead(r.Context())
	for {
		state, changed, ok := s.snapshot(id)
		if !ok {
			return
		}
		write_ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
		err := wsjson.Write(write_ctx, conn, state)
		cancel()
		if err != nil {
			return
		}
		if changed == nil || state.State == "ready" || state.State == "failed" {
			conn.Close(websocket.StatusNormalClosure, "")
			return
		}
		select {
		case <-changed:
		case <-ctx.Done():
			return
		}
	}
}

func (s *Server) update(id, state, reason string) {
	s.update_job(status{ID: id, State: state, Error: reason})
}

func (s *Server) update_job(next status) {
	s.mu.Lock()
	defer s.mu.Unlock()
	j := s.jobs[next.ID]
	close(j.changed)
	j.changed = make(chan struct{})
	j.status = next
}

func (s *Server) import_demo(w http.ResponseWriter, r *http.Request) {
	if r.Header.Get("X-CS2-Viewer") != "1" {
		fail(w, 403, "missing companion request header")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, storage.MaxUpload)
	defer r.Body.Close()
	id := r.URL.Query().Get("id")
	var demo_url string
	if strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
		var body struct {
			ID      string `json:"id"`
			DemoURL string `json:"demo_url"`
		}
		decoder := json.NewDecoder(io.LimitReader(r.Body, 16<<10))
		decoder.DisallowUnknownFields()
		if err := decoder.Decode(&body); err != nil {
			fail(w, 400, "invalid demo URL request")
			return
		}
		if _, err := faceit_url(body.DemoURL); err != nil {
			fail(w, 400, err.Error())
			return
		}
		id, demo_url = body.ID, body.DemoURL
	}
	if id == "" {
		token := make([]byte, 16)
		if _, err := rand.Read(token); err != nil {
			fail(w, 500, "could not create import identifier")
			return
		}
		id = hex.EncodeToString(token)
	}
	if !valid_id.MatchString(id) {
		fail(w, 400, "invalid match ID")
		return
	}

	dir, initial, code := s.begin_import(id)
	if dir == "" {
		if initial.Error != "" {
			fail(w, code, initial.Error)
		} else {
			send(w, code, initial)
		}
		return
	}
	if demo_url == "" {
		if err := write_input(dir, r.Body); err != nil {
			s.fail_upload(id, dir, "upload failed: "+err.Error())
			var too_large *http.MaxBytesError
			if errors.As(err, &too_large) {
				fail(w, 413, "the upload exceeds 1024 MiB")
				return
			}
			fail(w, 400, "upload failed: "+err.Error())
			return
		}
	}
	go s.process(id, dir, demo_url)
	send(w, http.StatusAccepted, initial)
}

func (s *Server) begin_import(id string) (string, status, int) {
	s.mu.Lock()
	if existing := s.jobs[id]; existing != nil && existing.status.State != "failed" {
		state := existing.status
		s.mu.Unlock()
		return "", state, http.StatusAccepted
	}
	if _, err := os.Stat(filepath.Join(s.data, id, "match.json")); err == nil {
		s.mu.Unlock()
		return "", status{ID: id, State: "ready"}, http.StatusOK
	}
	select {
	case s.slots <- struct{}{}:
	default:
		s.mu.Unlock()
		return "", status{ID: id, State: "failed", Error: "another demo is being imported"}, http.StatusTooManyRequests
	}
	j := &job{status: status{ID: id, State: "receiving"}, changed: make(chan struct{})}
	s.jobs[id] = j
	s.mu.Unlock()

	dir, err := os.MkdirTemp(s.data, ".import-")
	if err != nil {
		message := "could not create a temporary import"
		s.fail_upload(id, "", message)
		return "", status{ID: id, State: "failed", Error: message}, http.StatusInternalServerError
	}
	return dir, status{ID: id, State: "receiving"}, http.StatusAccepted
}

func (s *Server) fail_upload(id, dir, message string) {
	if dir != "" {
		os.RemoveAll(dir)
	}
	<-s.slots
	s.update(id, "failed", message)
}

func write_input(dir string, data io.Reader) error {
	file, err := os.OpenFile(filepath.Join(dir, "input"), os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	err = storage.CopyLimited(file, data, storage.MaxUpload)
	return errors.Join(err, file.Close())
}

func (s *Server) process(id, dir, demo_url string) {
	var download_error error
	defer func() {
		os.RemoveAll(dir)
		<-s.slots
		if download_error != nil {
			s.update_job(status{ID: id, State: "failed", Error: download_error.Error(), RetryInBrowser: true})
		}
	}()
	ctx, cancel := context.WithTimeout(s.context, 25*time.Minute)
	defer cancel()
	if demo_url != "" {
		s.update(id, "downloading", "")
		if download_error = download(ctx, demo_url, dir); download_error != nil {
			return
		}
	}
	s.update(id, "parsing", "")
	cmd := exec.CommandContext(ctx, os.Args[0], "--parse", dir, id)
	child_output, err := cmd.CombinedOutput()
	if err != nil {
		log.Printf("parser failed for %s: %v\n%s", id, err, child_output)
		message := strings.TrimSpace(string(child_output))
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			message = "demo parsing timed out"
		}
		if message == "" || strings.Contains(message, "\n") || len(message) > 300 {
			message = "the parser could not read this demo"
		}
		s.update(id, "failed", message)
		return
	}
	if err := os.Remove(filepath.Join(dir, "input")); err != nil {
		s.update(id, "failed", "could not finish demo import")
		return
	}
	if err := os.Rename(dir, filepath.Join(s.data, id)); err != nil {
		s.update(id, "failed", "could not save parsed demo")
		return
	}
	s.update(id, "ready", "")
}

func faceit_url(raw string) (*url.URL, error) {
	u, err := faceit_cdn_url(raw)
	if err != nil {
		return nil, err
	}
	path := strings.ToLower(u.Path)
	if !strings.HasSuffix(path, ".dem") && !strings.HasSuffix(path, ".dem.gz") && !strings.HasSuffix(path, ".dem.zst") {
		return nil, fmt.Errorf("expected a .dem, .dem.gz or .dem.zst file on FACEIT's CDN")
	}
	return u, nil
}

func faceit_cdn_url(raw string) (*url.URL, error) {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.User != nil || (u.Port() != "" && u.Port() != "443") {
		return nil, fmt.Errorf("expected an HTTPS FACEIT demo URL")
	}
	host := strings.ToLower(u.Hostname())
	if host != "faceit-cdn.net" && !strings.HasSuffix(host, ".faceit-cdn.net") {
		return nil, fmt.Errorf("expected a download on FACEIT's CDN")
	}
	return u, nil
}

func download(ctx context.Context, raw, dir string) error {
	u, err := faceit_url(raw)
	if err != nil {
		return err
	}
	transport := http.DefaultTransport.(*http.Transport).Clone()
	defer transport.CloseIdleConnections()
	transport.Proxy = nil
	transport.DisableCompression = true
	transport.ResponseHeaderTimeout = 15 * time.Second
	transport.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
		host, port, err := net.SplitHostPort(addr)
		if err != nil {
			return nil, err
		}
		resolved, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
		if err != nil {
			return nil, err
		}
		dial_ctx, cancel := context.WithTimeout(ctx, 12*time.Second)
		defer cancel()
		dialer := net.Dialer{Timeout: 4 * time.Second}
		for _, address := range resolved {
			ip := address.Unmap()
			if !ip.IsGlobalUnicast() || ip.IsPrivate() || netip.MustParsePrefix("100.64.0.0/10").Contains(ip) {
				continue
			}
			conn, err := dialer.DialContext(dial_ctx, network, net.JoinHostPort(ip.String(), port))
			if err == nil {
				return conn, nil
			}
		}
		return nil, fmt.Errorf("could not connect to the FACEIT CDN")
	}
	client := &http.Client{Transport: transport, CheckRedirect: func(req *http.Request, via []*http.Request) error {
		if len(via) > 4 {
			return fmt.Errorf("too many demo redirects")
		}
		_, err := faceit_cdn_url(req.URL.String())
		return err
	}}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return fmt.Errorf("could not prepare FACEIT download")
	}
	req.Header.Set("Accept", "application/octet-stream, */*")
	res, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("could not reach the FACEIT demo CDN")
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("FACEIT CDN returned HTTP %d", res.StatusCode)
	}
	if res.ContentLength > storage.MaxUpload {
		return fmt.Errorf("FACEIT demo exceeds 1024 MiB")
	}
	body := bufio.NewReader(res.Body)
	magic, err := body.Peek(8)
	if err != nil || !storage.DemoSignature(magic) {
		return fmt.Errorf("FACEIT CDN did not return a valid demo or compressed archive")
	}
	return write_input(dir, body)
}

func (s *Server) match(w http.ResponseWriter, r *http.Request) (model.Match, string, bool) {
	id := r.PathValue("id")
	if !valid_id.MatchString(id) {
		fail(w, 404, "match not found")
		return model.Match{}, "", false
	}
	path := filepath.Join(s.data, id)
	match, err := storage.Match(path)
	if err != nil {
		fail(w, 404, "match not found")
		return model.Match{}, "", false
	}
	return match, path, true
}

func (s *Server) get_match(w http.ResponseWriter, r *http.Request) {
	match, _, ok := s.match(w, r)
	if ok {
		send(w, 200, match)
	}
}

func (s *Server) get_round(w http.ResponseWriter, r *http.Request) {
	match, path, ok := s.match(w, r)
	if !ok {
		return
	}
	n, err := strconv.Atoi(r.PathValue("number"))
	if err != nil || n < 1 || n > len(match.Rounds) {
		fail(w, 404, "round not found")
		return
	}
	file, err := os.Open(storage.RoundPath(path, n))
	if err != nil {
		fail(w, 404, "round not found")
		return
	}
	defer file.Close()
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "private, max-age=86400")
	w.Header().Set("Vary", "Accept-Encoding")
	if slices.ContainsFunc(strings.Split(r.Header.Get("Accept-Encoding"), ","), func(value string) bool {
		return strings.TrimSpace(value) == "gzip"
	}) {
		w.Header().Set("Content-Encoding", "gzip")
		io.Copy(w, file)
		return
	}
	reader, err := gzip.NewReader(file)
	if err != nil {
		fail(w, 500, "round could not be decoded")
		return
	}
	defer reader.Close()
	io.Copy(w, reader)
}

var asset_name = regexp.MustCompile(`^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,95}$`)
var radar_asset = regexp.MustCompile(`^radar(?:_[a-z0-9_]+)?\.png$`)

func serve_asset(w http.ResponseWriter, r *http.Request, files fs.FS, name string) {
	if files == nil || !try_asset(w, r, files, name) {
		http.NotFound(w, r)
	}
}

func try_asset(w http.ResponseWriter, r *http.Request, files fs.FS, name string) bool {
	file, err := files.Open(name)
	if err != nil {
		return false
	}
	defer file.Close()
	info, err := file.Stat()
	body, seekable := file.(io.ReadSeeker)
	if err != nil || !info.Mode().IsRegular() || !seekable {
		return false
	}
	http.ServeContent(w, r, info.Name(), info.ModTime(), body)
	return true
}

func (s *Server) scene_asset(w http.ResponseWriter, r *http.Request, kind, file string) {
	if !asset_name.MatchString(file) {
		http.NotFound(w, r)
		return
	}
	switch filepath.Ext(file) {
	case ".json", ".glb", ".webp", ".webm", ".png", ".bin":
	default:
		http.NotFound(w, r)
		return
	}
	if root, err := os.OpenRoot(s.assets); err == nil {
		defer root.Close()
		if try_asset(w, r, root.FS(), kind+"/"+file) {
			return
		}
	}
	if file == "manifest.json" {
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(http.StatusNoContent)
		return
	}
	http.NotFound(w, r)
}

func (s *Server) map_asset(w http.ResponseWriter, r *http.Request) {
	level, file := r.PathValue("map"), r.PathValue("file")
	if !valid_id.MatchString(level) || !asset_name.MatchString(file) {
		http.NotFound(w, r)
		return
	}
	switch file {
	case "world.glb", "world_lo.glb", "hull.glb", "entities.glb", "overview.json", "manifest.json",
		"sky.webp", "sky.json", "lightmap.webp", "probes.bin", "light.json":
	default:
		if !radar_asset.MatchString(file) {
			http.NotFound(w, r)
			return
		}
	}
	if root, err := os.OpenRoot(s.assets); err == nil {
		defer root.Close()
		if try_asset(w, r, root.FS(), "maps/"+level+"/"+file) {
			return
		}
	}
	if file == "manifest.json" || file == "overview.json" || radar_asset.MatchString(file) {
		if s.site != nil && try_asset(w, r, s.site, "radar/"+level+"/"+file) {
			return
		}
		if file == "manifest.json" || file == "overview.json" {
			w.Header().Set("Cache-Control", "no-store")
			w.WriteHeader(http.StatusNoContent)
			return
		}
	}
	http.NotFound(w, r)
}

func (s *Server) get_analysis(w http.ResponseWriter, r *http.Request) {
	match, path, ok := s.match(w, r)
	if !ok {
		return
	}
	player := r.URL.Query().Get("player_id")
	if !slices.ContainsFunc(match.Players, func(p model.Player) bool { return p.ID == player }) {
		fail(w, 404, "select a player in this demo")
		return
	}
	select {
	case s.analysis_slots <- struct{}{}:
		defer func() { <-s.analysis_slots }()
	case <-r.Context().Done():
		return
	}
	var geometry engine.Geometry
	if valid_id.MatchString(match.Map) {
		filename := filepath.Join(s.assets, "maps", match.Map, "tactical_collision.bin")
		if mesh, err := collision.Load(filename); err == nil {
			geometry = mesh
		} else if !errors.Is(err, os.ErrNotExist) {
			log.Printf("collision for %s: %v", match.Map, err)
		}
	}
	mistakes := []model.Mistake{}
	for _, round := range match.Rounds {
		if r.Context().Err() != nil {
			return
		}
		data, err := storage.Round(path, round.Number)
		if err != nil {
			fail(w, 500, "round could not be decoded")
			return
		}
		mistakes = append(mistakes, engine.Analyze(data, player, match.Tickrate, match.Rounds[0].StartTick, geometry)...)
	}
	send(w, 200, map[string]any{"player_id": player, "collision_available": geometry != nil, "mistakes": mistakes})
}
