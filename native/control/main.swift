// wingmate-control: a tiny long-lived helper that turns JSON-lines commands
// on stdin into real mouse and keyboard events, and prints a JSON-lines
// result for each on stdout. Used by Act mode, where Claude is allowed to
// move the cursor and type on the user's behalf.
//
// Build: swiftc -O -parse-as-library -o ../bin/wingmate-control main.swift
// Needs macOS 13+ and the Accessibility permission (granted to Wingmate):
// synthetic CGEvents from an unprivileged process require it.
//
// Protocol: one JSON object per line in, one JSON object per line out, in
// the same order. Every input object has an integer "id" that is echoed
// back. Unknown commands and bad input fail that one request; they never
// crash the helper, so a confused model can't wedge the whole process.
//
//   in:  {"id":1,"cmd":"move","x":400,"y":300}
//   out: {"id":1,"ok":true}
//   in:  {"id":2,"cmd":"click","x":400,"y":300,"button":"left","clicks":1}
//   out: {"id":2,"ok":true}
//   in:  {"id":3,"cmd":"type","text":"hello"}
//   out: {"id":3,"ok":true}
//   in:  {"id":4,"cmd":"key","combo":"cmd+tab"}
//   out: {"id":4,"ok":true}
//   in:  {"id":5,"cmd":"scroll","x":400,"y":300,"dx":0,"dy":-120}
//   out: {"id":5,"ok":true}
//   in:  {"id":6,"cmd":"drag","x1":10,"y1":10,"x2":400,"y2":10,"button":"left"}
//   out: {"id":6,"ok":true}
//   in:  {"id":7,"cmd":"ping"}
//   out: {"id":7,"ok":true,"screen":{"width":1512,"height":982}}

import Foundation
import CoreGraphics

#if canImport(AppKit)
import AppKit
#endif

let stdoutHandle = FileHandle.standardOutput
let stderrHandle = FileHandle.standardError

func logErr(_ s: String) {
    stderrHandle.write((s + "\n").data(using: .utf8)!)
}

func writeLine(_ obj: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: obj) else { return }
    var withNewline = data
    withNewline.append(0x0A)
    stdoutHandle.write(withNewline)
}

func ok(_ id: Any, _ extra: [String: Any] = [:]) {
    var out: [String: Any] = ["id": id, "ok": true]
    for (k, v) in extra { out[k] = v }
    writeLine(out)
}

func fail(_ id: Any, _ message: String) {
    writeLine(["id": id, "ok": false, "error": message])
}

// ---------------------------------------------------------------------------
// Mouse

func post(_ event: CGEvent?) {
    event?.post(tap: .cghidEventTap)
}

func moveMouse(to point: CGPoint) {
    post(CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: point, mouseButton: .left))
    // A short settle delay helps apps that debounce rapid synthetic moves.
    usleep(8000)
}

func mouseButtonEvents(_ button: String) -> (down: CGEventType, up: CGEventType, cgButton: CGMouseButton) {
    switch button {
    case "right": return (.rightMouseDown, .rightMouseUp, .right)
    case "middle": return (.otherMouseDown, .otherMouseUp, .center)
    default: return (.leftMouseDown, .leftMouseUp, .left)
    }
}

func click(at point: CGPoint, button: String, clicks: Int) {
    let (downType, upType, cgButton) = mouseButtonEvents(button)
    moveMouse(to: point)
    for i in 1...max(1, clicks) {
        let down = CGEvent(mouseEventSource: nil, mouseType: downType, mouseCursorPosition: point, mouseButton: cgButton)
        down?.setIntegerValueField(.mouseEventClickState, value: Int64(i))
        post(down)
        usleep(20000)
        let up = CGEvent(mouseEventSource: nil, mouseType: upType, mouseCursorPosition: point, mouseButton: cgButton)
        up?.setIntegerValueField(.mouseEventClickState, value: Int64(i))
        post(up)
        if i < clicks { usleep(60000) }
    }
}

