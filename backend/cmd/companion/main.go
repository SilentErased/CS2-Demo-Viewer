package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"strconv"
	"syscall"
	"time"

	"cs2viewer.local/companion/internal/api"
	"cs2viewer.local/companion/internal/site"
	"cs2viewer.local/companion/internal/storage"
	"fyne.io/systray"
)

func open_viewer(address string) {
	var run *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		run = exec.Command("open", address)
	case "windows":
		run = exec.Command("rundll32.exe", "url.dll,FileProtocolHandler", address)
	default:
		run = exec.Command("xdg-open", address)
	}
	if err := run.Start(); err != nil {
		log.Printf("open %s: %v", address, err)
		return
	}
	go run.Wait()
}

func installed_assets() (string, bool) {
	if runtime.GOOS != "windows" {
		return "assets", false
	}
	executable, err := os.Executable()
	if err != nil {
		return "assets", false
	}
	if info, err := os.Stat(filepath.Join(filepath.Dir(executable), "installed.flag")); err != nil || !info.Mode().IsRegular() {
		return "assets", false
	}
	root := os.Getenv("LOCALAPPDATA")
	if root == "" {
		return filepath.Join(filepath.Dir(executable), "assets"), true
	}
	return filepath.Join(root, "CS2 Tactical", "assets"), true
}

func main() {
	if len(os.Args) == 4 && os.Args[1] == "--parse" {
		if err := storage.Parse(os.Args[2], os.Args[3]); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		return
	}
	config, err := os.UserConfigDir()
	if err != nil {
		config = "."
	}
	port := flag.Int("port", 38472, "localhost port")
	data := flag.String("data", filepath.Join(config, "cs2viewer", "matches"), "parsed match storage")
	asset_dir, installed := installed_assets()
	assets := flag.String("assets", asset_dir, "CS2 map asset directory")
	open := flag.Bool("open", false, "open the browser when the companion starts")
	headless := flag.Bool("headless", false, "run without a tray icon")
	flag.Parse()
	if *port < 1 || *port > 65535 {
		log.Fatal("port must be between 1 and 65535")
	}
	address := "http://localhost:" + strconv.Itoa(*port)
	launch := *open || installed && !*headless && flag.NArg() == 0 ||
		flag.NArg() == 1 && flag.Arg(0) == "cs2viewer://launch"
	listener, err := net.Listen("tcp4", "127.0.0.1:"+strconv.Itoa(*port))
	if err != nil {
		if launch {
			client := http.Client{Timeout: time.Second}
			if res, err := client.Get(address + "/health"); err == nil {
				res.Body.Close()
				if res.StatusCode == 200 {
					open_viewer(address)
					return
				}
			}
		}
		log.Fatal(err)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	handler, err := api.New(ctx, *data, *assets, strconv.Itoa(*port), site.Files())
	if err != nil {
		listener.Close()
		log.Fatal(err)
	}
	server := &http.Server{Handler: handler, ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 90 * time.Second}
	go func() {
		log.Printf("CS2 Viewer is available at %s", address)
		if err := server.Serve(listener); err != nil && err != http.ErrServerClosed {
			log.Printf("serve: %v", err)
			stop()
		}
	}()
	if launch {
		open_viewer(address)
	}
	if *headless || (runtime.GOOS == "linux" && os.Getenv("DBUS_SESSION_BUS_ADDRESS") == "") {
		<-ctx.Done()
	} else {
		systray.Run(func() { setup_tray(ctx, address) }, stop)
	}
	shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	server.Shutdown(shutdown)
}
