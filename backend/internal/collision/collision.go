package collision

import (
	"encoding/binary"
	"fmt"
	"io"
	"math"
	"os"
	"slices"

	"cs2viewer.local/companion/internal/model"
)

type triangle struct {
	a, b, c model.Vec
	center  model.Vec
}

type box struct{ low, high model.Vec }

type node struct {
	bounds      box
	left, right *node
	triangles   []triangle
}

type Mesh struct{ root *node }

func Load(path string) (*Mesh, error) {
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return nil, err
	}
	if info.Size() < 8 || info.Size() > 180_000_008 {
		return nil, fmt.Errorf("invalid collision file size")
	}
	data, err := io.ReadAll(file)
	if err != nil {
		return nil, err
	}
	count := int(binary.LittleEndian.Uint32(data[4:]))
	if string(data[:4]) != "TC01" || count == 0 || count > 5_000_000 || len(data) != 8+36*count {
		return nil, fmt.Errorf("invalid collision file")
	}
	triangles := make([]triangle, count)
	read := func(offset int) model.Vec {
		component := func(at int) float64 { return float64(math.Float32frombits(binary.LittleEndian.Uint32(data[at:]))) }
		return model.Vec{X: component(offset), Y: component(offset + 4), Z: component(offset + 8)}
	}
	for i := range triangles {
		offset := 8 + i*36
		a, b, c := read(offset), read(offset+12), read(offset+24)
		if length := a.Length() + b.Length() + c.Length(); math.IsNaN(length) || math.IsInf(length, 0) {
			return nil, fmt.Errorf("invalid collision vertex")
		}
		triangles[i] = triangle{a: a, b: b, c: c, center: a.Add(b).Add(c).Scale(1.0 / 3)}
	}
	return &Mesh{root: build(triangles)}, nil
}

func build(triangles []triangle) *node {
	n := &node{bounds: box{low: triangles[0].a, high: triangles[0].a}}
	for _, t := range triangles {
		for _, p := range [...]model.Vec{t.a, t.b, t.c} {
			l, h := n.bounds.low, n.bounds.high
			n.bounds.low = model.Vec{X: min(l.X, p.X), Y: min(l.Y, p.Y), Z: min(l.Z, p.Z)}
			n.bounds.high = model.Vec{X: max(h.X, p.X), Y: max(h.Y, p.Y), Z: max(h.Z, p.Z)}
		}
	}
	if len(triangles) <= 12 {
		n.triangles = triangles
		return n
	}
	size := n.bounds.high.Sub(n.bounds.low)
	coordinate := func(v model.Vec) float64 { return v.X }
	if size.Y > size.X && size.Y >= size.Z {
		coordinate = func(v model.Vec) float64 { return v.Y }
	} else if size.Z > size.X {
		coordinate = func(v model.Vec) float64 { return v.Z }
	}
	slices.SortFunc(triangles, func(a, b triangle) int {
		x, y := coordinate(a.center), coordinate(b.center)
		if x < y {
			return -1
		}
		if x > y {
			return 1
		}
		return 0
	})
	mid := len(triangles) / 2
	n.left, n.right = build(triangles[:mid]), build(triangles[mid:])
	return n
}

func (b box) intersects(origin, direction model.Vec) bool {
	start, end := 0.0, 1.0
	for _, a := range [][4]float64{
		{origin.X, direction.X, b.low.X, b.high.X},
		{origin.Y, direction.Y, b.low.Y, b.high.Y},
		{origin.Z, direction.Z, b.low.Z, b.high.Z},
	} {
		o, d, l, h := a[0], a[1], a[2], a[3]
		if math.Abs(d) < 1e-9 {
			if o < l || o > h {
				return false
			}
			continue
		}
		u, v := (l-o)/d, (h-o)/d
		start, end = max(start, min(u, v)), min(end, max(u, v))
		if start > end {
			return false
		}
	}
	return true
}

func (t triangle) intersects(origin, direction model.Vec) bool {
	e1, e2 := t.b.Sub(t.a), t.c.Sub(t.a)
	h := direction.Cross(e2)
	determinant := e1.Dot(h)
	if math.Abs(determinant) < 1e-9 {
		return false
	}
	s := origin.Sub(t.a)
	u := s.Dot(h) / determinant
	if u < 0 || u > 1 {
		return false
	}
	q := s.Cross(e1)
	v := direction.Dot(q) / determinant
	if v < 0 || u+v > 1 {
		return false
	}
	distance := e2.Dot(q) / determinant
	return distance > 1e-5 && distance < 0.99999
}

func (n *node) blocked(start, delta model.Vec) bool {
	if n == nil || !n.bounds.intersects(start, delta) {
		return false
	}
	for _, triangle := range n.triangles {
		if triangle.intersects(start, delta) {
			return true
		}
	}
	return n.left.blocked(start, delta) || n.right.blocked(start, delta)
}

func (m *Mesh) Clear(start, end model.Vec) bool { return !m.root.blocked(start, end.Sub(start)) }
