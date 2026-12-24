// Package web holds the browser console, built from client/ and embedded in the binary.
package web

import "embed"

// Dist is the exported Next.js pages: app/, stage/ and crowd/. "all:" is needed because Next keeps its files in _next.
//
//go:embed all:dist
var Dist embed.FS

// Rules tells the AI how to write a DJ plan. It is generated from client/engine/brain.ts so both sides agree.
//
//go:embed rules.txt
var Rules string
