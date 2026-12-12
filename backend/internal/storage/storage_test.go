package storage

import (
	"bytes"
	"compress/gzip"
	"testing"

	"github.com/DataDog/zstd"
)

func TestUnpackDetectsArchiveByMagic(t *testing.T) {
	raw := []byte("PBDEMS2\x00test demo payload")
	var gzip_data bytes.Buffer
	writer := gzip.NewWriter(&gzip_data)
	if _, err := writer.Write(raw); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	zstd_data, err := zstd.Compress(nil, raw)
	if err != nil {
		t.Fatal(err)
	}
	for name, data := range map[string][]byte{"raw": raw, "gzip": gzip_data.Bytes(), "zstandard": zstd_data} {
		t.Run(name, func(t *testing.T) {
			var found bytes.Buffer
			if err := unpack(bytes.NewReader(data), &found); err != nil {
				t.Fatal(err)
			}
			if !bytes.Equal(found.Bytes(), raw) {
				t.Fatalf("unpacked %q", found.Bytes())
			}
		})
	}
}
