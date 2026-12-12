package assetsetup

import (
	"context"
	"encoding/binary"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"unicode/utf16"
)

var steam_path = regexp.MustCompile(`(?mi)^\s*"path"\s*"([^"]+)"`)

func registry_path(ctx context.Context, key, name string) string {
	out, err := exec.CommandContext(ctx, "reg.exe", "query", key, "/v", name).Output()
	if err != nil {
		return ""
	}
	for _, line := range strings.Split(string(out), "\n") {
		if _, value, ok := strings.Cut(line, "REG_SZ"); ok {
			return strings.TrimSpace(value)
		}
	}
	return ""
}

func find_steam_cs2(ctx context.Context) string {
	if path := os.Getenv("CS2_DIR"); path != "" {
		return path
	}
	game := filepath.Join("steamapps", "common", "Counter-Strike Global Offensive")
	var candidates []string
	for _, key := range []string{
		`HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Steam App 730`,
		`HKLM\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\Steam App 730`,
	} {
		if path := registry_path(ctx, key, "InstallLocation"); path != "" {
			candidates = append(candidates, path)
		}
	}
	roots := []string{registry_path(ctx, `HKCU\Software\Valve\Steam`, "SteamPath")}
	if root := os.Getenv("ProgramFiles(x86)"); root != "" {
		roots = append(roots, filepath.Join(root, "Steam"))
	}
	for _, root := range roots {
		if root == "" {
			continue
		}
		candidates = append(candidates, filepath.Join(root, game))
		file, err := os.ReadFile(filepath.Join(root, "steamapps", "libraryfolders.vdf"))
		if err != nil {
			continue
		}
		for _, fields := range steam_path.FindAllStringSubmatch(string(file), -1) {
			path := strings.ReplaceAll(fields[1], `\\`, `\`)
			candidates = append(candidates, filepath.Join(path, game))
		}
	}
	for _, candidate := range candidates {
		if _, err := os.Stat(filepath.Join(candidate, "game", "csgo", "gameinfo.gi")); err == nil {
			return candidate
		}
	}
	return ""
}

func wsl_distribution(ctx context.Context) string {
	if distro := os.Getenv("CS2VIEWER_WSL_DISTRO"); distro != "" {
		return distro
	}
	data, err := exec.CommandContext(ctx, "wsl.exe", "--list", "--quiet").Output()
	if err != nil {
		return ""
	}
	output := string(data)
	if strings.ContainsRune(output, 0) {
		words := make([]uint16, 0, len(data)/2)
		for i := 0; i+1 < len(data); i += 2 {
			words = append(words, binary.LittleEndian.Uint16(data[i:i+2]))
		}
		output = string(utf16.Decode(words))
	}
	for _, line := range strings.Split(output, "\n") {
		name := strings.TrimSpace(strings.TrimPrefix(line, "\ufeff"))
		if strings.HasPrefix(strings.ToLower(name), "ubuntu") {
			return name
		}
	}
	return ""
}

func windows_export(ctx context.Context, project, assets, level string, retry bool) (*exec.Cmd, error) {
	if _, err := exec.LookPath("wsl.exe"); err != nil {
		return nil, fmt.Errorf("Install Ubuntu in WSL once with wsl --install -d Ubuntu, then retry.")
	}
	args := []string{}
	if distro := wsl_distribution(ctx); distro != "" {
		args = append(args, "-d", distro)
	}
	wsl := func(extra ...string) *exec.Cmd {
		return exec.CommandContext(ctx, "wsl.exe", append(append([]string(nil), args...), extra...)...)
	}
	cs2 := find_steam_cs2(ctx)
	if cs2 == "" {
		return nil, fmt.Errorf("The companion could not find Counter-Strike 2 in Steam. Set CS2_DIR to the game folder, then restart the companion.")
	}
	if err := os.MkdirAll(assets, 0700); err != nil {
		return nil, fmt.Errorf("Cannot create the 3D assets directory: %w", err)
	}
	dirs := []string{project, cs2, assets}
	for i, path := range dirs {
		out, err := wsl("--exec", "wslpath", "-u", path).Output()
		if err != nil {
			return nil, fmt.Errorf("Set up an Ubuntu WSL distribution with wsl --install -d Ubuntu, then retry.")
		}
		dirs[i] = strings.TrimSpace(string(out))
		if !strings.HasPrefix(dirs[i], "/") {
			return nil, fmt.Errorf("WSL could not translate the path %s.", path)
		}
	}
	environment := []string{"--exec", "env", "ASSETS_DIR=" + dirs[2]}
	if retry {
		environment = append(environment, "CS2VIEWER_REPAIR=1")
	}
	return wsl(append(environment, "bash", dirs[0]+"/tools/build-companion-assets.sh", dirs[1], "-", level)...), nil
}
