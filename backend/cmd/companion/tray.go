package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"image"
	"image/color"
	"image/png"
	"runtime"

	"fyne.io/systray"
)

func tray_icon() []byte {
	icon := image.NewRGBA(image.Rect(0, 0, 32, 32))
	for y := 2; y < 30; y++ {
		for x := 2; x < 30; x++ {
			icon.SetRGBA(x, y, color.RGBA{R: 20, G: 29, B: 39, A: 255})
			if (x >= 8 && x < 12 && y >= 8 && y < 24) || (x >= 8 && x < 24 && ((y >= 8 && y < 12) || (y >= 20 && y < 24))) {
				icon.SetRGBA(x, y, color.RGBA{R: 232, G: 170, B: 78, A: 255})
			}
		}
	}
	var encoded bytes.Buffer
	png.Encode(&encoded, icon)
	if runtime.GOOS != "windows" {
		return encoded.Bytes()
	}
	ico := []byte{0, 0, 1, 0, 1, 0, 32, 32, 0, 0, 1, 0, 32, 0, 0, 0, 0, 0, 22, 0, 0, 0}
	binary.LittleEndian.PutUint32(ico[14:], uint32(encoded.Len()))
	return append(ico, encoded.Bytes()...)
}

func setup_tray(ctx context.Context, address string) {
	systray.SetTitle("CS2 Viewer")
	systray.SetTooltip("CS2 Demo Viewer")
	systray.SetIcon(tray_icon())
	open := systray.AddMenuItem("Open Viewer", "Open the local demo viewer")
	exit := systray.AddMenuItem("Quit", "Stop the companion")
	go func() {
		for {
			select {
			case <-open.ClickedCh:
				open_viewer(address)
			case <-exit.ClickedCh:
				systray.Quit()
				return
			case <-ctx.Done():
				systray.Quit()
				return
			}
		}
	}()
}
