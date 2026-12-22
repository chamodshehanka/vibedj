// Package web holds the browser console, built from client/ and embedded in the binary.
package web

import "embed"

// Dist is the console: index.html, app.js, the audio worklet and fonts.
//
//go:embed dist
var Dist embed.FS

// Rules tells the AI how to write a DJ plan. It is generated from client/brain.js so both sides agree.
//
//go:embed rules.txt
var Rules string
