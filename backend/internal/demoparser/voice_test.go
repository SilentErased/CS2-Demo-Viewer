package demoparser

import (
	"bytes"
	"encoding/binary"
	"hash/crc32"
	"testing"

	"github.com/markus-wa/demoinfocs-golang/v4/pkg/demoinfocs/msgs2"
)

func TestVoicePacketFormats(t *testing.T) {
	original := []byte{248, 255, 254}
	opus := &msgs2.CMsgVoiceAudio{Format: msgs2.VoiceDataFormatT_VOICEDATA_FORMAT_OPUS.Enum(), VoiceData: original}
	got := voice_packets(opus)
	if len(got) != 1 || !bytes.Equal(got[0], original) {
		t.Fatalf("Opus packet mismatch: %v", got)
	}
	data := make([]byte, 25)
	data[8], data[11], data[12], data[14] = 11, 6, 7, 3
	copy(data[18:21], original)
	binary.LittleEndian.PutUint32(data[21:], crc32.ChecksumIEEE(data[:21]))
	steam := &msgs2.CMsgVoiceAudio{VoiceData: data}
	got = voice_packets(steam)
	if len(got) != 1 || !bytes.Equal(got[0], original) {
		t.Fatalf("Steam packet mismatch: %v", got)
	}
	data[20] ^= 1
	if got := voice_packets(steam); len(got) != 0 {
		t.Fatalf("accepted bad checksum: %v", got)
	}
}

func TestVoicePacketOffsets(t *testing.T) {
	message := &msgs2.CMsgVoiceAudio{
		Format:        msgs2.VoiceDataFormatT_VOICEDATA_FORMAT_OPUS.Enum(),
		VoiceData:     []byte{0xf8, 0x21, 0xff, 0x07},
		PacketOffsets: []uint32{0, 2},
	}
	got := voice_packets(message)
	if len(got) != 2 || len(got[0]) != 2 || got[1][0] != 0xff {
		t.Fatalf("split Opus packets: %v", got)
	}
	message.PacketOffsets = []uint32{0, 8}
	if got := voice_packets(message); got != nil {
		t.Fatalf("accepted out-of-range offsets: %v", got)
	}
}
