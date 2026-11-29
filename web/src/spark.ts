import type { BarPlayer } from "./portal/ambient";
import { drumKit, pickedStrings, singingLead } from "./score-band";
import type { Drum } from "./score-band";
import { scoreSynth } from "./score-synth";
import type { Phrase } from "./score-synth";

// Skyline Spark · E major, 128 BPM. The pickup figure travels from the guitar into the chorus lead.
const beat = .46875;
const chords = {
  e: [40, 52, 59, 64, 68],
  eG: [44, 52, 59, 64, 71],
  eB: [47, 52, 59, 68, 71],
  c: [37, 49, 56, 59, 64],
  a: [45, 52, 57, 61, 64],
  f: [42, 54, 57, 61, 64],
  g: [44, 51, 59, 63, 66],
  d: [38, 57, 62, 64, 66], // Borrowed D(add9)
  f7: [46, 54, 58, 61, 64], // F♯7/A♯
  sus: [47, 54, 59, 64, 66],
  b: [47, 54, 59, 63, 69],
  bD: [39, 54, 59, 63, 66],
  bF: [42, 54, 59, 63, 69],
} as const;
const score: readonly [keyof typeof chords, Phrase][] = [
  // Guitar pickup and answer
  ["e", [[.24, 71, .40], [.77, 73, .36], [1.25, 76, .64, 1.12], [2.28, 80, .66], [3.26, 78, .54]]],
  ["c", [[.20, 76, .72], [1.22, 73, .38], [1.76, 80, .56], [2.82, 83, .91, 1.08]]],
  ["a", [[.25, 81, .48], [.88, 80, .38], [1.48, 76, .99], [2.86, 73, .77]]],
  ["sus", [[.22, 74, .41], [.72, 76, .64], [1.72, 78, 1.25], [3.45, 75, .40]]],
  // Verse · palm-muted syncopation under a lower answer
  ["eG", [[.19, 68, .68], [1.08, 71, .39], [1.72, 76, .65], [2.76, 75, .68]]],
  ["f", [[.42, 73, .47], [1.04, 69, .66], [2.27, 73, .55], [3.42, 76, .38]]],
  ["a", [[.16, 76, .85], [1.32, 73, .37], [1.82, 69, .53], [2.74, 71, 1.02]]],
  ["eB", [[.14, 68, 1.31], [1.77, 71, .54], [2.53, 71, .35], [3.04, 73, .72]]],
  ["c", [[.19, 76, .64], [1.06, 80, .48], [1.76, 78, .74], [3.27, 76, .54]]],
  ["d", [[.46, 74, .72], [1.33, 69, .49], [2.09, 66, .64], [3.31, 69, .54]]],
  ["a", [[.21, 73, .66], [1.19, 76, .61], [2.25, 81, .59, 1.16], [3.31, 80, .45]]],
  ["b", [[.19, 78, .95], [1.54, 75, .49], [2.26, 73, 1.25]]],
  // Pre-chorus · a climbing bass and brighter attacks open the texture
  ["f", [[.08, 69, 1.29], [1.72, 73, .64], [2.63, 76, 1.07]]],
  ["g", [[.13, 75, .64], [1.10, 78, .81], [2.31, 80, 1.40]]],
  ["a", [[.10, 81, 1.23], [1.62, 76, .56], [2.45, 73, .48], [3.13, 76, .56]]],
  ["bD", [[.09, 78, .41], [.61, 75, .56], [1.41, 71, .47], [2.51, 75, 1.02]]],
  ["c", [[.20, 76, .67], [1.25, 80, .96], [2.80, 83, .84]]],
  ["f", [[.10, 81, 1.10], [1.51, 76, .59], [2.42, 81, 1.06]]],
  ["f7", [[.10, 82, .76], [1.20, 85, 1.14, 1.10], [2.88, 83, .63]]],
  ["b", [[.18, 83, .67], [1.22, 81, .44], [1.78, 78, 1.26], [3.52, 75, .36]]],
  // Chorus · sustained hook, side guitars and an answering leap
  ["e", [[.06, 76, .47], [.66, 78, .39], [1.17, 83, 1.34, 1.11], [2.89, 80, .86]]],
  ["bD", [[.12, 78, .64], [1.05, 83, .65], [2.00, 85, .53], [2.88, 78, .81]]],
  ["c", [[.09, 80, 1.14], [1.45, 76, .47], [2.17, 73, .42], [2.88, 76, .91]]],
  ["a", [[.11, 81, .74], [1.17, 83, .62], [2.00, 80, .43], [2.61, 76, 1.06]]],
  ["f", [[.19, 78, .63], [1.11, 81, .70], [2.04, 85, 1.62, 1.1]]],
  ["eG", [[.13, 83, .67], [1.08, 80, .47], [1.73, 76, .57], [2.63, 80, .95]]],
  ["a", [[.12, 81, .55], [.87, 76, .56], [1.77, 73, .70], [2.81, 76, .85]]],
  ["bF", [[.08, 78, .56], [.92, 83, .67], [1.85, 81, .65], [2.85, 75, .90]]],
  // Half-time break · echo the guitar figure, then hold the dominant
  ["c", [[.45, 71, .40], [.96, 73, .61], [1.90, 76, 1.30]]],
  ["a", [[.30, 80, .82], [1.52, 76, .65], [2.67, 73, .88]]],
  ["d", [[.34, 74, .57], [1.32, 78, .75], [2.59, 81, .96]]],
  ["sus", [[.11, 76, 1.24], [1.85, 78, 1.50]]],
  // Reprise · a wider version of the hook with a resolved final figure
  ["e", [[.07, 76, .45], [.65, 78, .47], [1.20, 83, 1.32, 1.13], [2.87, 80, .88]]],
  ["bD", [[.11, 78, .67], [1.01, 83, .54], [1.79, 85, .49], [2.56, 83, 1.19]]],
  ["c", [[.12, 80, .97], [1.34, 76, .55], [2.09, 80, .67], [3.15, 85, .58]]],
  ["a", [[.10, 81, .76], [1.12, 83, .41], [1.71, 85, .56], [2.62, 88, 1.09, 1.03]]],
  ["f", [[.09, 85, .62], [.97, 81, .71], [1.98, 78, .66], [2.94, 76, .81]]],
  ["eG", [[.08, 80, .66], [.91, 83, 1.16], [2.59, 80, .95]]],
  ["b", [[.10, 78, .52], [.88, 83, .70], [1.79, 81, .58], [2.70, 75, 1.08]]],
  ["e", [[.12, 76, 1.62, 1.08], [2.14, 71, .34], [2.73, 76, .79]]],
];

