/* What the OC hears and feels at the gate, so nobody has to look at the phone for every person. */
let audio: AudioContext | null = null;
/* Two rising notes for yes, one low note for look again. */
export function sound(good: boolean) {
  navigator.vibrate?.(good ? 60 : [120, 80, 120]);
  try { audio ??= new AudioContext(); void audio.resume(); for (const [f, at, len] of good ? [[660, 0, .09], [990, .09, .13]] : [[196, 0, .34]]) { const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + at; o.frequency.value = f; o.type = good ? "sine" : "square"; g.gain.setValueAtTime(good ? .3 : .12, t); g.gain.exponentialRampToValueAtTime(.001, t + len); o.connect(g).connect(audio.destination); o.start(t); o.stop(t + len); } } catch { /* silent phone */ }
}
