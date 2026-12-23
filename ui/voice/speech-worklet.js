// @ts-check
class SpeechPlayer extends AudioWorkletProcessor {
  constructor() {
    super();
    /** @type {Float32Array[]} */
    this.pieces = [];
    this.offset = 0;
    this.done = false;
    this.port.onmessage = (event) => {
      if (event.data === "done") this.done = true;
      else this.pieces.push(event.data);
    };
  }

  /**
   * @param {Float32Array[][]} _inputs
   * @param {Float32Array[][]} outputs
   */
  process(_inputs, outputs) {
    const out = outputs[0]?.[0];
    if (!out) return true;
    let filled = 0;
    while (filled < out.length && this.pieces.length) {
      const piece = /** @type {Float32Array} */ (this.pieces[0]);
      const count = Math.min(out.length - filled, piece.length - this.offset);
      out.set(piece.subarray(this.offset, this.offset + count), filled);
      filled += count;
      this.offset += count;
      if (this.offset >= piece.length) {
        this.pieces.shift();
        this.offset = 0;
      }
    }
    if (this.done && !this.pieces.length) {
      this.port.postMessage("ended");
      return false;
    }
    return true;
  }
}

registerProcessor("speech-player", SpeechPlayer);
