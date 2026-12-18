// Runs on the audio thread: hands raw mono samples to the page.
class TapProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (input && input[0] && input[0].length) {
      const ch0 = input[0];
      let mono = ch0;
      if (input.length > 1) {
        mono = new Float32Array(ch0.length);
        for (let c = 0; c < input.length; c++) {
          const ch = input[c];
          for (let i = 0; i < ch.length; i++) mono[i] += ch[i] / input.length;
        }
      } else {
        mono = new Float32Array(ch0);
      }
      this.port.postMessage(mono, [mono.buffer]);
    }
    return true;
  }
}

registerProcessor('wingmate-tap', TapProcessor);
