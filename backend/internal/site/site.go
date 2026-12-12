package site

import (
	"embed"
	"io/fs"
)

//go:embed *
var files embed.FS

func Files() fs.FS {
	if _, err := files.Open("dist/index.html"); err != nil {
		return nil
	}
	dist, err := fs.Sub(files, "dist")
	if err != nil {
		return nil
	}
	return dist
}
