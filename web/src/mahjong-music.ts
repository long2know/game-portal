import type { Soundtrack } from "./audio";
import type { Ambient, BarPlayer } from "./portal/ambient";

const scores = {
  inkstone: () => import("./inkstone").then(module => module.inkstone),
  apricot: () => import("./apricot").then(module => module.apricot),
  bamboo: () => import("./bamboo").then(module => module.bamboo),
  spark: () => import("./spark").then(module => module.spark),
  postcard: () => import("./postcard").then(module => module.postcard),
} satisfies Record<Exclude<Soundtrack, "still">, () => Promise<(context: BaseAudioContext) => BarPlayer>>;

export class MahjongMusic {
  private ambient?: Ambient | "loading" | "failed";
  private readonly players = new Map<Soundtrack, BarPlayer | "loading" | "failed">();
  private track?: Soundtrack;
  private volume = 0;

  constructor(private readonly context: AudioContext, private readonly changed: () => void) {}

  private get room(): Ambient | undefined {
    return typeof this.ambient === "object" ? this.ambient : undefined;
  }

  get error(): string | undefined {
    if (this.ambient === "failed" || this.room?.unavailable) return "Music is unavailable.";
    if (this.track && this.players.get(this.track) === "failed")
      return "The selected soundtrack couldn’t load. Choose another or reload.";
  }

  get status(): string {
    if (this.room?.playing) return "Music preview · Save settings to keep changes.";
    if (this.volume && (this.ambient === "loading" || this.track && this.players.get(this.track) === "loading"))
      return "Preparing music…";
    return "Music is paused.";
  }

  select(track: Soundtrack, volume: number): void {
    if (track === this.track && volume === this.volume) return;
    this.track = track;
    this.volume = volume;
    if (volume && this.ambient !== "failed") {
      if (!this.ambient) this.loadAmbient();
      if (track !== "still" && !this.players.has(track)) this.loadScore(track);
    }
    this.syncRoom();
  }

  private loadAmbient(): void {
    this.ambient = "loading";
    const url = new URL("./portal/ambient.js?no-inline", import.meta.url).href;
    void (import(/* @vite-ignore */ url) as Promise<typeof import("./portal/ambient")>).then(({ Ambient }) => {
      this.ambient = new Ambient(this.context, this.changed);
      this.syncRoom();
    }).catch(() => { this.ambient = "failed"; this.changed(); });
  }

  private loadScore(track: Exclude<Soundtrack, "still">): void {
    this.players.set(track, "loading");
    void scores[track]().then(factory => {
      this.players.set(track, factory(this.context));
      this.syncRoom();
    }).catch(() => { this.players.set(track, "failed"); this.syncRoom(); });
  }

  private syncRoom(): void {
    const room = this.room;
    const player = this.track && this.players.get(this.track);
    if (room && this.volume && (this.track === "still" || typeof player === "function")) {
      room.setTrack(typeof player === "function" ? player : undefined);
      room.setVolume(this.volume);
    } else room?.setVolume(0);
    this.changed();
  }
}
