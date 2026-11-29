export type Phrase = readonly [beat: number, pitch: number, beats: number, emphasis?: number][];

interface Patch {
  partials: number[];
  attack: number;
  decay: number;
  sustain: number;
  filter?: [open: number, closed: number];
  vibrato?: [scoop: number, rate: number, cents: number];
}

const floor = .0001;
const hertz = (pitch: number) => 440 * 2 ** ((pitch - 69) / 12);

export function scoreSynth(context: BaseAudioContext, trim = 1) {
  function instrument({ partials, attack, decay, sustain, filter, vibrato }: Patch) {
    const wave = context.createPeriodicWave(new Float32Array(partials.length + 1), new Float32Array([0, ...partials]));
    return (room: AudioNode, at: number, pitch: number, length: number, level: number) => {
      const tone = context.createOscillator();
      const gain = context.createGain();
      const end = at + length;
      const rise = Math.min(attack, length * .24);
      tone.frequency.value = hertz(pitch);
      tone.setPeriodicWave(wave);
      gain.gain.setValueAtTime(floor, at);
      gain.gain.exponentialRampToValueAtTime(level * trim, at + rise);
      gain.gain.exponentialRampToValueAtTime(level * trim * sustain, at + Math.max(rise, Math.min(decay, length * .73)));
      gain.gain.exponentialRampToValueAtTime(floor, end);
      let color: BiquadFilterNode | undefined;
      if (filter) {
        color = context.createBiquadFilter();
        color.frequency.setValueAtTime(filter[0], at);
        color.frequency.exponentialRampToValueAtTime(filter[1], at + Math.min(.38, length * .75));
        tone.connect(color).connect(gain);
      } else tone.connect(gain);
      gain.connect(room);
      let lfo: OscillatorNode | undefined, depth: GainNode | undefined;
      if (vibrato) {
        const [scoop, rate, cents] = vibrato;
        lfo = context.createOscillator();
        depth = context.createGain();
        lfo.frequency.value = rate;
        depth.gain.setValueAtTime(0, at);
        depth.gain.linearRampToValueAtTime(cents, at + Math.min(.35, length * .64));
        tone.detune.setValueAtTime(scoop, at);
        tone.detune.linearRampToValueAtTime(0, at + Math.min(.13, length * .35));
        lfo.connect(depth).connect(tone.detune);
        lfo.start(at);
        lfo.stop(end);
      }
      tone.onended = () => {
        tone.disconnect();
        color?.disconnect();
        gain.disconnect();
        lfo?.disconnect();
        depth?.disconnect();
      };
      tone.start(at);
      tone.stop(end);
    };
  }

  let noise: AudioBuffer | undefined;
  function texture(room: AudioNode, at: number, length: number, frequency: number, resonance: number, level: number) {
    if (!noise) {
      noise = context.createBuffer(1, Math.ceil(context.sampleRate * .5), context.sampleRate);
      const samples = noise.getChannelData(0);
      let seed = 29421;
      for (let i = 0; i < samples.length; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
        samples[i] = seed / 2147483648;
      }
    }
    const source = context.createBufferSource();
    const color = context.createBiquadFilter();
    const gain = context.createGain();
    source.buffer = noise;
    color.type = "bandpass";
    color.frequency.value = frequency;
    color.Q.value = resonance;
    source.connect(color).connect(gain).connect(room);
    gain.gain.setValueAtTime(floor, at);
    gain.gain.exponentialRampToValueAtTime(level * trim, at + Math.min(.028, length * .19));
    gain.gain.exponentialRampToValueAtTime(floor, at + length);
    source.onended = () => { source.disconnect(); color.disconnect(); gain.disconnect(); };
    source.start(at);
    source.stop(at + length);
  }

  const bass = instrument({ partials: [1, .52, .26, .12], attack: .028, decay: .26, sustain: .46, filter: [1300, 620] });
  return { instrument, texture, bass };
}
