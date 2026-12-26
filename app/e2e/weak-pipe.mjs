/* A slow shared connection in front of a local server: one link for everybody, delay, stalls and cuts. Development only, this computer only.
   node e2e/weak-pipe.mjs --target 8090 [--listen 8091] [--delay 400] [--jitter 300] [--down 1] [--up 0.5] [--stall 0.08] [--stall-min 500] [--stall-max 3000]
     [--cut 60] [--cut-at 30] [--cut-part 0.2] [--part-at 15]
   delay and jitter in ms (one way), down and up in Mbit/s (0 = no limit), stall is the chance that a packet is lost, which TCP shows as a pause
   of stall-min to stall-max ms. cut: everything is cut for this many seconds, cut-at seconds after the start. cut-part: that part of the
   connections is cut once, part-at seconds after the start. A cut of 0 switches it off. The values without an option are the profile WEAK. */
import net from "node:net";

const PACKET = 1460, HIGH = 64 * 1024, LOW = 16 * 1024, TICK = 5;
const rand = (a, b) => a + Math.random() * (b - a);
/* The network the app is designed for: a bad one. */
export const WEAK = { delay: 400, jitter: 300, down: 1, up: 0.5, stall: 0.08, stallMin: 500, stallMax: 3000, cut: 60, cutPart: 0.2 };
/* --stall-min 500 on the command line sets stallMin. */
export const fromArgs = (defaults, argv = process.argv) => Object.fromEntries(Object.entries(defaults).map(([k, d]) => {
  const i = argv.indexOf(`--${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`), v = i < 0 ? d : Number(argv[i + 1]);
  if (!Number.isFinite(v) || v < 0) throw new Error(`Bad value for ${k}.`);
  return [k, v];
}));

/* One direction of the link. Connections with something to send take turns, a packet each. */
function link(mbit) {
  const perMs = (mbit * 1e6) / 8 / 1000, turn = [];
  let budget = 0, last = performance.now();
  const pump = () => {
    const now = performance.now();
    budget = Math.min(budget + (now - last) * perMs, Math.max(perMs * 20, 2 * PACKET)); last = now;
    while (budget > 0 && turn.length) { const f = turn.shift(); if (f.dead) continue; budget -= f.take(); if (f.waiting()) turn.push(f); else f.queued = false; }
  };
  const timer = perMs ? setInterval(pump, TICK) : null;
  return { add(f) { if (!perMs) { while (f.waiting()) f.take(); f.queued = false; } else turn.push(f); }, close() { if (timer) clearInterval(timer); } };
}

/* What goes from one socket to the other. The source is not read while too much is on the way. */
function flow(src, dst, way, o) {
  const todo = [], sent = [];
  let held = 0, latest = 0, timer = null, ended = false;
  const f = {
    dead: false, queued: false,
    waiting: () => todo.length > 0,
    take() {
      const all = todo[0], piece = all.length > PACKET ? all.subarray(0, PACKET) : all;
      if (piece === all) todo.shift(); else todo[0] = all.subarray(PACKET);
      const stall = Math.random() < o.stall ? rand(o.stallMin, o.stallMax) : 0;
      /* Never before the piece in front of it. */
      latest = Math.max(latest, performance.now() + Math.max(0, o.delay + rand(-o.jitter, o.jitter)) + stall);
      sent.push({ at: latest, piece }); arm();
      return piece.length;
    },
    stop() { f.dead = true; clearTimeout(timer); todo.length = 0; sent.length = 0; }
  };
  const finish = () => { if (ended && !todo.length && !sent.length && !dst.writableEnded) dst.end(); };
  function deliver() {
    timer = null;
    while (sent.length && sent[0].at <= performance.now() + 1) {
      const { piece } = sent.shift();
      if (dst.writable) dst.write(piece, () => { held -= piece.length; if (held < LOW && src.isPaused()) src.resume(); });
      way.bytes += piece.length;
    }
    arm(); finish();
  }
  function arm() { if (!timer && sent.length && !f.dead) timer = setTimeout(deliver, Math.max(0, sent[0].at - performance.now())); }
  src.on("data", (d) => { if (f.dead) return; todo.push(d); held += d.length; if (held > HIGH) src.pause(); if (!f.queued) { f.queued = true; way.link.add(f); } });
  src.on("end", () => { if (f.dead) return; ended = true; finish(); });
  return f;
}

