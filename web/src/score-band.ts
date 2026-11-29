const rate = 24000;
const tau = Math.PI * 2;
const floor = .00008;
const hertz = (pitch: number) => 440 * 2 ** ((pitch - 69) / 12);

function noise(seed: number) {
  return () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return seed / 2147483648;
  };
}

function voiceOut(context: BaseAudioContext, room: AudioNode, source: AudioNode, pan: number) {
  const gain = context.createGain();
  const panner = pan && context.createStereoPanner ? context.createStereoPanner() : undefined;
  source.connect(gain);
  if (panner) {
    panner.pan.value = pan;
    gain.connect(panner).connect(room);
  } else gain.connect(room);
  return { gain: gain.gain, disconnect: () => { source.disconnect(); gain.disconnect(); panner?.disconnect(); } };
}

const timber = {
  nylon: { position: .21, modes: 15, decay: .63, loss: .22, stiffness: .00003, body: .09, drive: 0 },
  steel: { position: .15, modes: 21, decay: .75, loss: .14, stiffness: .00006, body: .10, drive: 0 },
  amp: { position: .13, modes: 17, decay: .53, loss: .15, stiffness: .00005, body: .04, drive: 1.7 },
};

export function pickedStrings(context: BaseAudioContext, color: keyof typeof timber, opening: readonly number[]) {
  const cache = new Map<number, AudioBuffer>();
  const material = timber[color];
  function string(pitch: number) {
    const frequency = hertz(pitch);
    const buffer = context.createBuffer(1, Math.round(2.4 * rate), rate);
    const samples = buffer.getChannelData(0);
    // Dispersive string modes lose their upper harmonics first; the pick position sets the comb notches.
    for (let mode = 1; mode <= material.modes; mode++) {
      const step = tau * frequency * mode * Math.sqrt(1 + material.stiffness * mode * mode) / rate;
      if (step > Math.PI * .83) break;
      const strength = Math.sin(Math.PI * mode * material.position) / mode ** .92;
      const loss = Math.exp(-(1 + material.loss * (mode - 1) ** 1.34) / (rate * material.decay));
      const recurrence = 2 * Math.cos(step) * loss;
      let a = 0, b = strength * Math.sin(step) * loss;
      for (let i = 0; i < samples.length; i++) {
        samples[i] += a;
        const c = recurrence * b - loss * loss * a;
        a = b;
        b = c;
      }
    }
    const rub = noise(1259 + pitch * 71);
    let previous = 0, peak = 0;
    for (let i = 0; i < samples.length; i++) {
      const time = i / rate, grain = rub();
      const body = Math.sin(tau * 114 * time) * Math.exp(-time / .045)
        + .43 * Math.sin(tau * 227 * time) * Math.exp(-time / .026);
      const picked = samples[i] + material.body * (body + .4 * (grain - previous) * Math.exp(-time / .008));
      previous = grain;
      samples[i] = picked / (1 + material.drive * Math.abs(picked));
      peak = Math.max(peak, Math.abs(samples[i]));
    }
    for (let i = 0; i < samples.length; i++) samples[i] /= peak;
    cache.set(pitch, buffer);
    return buffer;
  }

  for (const pitch of new Set(opening)) string(pitch);
  return (room: AudioNode, at: number, pitch: number, gate: number, level: number, pan = 0, detune = 0) => {
    const source = context.createBufferSource();
    source.buffer = cache.get(pitch) ?? string(pitch);
    source.detune.value = detune;
    const end = at + Math.min(gate + (color === "amp" ? .13 : .26), source.buffer.duration - .024);
    const release = Math.min(at + gate, end - .02);
    const out = voiceOut(context, room, source, pan);
    out.gain.setValueAtTime(floor, at);
    out.gain.exponentialRampToValueAtTime(level, at + .005);
    out.gain.setValueAtTime(level, release);
    out.gain.exponentialRampToValueAtTime(floor, end);
    source.onended = out.disconnect;
    source.start(at);
    source.stop(end);
  };
}

