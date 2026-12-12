package storage

import (
	"bufio"
	"compress/bzip2"
	"compress/gzip"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"

	"cs2viewer.local/companion/internal/demoparser"
	"cs2viewer.local/companion/internal/model"
	"github.com/DataDog/zstd"
)

const MaxUpload = 1 << 30
const max_expanded = 4 << 30

func CopyLimited(dst io.Writer, src io.Reader, limit int64) error {
	n, err := io.Copy(dst, io.LimitReader(src, limit+1))
	if err != nil {
		return err
	}
	if n > limit {
		return fmt.Errorf("demo exceeds the %d MiB size limit", limit>>20)
	}
	return nil
}

func DemoSignature(magic []byte) bool {
	if len(magic) < 8 {
		return false
	}
	switch string(magic[:7]) {
	case "PBDEMS2", "HL2DEMO":
		return true
	}
	return string(magic[:2]) == "\x1f\x8b" || string(magic[:3]) == "BZh" ||
		string(magic[:4]) == "\x28\xb5\x2f\xfd" || (magic[0]&0xf0 == 0x50 && string(magic[1:4]) == "\x2a\x4d\x18")
}

func unpack(input io.Reader, output io.Writer) error {
	source := bufio.NewReader(input)
	magic, err := source.Peek(4)
	if err != nil {
		return fmt.Errorf("demo is too short")
	}
	var reader io.Reader = source
	switch {
	case magic[0] == 0x1f && magic[1] == 0x8b:
		gz, err := gzip.NewReader(source)
		if err != nil {
			return fmt.Errorf("read gzip header: %w", err)
		}
		defer gz.Close()
		reader = gz
	case string(magic) == "\x28\xb5\x2f\xfd" || (magic[0]&0xf0 == 0x50 && string(magic[1:]) == "\x2a\x4d\x18"):
		zst := zstd.NewReader(source)
		defer zst.Close()
		reader = zst
	case string(magic[:3]) == "BZh":
		reader = bzip2.NewReader(source)
	}
	return CopyLimited(output, reader, max_expanded)
}

func Parse(dir, id string) error {
	input, err := os.Open(filepath.Join(dir, "input"))
	if err != nil {
		return err
	}
	defer input.Close()
	raw, err := os.CreateTemp(dir, "raw-*.dem")
	if err != nil {
		return err
	}
	defer os.Remove(raw.Name())
	defer raw.Close()
	if err := unpack(input, raw); err != nil {
		return fmt.Errorf("extract demo: %w", err)
	}
	if _, err := raw.Seek(0, io.SeekStart); err != nil {
		return err
	}
	match, err := demoparser.Parse(raw, id, func(round model.RoundData) error {
		path := RoundPath(dir, round.Number)
		file, err := os.Create(path)
		if err != nil {
			return err
		}
		defer file.Close()
		writer, err := gzip.NewWriterLevel(file, gzip.BestSpeed)
		if err != nil {
			return err
		}
		if err := json.NewEncoder(writer).Encode(round); err != nil {
			writer.Close()
			return err
		}
		if err := writer.Close(); err != nil {
			return err
		}
		return file.Close()
	})
	if err != nil {
		return err
	}
	data, err := json.Marshal(match)
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(dir, "match.json"), data, 0600)
}

func RoundPath(dir string, number int) string {
	return filepath.Join(dir, "round-"+strconv.Itoa(number)+".json.gz")
}

func Match(dir string) (model.Match, error) {
	file, err := os.Open(filepath.Join(dir, "match.json"))
	if err != nil {
		return model.Match{}, err
	}
	defer file.Close()
	var match model.Match
	err = json.NewDecoder(file).Decode(&match)
	return match, err
}

func Round(dir string, number int) (model.RoundData, error) {
	file, err := os.Open(RoundPath(dir, number))
	if err != nil {
		return model.RoundData{}, err
	}
	defer file.Close()
	reader, err := gzip.NewReader(file)
	if err != nil {
		return model.RoundData{}, err
	}
	defer reader.Close()
	var round model.RoundData
	err = json.NewDecoder(reader).Decode(&round)
	return round, err
}