func drag(from a: CGPoint, to b: CGPoint, button: String) {
    let (downType, upType, cgButton) = mouseButtonEvents(button)
    let dragType: CGEventType = (button == "right") ? .rightMouseDragged : .leftMouseDragged
    moveMouse(to: a)
    post(CGEvent(mouseEventSource: nil, mouseType: downType, mouseCursorPosition: a, mouseButton: cgButton))
    usleep(20000)
    // A few intermediate points so apps that ignore teleporting cursors (drag
    // handles, sliders, canvases) see a real-looking drag.
    let steps = 12
    for i in 1...steps {
        let t = CGFloat(i) / CGFloat(steps)
        let p = CGPoint(x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t)
        post(CGEvent(mouseEventSource: nil, mouseType: dragType, mouseCursorPosition: p, mouseButton: cgButton))
        usleep(10000)
    }
    post(CGEvent(mouseEventSource: nil, mouseType: upType, mouseCursorPosition: b, mouseButton: cgButton))
}

func scroll(at point: CGPoint, dx: Int32, dy: Int32) {
    moveMouse(to: point)
    // Positive dy in our protocol means "scroll down the page", which is a
    // negative wheel delta in CoreGraphics' convention.
    let event = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2, wheel1: -dy, wheel2: -dx, wheel3: 0)
    post(event)
}

// ---------------------------------------------------------------------------
// Keyboard

/// Virtual keycodes for the US layout. Good enough for shortcuts and
/// latin text; full text should go through `type`, not `key`.
let KEYCODES: [String: CGKeyCode] = [
    "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9,
    "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17,
    "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "equal": 24, "9": 25, "7": 26,
    "minus": 27, "8": 28, "0": 29, "rightbracket": 30, "o": 31, "u": 32, "leftbracket": 33,
    "i": 34, "p": 35, "return": 36, "enter": 36, "l": 37, "j": 38, "quote": 39, "k": 40,
    "semicolon": 41, "backslash": 42, "comma": 43, "slash": 44, "n": 45, "m": 46,
    "period": 47, "tab": 48, "space": 49, "grave": 50, "delete": 51, "backspace": 51,
    "escape": 53, "esc": 53,
    "left": 123, "right": 124, "down": 125, "up": 126,
    "f1": 122, "f2": 120, "f3": 99, "f4": 118, "f5": 96, "f6": 97, "f7": 98, "f8": 100,
    "f9": 101, "f10": 109, "f11": 103, "f12": 111,
    "home": 115, "end": 119, "pageup": 116, "pagedown": 121,
]

func modifierFlag(_ name: String) -> CGEventFlags? {
    switch name {
    case "cmd", "command", "meta", "super": return .maskCommand
    case "shift": return .maskShift
    case "alt", "option", "opt": return .maskAlternate
    case "ctrl", "control": return .maskControl
    case "fn": return .maskSecondaryFn
    default: return nil
    }
}

/// Parses "cmd+shift+4" style combos into modifier flags + one key.
func parseCombo(_ combo: String) -> (flags: CGEventFlags, key: CGKeyCode)? {
    let parts = combo.lowercased().split(separator: "+").map(String.init)
    guard let last = parts.last, let keyCode = KEYCODES[last] else { return nil }
    var flags: CGEventFlags = []
    for part in parts.dropLast() {
        guard let f = modifierFlag(part) else { return nil }
        flags.insert(f)
    }
    return (flags, keyCode)
}

func sendKeyCombo(_ combo: String) -> Bool {
    guard let (flags, keyCode) = parseCombo(combo) else { return false }
    let down = CGEvent(keyboardEventSource: nil, virtualKey: keyCode, keyDown: true)
    down?.flags = flags
    post(down)
    usleep(15000)
    let up = CGEvent(keyboardEventSource: nil, virtualKey: keyCode, keyDown: false)
    up?.flags = flags
    post(up)
    return true
}