export async function weakPipe({ target, listen = 0, delay = 0, jitter = 0, down = 0, up = 0, stall = 0, stallMin = 500, stallMax = 3000 }) {
  const host = target.host ?? "127.0.0.1";
  if (!["127.0.0.1", "localhost"].includes(host)) throw new Error("Only a server on this computer.");
  const o = { delay, jitter, stall, stallMin, stallMax }, pairs = new Set(), held = new Set();
  const ways = { up: { link: link(up), bytes: 0 }, down: { link: link(down), bytes: 0 } };
  let downUntil = 0, silentUntil = 0, dropTimer = null;
  const server = net.createServer((phone) => {
    const t = performance.now();
    if (t < downUntil) { phone.on("error", () => {}); phone.destroy(); return; }
    if (t < silentUntil) {
      const drop = () => { if (held.delete(drop)) phone.destroy(); };
      held.add(drop); phone.on("error", drop); phone.on("close", drop);
      return;
    }
    const api = net.connect(target.port, host), flows = [flow(phone, api, ways.up, o), flow(api, phone, ways.down, o)];
    const pair = {
      cut() { if (!pairs.delete(pair) && !held.delete(pair.cut)) return; for (const f of flows) f.stop(); phone.destroy(); api.destroy(); },
      mute() { if (!pairs.delete(pair)) return; for (const f of flows) f.stop(); held.add(pair.cut); }
    };
    pairs.add(pair);
    phone.on("error", pair.cut); api.on("error", pair.cut);
    let closed = 0;
    /* A clean end is delivered after what is still on the way, so wait for both sides. */
    const gone = () => { if (++closed === 2) pair.cut(); };
    phone.on("close", gone); api.on("close", gone);
  });
  await new Promise((ok, no) => { server.once("error", no); server.listen({ port: listen, host: "127.0.0.1", backlog: 2048 }, ok); });
  return {
    port: server.address().port,
    get bytes() { return { up: ways.up.bytes, down: ways.down.bytes }; },
    /* Everything breaks now; nothing connects for this many seconds. With silent, sockets stay open without carrying data until the cut ends, then drop. */
    cut(seconds = 0, silent = false) {
      clearTimeout(dropTimer); dropTimer = null;
      if (silent) {
        downUntil = 0; silentUntil = performance.now() + seconds * 1000;
        for (const p of [...pairs]) p.mute();
        dropTimer = setTimeout(() => { dropTimer = null; silentUntil = 0; for (const d of [...held]) d(); }, seconds * 1000);
      } else {
        silentUntil = 0; downUntil = performance.now() + seconds * 1000;
        for (const p of [...pairs]) p.cut();
        for (const d of [...held]) d();
      }
    },
    cutSome(part) { let n = 0; for (const p of [...pairs]) if (Math.random() < part) { p.cut(); n++; } return n; },
    close() { clearTimeout(dropTimer); dropTimer = null; for (const p of [...pairs]) p.cut(); for (const d of [...held]) d(); ways.up.link.close(); ways.down.link.close(); return new Promise((ok) => server.close(ok)); }
  };
}

if (import.meta.main) {
  const o = fromArgs({ target: 0, listen: 8091, cutAt: 30, partAt: 15, ...WEAK });
  if (!o.target) { console.error("Give --target <port of the local server>."); process.exit(1); }
  const pipe = await weakPipe({ ...o, target: { port: o.target } });
  console.log(`Weak connection on http://127.0.0.1:${pipe.port}`);
  if (o.cut) setTimeout(() => { console.log(`cut all for ${o.cut} s`); pipe.cut(o.cut); }, o.cutAt * 1000);
  if (o.cutPart) setTimeout(() => console.log(`cut ${pipe.cutSome(o.cutPart)} connections`), o.partAt * 1000);
}
