package demoparser

import (
	"encoding/binary"
	"hash/crc32"

	"github.com/markus-wa/demoinfocs-golang/v4/pkg/demoinfocs/msgs2"
)

func abs_tick(tick int) int {
	if tick < 0 {
		return -tick
	}
	return tick
}

func steam_voice_id(audio *msgs2.CMsgVoiceAudio) uint64 {
	data := audio.GetVoiceData()
	if audio.GetFormat() == msgs2.VoiceDataFormatT_VOICEDATA_FORMAT_STEAM && len(data) >= 18 && data[8] == 0x0b {
		id := binary.LittleEndian.Uint64(data[:8])
		if id >= 76561197960265728 && id < 76561202255233024 {
			return id
		}
	}
	return 0
}

func voice_packets(audio *msgs2.CMsgVoiceAudio) [][]byte {
	if audio == nil {
		return nil
	}
	data := audio.GetVoiceData()
	switch audio.GetFormat() {
	case msgs2.VoiceDataFormatT_VOICEDATA_FORMAT_OPUS:
		if offsets := audio.GetPacketOffsets(); len(offsets) > 0 && offsets[0] == 0 && len(offsets) <= 128 {
			packets := make([][]byte, 0, len(offsets))
			for i, start := range offsets {
				end := uint32(len(data))
				if i+1 < len(offsets) {
					end = offsets[i+1]
				}
				if start >= end || end > uint32(len(data)) || end-start > 1275 {
					return nil
				}
				packets = append(packets, data[start:end])
			}
			return packets
		}
		if len(data) > 0 && len(data) <= 1275 {
			return [][]byte{data}
		}
	case msgs2.VoiceDataFormatT_VOICEDATA_FORMAT_STEAM:
		if len(data) < 18 || data[8] != 0x0b || data[11] != 6 {
			return nil
		}
		payload_end := len(data) - 4
		if crc32.ChecksumIEEE(data[:payload_end]) != binary.LittleEndian.Uint32(data[payload_end:]) ||
			int(binary.LittleEndian.Uint16(data[12:14])) != payload_end-14 {
			return nil
		}
		var packets [][]byte
		for rest := data[14:payload_end]; len(rest) >= 2; {
			n := int(binary.LittleEndian.Uint16(rest))
			if n == 65535 {
				break
			}
			if n > 1275 || n+4 > len(rest) {
				return nil
			}
			if n != 0 {
				packets = append(packets, rest[4:4+n])
			}
			rest = rest[4+n:]
		}
		return packets
	}
	return nil
}