/// Types arbitrary unicode text without needing a keycode per character.
func typeText(_ text: String) {
    for scalarChunk in text.unicodeScalars.map({ String($0) }) {
        let utf16 = Array(scalarChunk.utf16)
        let down = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: true)
        down?.keyboardSetUnicodeString(stringLength: utf16.count, unicodeString: utf16)
        post(down)
        let up = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: false)
        up?.keyboardSetUnicodeString(stringLength: utf16.count, unicodeString: utf16)
        post(up)
        usleep(6000)
    }
}

// ---------------------------------------------------------------------------
// Command handling

func num(_ v: Any?) -> CGFloat? {
    if let d = v as? Double { return CGFloat(d) }
    if let i = v as? Int { return CGFloat(i) }
    if let n = v as? NSNumber { return CGFloat(truncating: n) }
    return nil
}

func screenSize() -> (width: CGFloat, height: CGFloat) {
    let id = CGMainDisplayID()
    return (CGFloat(CGDisplayPixelsWide(id)), CGFloat(CGDisplayPixelsHigh(id)))
}

func handle(_ obj: [String: Any]) {
    let id = obj["id"] ?? NSNull()
    guard let cmd = obj["cmd"] as? String else {
        fail(id, "missing cmd")
        return
    }
    if !AXIsProcessTrusted() {
        fail(id, "Accessibility permission not granted. Enable it for Wingmate in System Settings > Privacy & Security > Accessibility.")
        return
    }
    switch cmd {
    case "ping":
        let s = screenSize()
        ok(id, ["screen": ["width": s.width, "height": s.height]])
    case "move":
        guard let x = num(obj["x"]), let y = num(obj["y"]) else { fail(id, "move needs x,y"); return }
        moveMouse(to: CGPoint(x: x, y: y))
        ok(id)
    case "click":
        guard let x = num(obj["x"]), let y = num(obj["y"]) else { fail(id, "click needs x,y"); return }
        let button = (obj["button"] as? String) ?? "left"
        let clicks = (obj["clicks"] as? Int) ?? 1
        click(at: CGPoint(x: x, y: y), button: button, clicks: clicks)
        ok(id)
    case "drag":
        guard let x1 = num(obj["x1"]), let y1 = num(obj["y1"]), let x2 = num(obj["x2"]), let y2 = num(obj["y2"]) else {
            fail(id, "drag needs x1,y1,x2,y2")
            return
        }
        let button = (obj["button"] as? String) ?? "left"
        drag(from: CGPoint(x: x1, y: y1), to: CGPoint(x: x2, y: y2), button: button)
        ok(id)
    case "scroll":
        guard let x = num(obj["x"]), let y = num(obj["y"]) else { fail(id, "scroll needs x,y"); return }
        let dx = Int32((num(obj["dx"]) ?? 0))
        let dy = Int32((num(obj["dy"]) ?? 0))
        scroll(at: CGPoint(x: x, y: y), dx: dx, dy: dy)
        ok(id)
    case "key":
        guard let combo = obj["combo"] as? String else { fail(id, "key needs combo"); return }
        if sendKeyCombo(combo) { ok(id) } else { fail(id, "unknown key combo: \(combo)") }
    case "type":
        guard let text = obj["text"] as? String else { fail(id, "type needs text"); return }
        typeText(text)
        ok(id)
    default:
        fail(id, "unknown cmd: \(cmd)")
    }
}

// ---------------------------------------------------------------------------
// Main loop: read newline-delimited JSON from stdin until EOF.

signal(SIGPIPE, SIG_IGN)
logErr("wingmate-control ready (accessibility trusted: \(AXIsProcessTrusted()))")

while let line = readLine(strippingNewline: true) {
    let trimmed = line.trimmingCharacters(in: .whitespaces)
    if trimmed.isEmpty { continue }
    guard let data = trimmed.data(using: .utf8),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
        fail(NSNull(), "bad json")
        continue
    }
    handle(obj)
}