export function singingLead(context: BaseAudioContext) {
  const partials = new Float32Array([0, 1, .49, .31, .19, .21, .08, .11, .047, .055, .02]);
  const wave = context.createPeriodicWave(new Float32Array(partials.length), partials);
  return (room: AudioNode, at: number, pitch: number, gate: number, level: number, bend: number, wide: boolean) => {
    const end = at + gate + .13;
    const frequency = hertz(pitch);
    const tone = context.createOscillator();
    const filter = context.createBiquadFilter();
    const sway = context.createOscillator(), depth = context.createGain();
    tone.setPeriodicWave(wave);
    tone.frequency.value = frequency;
    tone.detune.setValueAtTime(bend, at);
    tone.detune.linearRampToValueAtTime(0, at + Math.min(.13, gate * .52));
    sway.frequency.value = 5.2;
    depth.gain.setValueAtTime(0, at);
    depth.gain.linearRampToValueAtTime(gate > .32 ? 16 : 5, at + Math.min(.27, gate * .8));
    sway.connect(depth).connect(tone.detune);
    filter.frequency.setValueAtTime(wide ? 3750 : 2590, at);
    filter.frequency.exponentialRampToValueAtTime(wide ? 1900 : 1490, at + Math.min(.32, gate));
    tone.connect(filter);
    const out = voiceOut(context, room, filter, wide ? -.12 : .08);
    out.gain.setValueAtTime(floor, at);
    out.gain.exponentialRampToValueAtTime(level, at + .027);
    out.gain.linearRampToValueAtTime(level * .78, at + gate);
    out.gain.exponentialRampToValueAtTime(floor, end);
    let twin: OscillatorNode | undefined;
    if (wide) {
      twin = context.createOscillator();
      twin.type = "triangle";
      twin.frequency.value = frequency;
      twin.detune.value = 11;
      const layer = voiceOut(context, room, twin, .34);
      layer.gain.setValueAtTime(floor, at);
      layer.gain.exponentialRampToValueAtTime(level * .25, at + .073);
      layer.gain.exponentialRampToValueAtTime(floor, end);
      twin.onended = layer.disconnect;
      twin.start(at);
      twin.stop(end);
    }
    tone.onended = () => { tone.disconnect(); sway.disconnect(); depth.disconnect(); out.disconnect(); };
    tone.start(at);
    tone.stop(end);
    sway.start(at);
    sway.stop(end);
  };
}

const length = { kick: .31, snare: .28, hat: .095, air: .41, floor: .30, rack: .24, brush: .23 };
export type Drum = keyof typeof length;

export function drumKit(context: BaseAudioContext) {
  const bank = new Map<Drum, AudioBuffer>();
  function drum(hit: Drum) {
    const buffer = context.createBuffer(1, Math.ceil(rate * length[hit]), rate);
    const samples = buffer.getChannelData(0);
    const strike = noise(40181 + samples.length);
    let slow = 0, low = 0, peak = 0;
    for (let i = 0; i < samples.length; i++) {
      const t = i / rate, dry = strike();
      slow += .15 * (dry - slow);
      low += .027 * (dry - low);
      const high = dry - slow, wire = slow - low;
      const ring = (freq: number, decay: number) => Math.sin(tau * freq * t) * Math.exp(-t / decay);
      const shell = (bottom: number, drop: number, decay: number) =>
        Math.sin(tau * (bottom * t + drop * .017 * (1 - Math.exp(-t / .017)))) * Math.exp(-t / decay);
      let value: number;
      switch (hit) {
        case "kick":
          value = .93 * shell(53, 105, .069) + .21 * shell(110, 125, .049) + .19 * high * Math.exp(-t / .008);
          break;
        case "snare":
          value = (.68 * wire + .26 * high) * Math.exp(-t / .082) + .23 * ring(171, .038) + .13 * ring(333, .031);
          break;
        case "floor":
        case "rack":
          value = .83 * shell(hit === "floor" ? 92 : 151, 59, .079) + .21 * wire * Math.exp(-t / .028);
          break;
        case "hat":
        case "air":
          value = .57 * high * Math.exp(-t / (hit === "hat" ? .029 : .108)) +
            .18 * (ring(3719, .044) + .62 * ring(5293, .058) + .3 * ring(6733, .052));
          break;
        case "brush":
          value = (wire + .27 * high) * Math.min(1, t / .027) * Math.exp(-t / .049) + .17 * ring(643, .032);
          break;
      }
      samples[i] = value * Math.min(1, t / .002) * Math.min(1, (length[hit] - t) / .028);
      peak = Math.max(peak, Math.abs(samples[i]));
    }
    for (let i = 0; i < samples.length; i++) samples[i] /= peak;
    bank.set(hit, buffer);
    return buffer;
  }

  return (room: AudioNode, at: number, hit: Drum, level: number, pan = 0, speed = 1) => {
    const source = context.createBufferSource();
    source.buffer = bank.get(hit) ?? drum(hit);
    source.playbackRate.value = speed;
    const out = voiceOut(context, room, source, pan);
    out.gain.value = level;
    source.onended = out.disconnect;
    source.start(at);
  };
}
