// wingmate-audio: records the Mac's system audio with ScreenCaptureKit and
// writes 16 kHz mono signed 16-bit little-endian PCM to stdout.
//
// Build: swiftc -O -parse-as-library -o ../bin/wingmate-audio main.swift
// Needs macOS 13+ and the Screen Recording permission (granted to Wingmate).

import AVFoundation
import CoreMedia
import Foundation
import ScreenCaptureKit

let targetRate = 16000.0
let stdout = FileHandle.standardOutput
let stderr = FileHandle.standardError

func log(_ s: String) {
    stderr.write((s + "\n").data(using: .utf8)!)
}

final class AudioSink: NSObject, SCStreamOutput, SCStreamDelegate {
    private var phase = 0.0 // fractional position for resampling
    private var acc: Float = 0
    private var accCount: Float = 0

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .audio, sampleBuffer.isValid, CMSampleBufferDataIsReady(sampleBuffer) else { return }
        guard let desc = CMSampleBufferGetFormatDescription(sampleBuffer),
              let asbdPtr = CMAudioFormatDescriptionGetStreamBasicDescription(desc) else { return }
        let asbd = asbdPtr.pointee
        let sourceRate = asbd.mSampleRate > 0 ? asbd.mSampleRate : 48000
        let isFloat = (asbd.mFormatFlags & kAudioFormatFlagIsFloat) != 0
        let nonInterleaved = (asbd.mFormatFlags & kAudioFormatFlagIsNonInterleaved) != 0
        let channels = Int(max(asbd.mChannelsPerFrame, 1))

        var blockBuffer: CMBlockBuffer?
        var sizeNeeded = 0
        CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(
            sampleBuffer, bufferListSizeNeededOut: &sizeNeeded, bufferListOut: nil, bufferListSize: 0,
            blockBufferAllocator: nil, blockBufferMemoryAllocator: nil, flags: 0, blockBufferOut: nil)
        guard sizeNeeded > 0 else { return }
        let ablRaw = UnsafeMutableRawPointer.allocate(byteCount: sizeNeeded, alignment: MemoryLayout<AudioBufferList>.alignment)
        defer { ablRaw.deallocate() }
        let ablPtr = ablRaw.bindMemory(to: AudioBufferList.self, capacity: 1)
        let status = CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(
            sampleBuffer, bufferListSizeNeededOut: nil, bufferListOut: ablPtr, bufferListSize: sizeNeeded,
            blockBufferAllocator: nil, blockBufferMemoryAllocator: nil,
            flags: kCMSampleBufferFlag_AudioBufferList_Assure16ByteAlignment, blockBufferOut: &blockBuffer)
        guard status == noErr, isFloat else { return }

        let buffers = UnsafeMutableAudioBufferListPointer(ablPtr)
        guard let first = buffers.first, let data = first.mData else { return }
        let frames: Int
        if nonInterleaved {
            frames = Int(first.mDataByteSize) / MemoryLayout<Float>.size
        } else {
            frames = Int(first.mDataByteSize) / (MemoryLayout<Float>.size * channels)
        }
        let samples = data.bindMemory(to: Float.self, capacity: frames * (nonInterleaved ? 1 : channels))

        // Mix down to mono and resample to 16 kHz by averaging (box filter).
        let step = sourceRate / targetRate
        var out = [Int16]()
        out.reserveCapacity(Int(Double(frames) / step) + 2)
        for i in 0..<frames {
            var v: Float
            if nonInterleaved {
                v = samples[i]
                if buffers.count > 1, let d2 = buffers[1].mData {
                    v = (v + d2.bindMemory(to: Float.self, capacity: frames)[i]) * 0.5
                }
            } else {
                v = 0
                for c in 0..<channels { v += samples[i * channels + c] }
                v /= Float(channels)
            }
            acc += v
            accCount += 1
            phase += 1
            if phase >= step {
                phase -= step
                let avg = max(-1, min(1, acc / max(accCount, 1)))
                out.append(Int16(avg * 32767))
                acc = 0
                accCount = 0
            }
        }
        if !out.isEmpty {
            out.withUnsafeBufferPointer { ptr in
                stdout.write(Data(buffer: ptr))
            }
        }
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        log("stream stopped: \(error.localizedDescription)")
        exit(2)
    }
}

@main
struct WingmateAudio {
    static func main() async {
        signal(SIGPIPE, SIG_IGN)
        guard #available(macOS 13.0, *) else {
            log("macOS 13 or newer is required for system audio")
            exit(3)
        }
        do {
            let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
            guard let display = content.displays.first else {
                log("no display found")
                exit(4)
            }
            let filter = SCContentFilter(display: display, excludingWindows: [])
            let config = SCStreamConfiguration()
            config.capturesAudio = true
            config.excludesCurrentProcessAudio = true
            config.sampleRate = 48000
            config.channelCount = 1
            // Video is required by the API; keep it tiny and slow.
            config.width = 2
            config.height = 2
            config.minimumFrameInterval = CMTime(value: 1, timescale: 1)
            config.queueDepth = 3

            let sink = AudioSink()
            let stream = SCStream(filter: filter, configuration: config, delegate: sink)
            let queue = DispatchQueue(label: "wingmate.audio")
            try stream.addStreamOutput(sink, type: .audio, sampleHandlerQueue: queue)
            try await stream.startCapture()
            log("capturing system audio")

            let term = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
            signal(SIGTERM, SIG_IGN)
            term.setEventHandler {
                Task {
                    try? await stream.stopCapture()
                    exit(0)
                }
            }
            term.resume()

            while true {
                try await Task.sleep(nanoseconds: 3_600_000_000_000)
            }
        } catch {
            log("could not start capture: \(error.localizedDescription) (allow Screen Recording for Wingmate in System Settings > Privacy & Security)")
            exit(1)
        }
    }
}
