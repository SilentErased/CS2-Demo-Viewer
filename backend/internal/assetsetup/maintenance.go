package assetsetup

import (
	"errors"
	"os"
	"strings"
)

var ErrExportActive = errors.New("an asset export is running; wait for it to finish before clearing assets")

func (s *Setup) Clear(group string) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.busy != "" {
		return 0, ErrExportActive
	}
	root, err := os.OpenRoot(s.assets)
	if errors.Is(err, os.ErrNotExist) {
		clear(s.states)
		return 0, nil
	}
	if err != nil {
		return 0, err
	}
	defer root.Close()

	paths := []string{}
	switch group {
	case "maps":
		paths = append(paths, "maps")
		if raw, err := root.Open("raw"); err == nil {
			files, read_err := raw.ReadDir(-1)
			raw.Close()
			if read_err != nil {
				return 0, read_err
			}
			for _, dir := range files {
				if dir.IsDir() && !strings.Contains(dir.Name(), ".") && map_name.MatchString(dir.Name()) &&
					dir.Name() != "players" && dir.Name() != "weapons" && dir.Name() != "viewmodels" &&
					dir.Name() != "sounds" && dir.Name() != "effects" && dir.Name() != "site" {
					paths = append(paths, "raw/"+dir.Name())
				}
			}
		} else if !errors.Is(err, os.ErrNotExist) {
			return 0, err
		}
	case "players":
		paths = []string{"players", "raw/players", "viewmodels", "raw/viewmodels"}
	case "weapons":
		paths = []string{"weapons", "raw/weapons", "viewmodels", "raw/viewmodels"}
	case "sounds":
		paths = []string{"sounds", "raw/sounds", "effects", "raw/effects"}
	case "raw":
		paths = []string{"raw"}
	default:
		return 0, errors.New("unknown asset group")
	}
	if group != "raw" {
		paths = append(paths, "manifest.json")
	}
	removed := 0
	for _, path := range paths {
		_, err := root.Lstat(path)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return removed, err
		}
		clear(s.states)
		if err := root.RemoveAll(path); err != nil {
			return removed, err
		}
		removed++
	}
	clear(s.states)
	return removed, nil
}