type Strokes = readonly [beat: number, attack: number, gate: number][];
const tight: Strokes = [[.01, 1, .34], [.64, .62, .20], [1.25, -.59, .29], [2.04, .94, .36], [2.82, .69, .19], [3.52, -.65, .25]];
const rise: Strokes = [[.01, 1, .78], [1.01, .61, .38], [1.70, -.66, .42], [2.24, .87, .55], [3.28, -.71, .36]];
const broad: Strokes = [[.01, 1, 1.01], [1.11, -.67, .46], [1.85, .81, .49], [2.52, .94, .63], [3.55, -.69, .26]];
const held: Strokes = [[.04, .8, 1.43], [2.21, -.47, .75]];
const button: Strokes = [[.01, 1, 1.12], [2.11, -.62, .37], [2.77, .77, .61]];

export function spark(context: BaseAudioContext): BarPlayer {
  const { instrument, bass } = scoreSynth(context);
  const drive = pickedStrings(context, "amp", chords.e.slice(1));
  const glint = pickedStrings(context, "steel", score[0][1].map(([, pitch]) => pitch));
  const lead = singingLead(context), hit = drumKit(context);
  const lift = instrument({ partials: [1, .47, .18, .07], attack: .14, decay: .6, sustain: .64 });
  return (room, start, bar) => {
    const index = bar % score.length;
    const intro = index < 4, verse = index >= 4 && index < 12, pre = index >= 12 && index < 20;
    const chorus = index >= 20 && index < 28 || index >= 32;
    const bridge = index >= 28 && index < 32, final = index === 39;
    const [key, phrase] = score[index];
    const [root, ...voicing] = chords[key];
    const next = chords[score[(index + 1) % score.length][0]][0];
    const at = (tick: number) => start + beat * tick;
    const drum = (tick: number, type: Drum, level: number, pan = 0, speed = 1) => hit(room, at(tick), type, level, pan, speed);

    bass(room, start, root, beat * (bridge || final ? 2.45 : .81), chorus ? .178 : .142);
    if (bridge) {
      bass(room, at(2.83), voicing[1] - 12, beat * 1.10, .086);
    } else if (final) {
      bass(room, at(2.77), root + 12, beat * .97, .119);
    } else {
      const step = next + (next >= root ? -2 : 2);
      bass(room, at(.94), root + (index % 2 ? 0 : 12), beat * .43, .112);
      bass(room, at(1.63), voicing[1] - 12, beat * .52, .119);
      bass(room, at(2.34), root, beat * .66, chorus ? .148 : .112);
      if (chorus || index % 4 === 2) bass(room, at(3.12), voicing[2] - 12, beat * .32, .109);
      bass(room, at(3.63), step, beat * .32, .098);
    }

    const pattern = final ? button : chorus ? broad : bridge ? held : verse ? tight : rise;
    for (const [tick, strike, gate] of pattern) {
      const down = strike > 0;
      const count = verse ? (down ? 2 : 3) : down ? 4 : 3;
      for (let string = 0; string < count; string++) {
        const note = voicing[down ? string : 3 - string];
        const level = Math.abs(strike) * (.081 - string * .009) * (bridge ? .67 : 1);
        drive(room, at(tick) + string * (down ? .016 : .011), note, gate * beat, level, -.29, -3);
        if (chorus && down && string > 0)
          glint(room, at(tick) + .038 + string * .015, note, (gate + .08) * beat, level * .54, .38, 5);
      }
    }
    if (pre || chorus) {
      lift(room, at(.15), voicing[1] + 12, beat * (final ? 2.4 : 3.6), .048);
      lift(room, at(.63), voicing[2], beat * 3.21, chorus ? .052 : .032);
    }
    for (const [tick, pitch, gate, accent = 1] of phrase) {
      if (intro || bridge) glint(room, at(tick), pitch, gate * beat, (intro ? .226 : .169) * accent, .16);
      else lead(room, at(tick), pitch, gate * beat, (chorus ? .218 : pre ? .182 : .153) * accent,
        gate > .8 ? -43 : -15, chorus);
    }

    if (bridge) {
      drum(.02, "kick", .154);
      drum(2.06, "snare", .13, -.09, .92);
      if (index === 31) {
        drum(2.95, "rack", .103, -.24);
        drum(3.47, "floor", .132, .18);
      }
    } else if (final) {
      drum(.02, "kick", .19);
      drum(.06, "air", .071, .27);
      drum(2.81, "floor", .09, .13);
    } else {
      for (const tick of chorus ? [0, .74, 2.01, 2.74, ...(index % 2 ? [3.62] : [])] : index % 2 ? [0, 1.68, 2.56] : [0, 2, 2.79])
        drum(tick, "kick", tick === 0 ? .208 : .153, 0, tick === 0 ? 1 : .97);
      drum(1.01, "snare", chorus ? .211 : .165, -.08);
      drum(3.025, "snare", pre ? .205 : .19, -.08, 1.04);
      for (let i = 0; i < 8; i++) {
        const open = i === 7 && (chorus || pre && index % 2 === 0);
        drum(i * .5 + (i % 2 ? .027 : .013), open ? "air" : "hat", open ? .075 : i % 2 ? .046 : .070, .25, i % 2 ? .94 : 1.04);
      }
      if (index % 4 === 3) {
        drum(2.68, "snare", .068, -.09, 1.09);
        drum(3.28, "rack", .106, -.2);
        drum(3.62, "floor", .133, .18);
      }
    }
    return beat * 4;
  };
}
