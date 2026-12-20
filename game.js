// Turf Rush game engine. Runs on the server (Node) and, for the offline preview, in the browser.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Game = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const DX = [0, 1, 0, -1]; // 0 up, 1 right, 2 down, 3 left
  const DY = [-1, 0, 1, 0];
  const BOT_NAMES = ['Blaze', 'Pixel', 'Nova', 'Turbo', 'Ziggy', 'Mochi', 'Rex', 'Comet', 'Juno', 'Echo',
    'Sprout', 'Bolt', 'Ember', 'Fizz', 'Orbit', 'Tango', 'Waffle', 'Zed', 'Pogo', 'Kiwi'];
  const rand = (n) => Math.floor(Math.random() * n);

  class Game {
    constructor(opts = {}) {
      this.W = opts.width || 120;
      this.H = opts.height || 120;
      this.tickMs = opts.tickMs || 110;
      this.targetPlayers = opts.targetPlayers !== undefined ? opts.targetPlayers : 10;
      this.maxHumans = opts.maxHumans || 40;
      const n = this.W * this.H;
      this.owner = new Uint8Array(n);
      this.trail = new Uint8Array(n);
      this.count = new Int32Array(256);
      this.players = new Map();
      this.clients = new Set();
      this.changed = new Set();
      this.rosterDirty = false;
      this.tickNo = 0;
      this.nextId = 1;
      this.visited = new Uint8Array(n);
      this.stack = new Int32Array(n);
    }

    // ---------- cell helpers ----------
    setOwner(i, id) {
      const old = this.owner[i];
      if (old === id) return;
      if (old) this.count[old]--;
      if (id) this.count[id]++;
      this.owner[i] = id;
      this.changed.add(i);
    }
    setTrail(i, id) {
      if (this.trail[i] === id) return;
      this.trail[i] = id;
      this.changed.add(i);
    }

    // ---------- connections ----------
    connect(send) {
      const client = { send, player: null, closed: false };
      this.clients.add(client);
      send({
        t: 'init', w: this.W, h: this.H, tickMs: this.tickMs,
        owner: Array.from(this.owner), trail: Array.from(this.trail),
        roster: this.rosterList(),
      });
      return client;
    }
    disconnect(client) {
      client.closed = true;
      this.clients.delete(client);
      if (client.player && !client.player.dead) this.killPlayer(client.player, null, 'left');
    }
    play(client, name) {
      if (client.closed) return;
      if (client.player && !client.player.dead) return;
      const humans = [...this.players.values()].filter((p) => !p.isBot).length;
      if (humans >= this.maxHumans) { client.send({ t: 'full' }); return; }
      const clean = String(name || '').replace(/[^\p{L}\p{N} _.\-!]/gu, '').trim().slice(0, 14) || 'Player';
      const p = this.spawn(clean, false);
      if (!p) { client.send({ t: 'full' }); return; }
      p.client = client;
      client.player = p;
      client.send({ t: 'you', id: p.id });
      this.maintainBots(true);
    }
    setDir(client, d) {
      const p = client.player;
      if (!p || p.dead) return;
      d = d | 0;
      if (d < 0 || d > 3) return;
      const last = p.queue.length ? p.queue[p.queue.length - 1] : p.dir;
      if (d === last || d === (last + 2) % 4) return;
      if (p.queue.length < 2) p.queue.push(d);
    }

    rosterList() {
      return [...this.players.values()].map((p) => [p.id, p.name, p.isBot ? 1 : 0]);
    }

    // ---------- spawning ----------
    allocId() {
      for (let k = 0; k < 250; k++) {
        const id = this.nextId;
        this.nextId = this.nextId % 250 + 1;
        if (!this.players.has(id)) return id;
      }
      return 0;
    }
    areaFree(cx, cy, r) {
      for (let y = cy - r; y <= cy + r; y++) {
        for (let x = cx - r; x <= cx + r; x++) {
          const i = y * this.W + x;
          if (this.owner[i] || this.trail[i]) return false;
        }
      }
      return true;
    }
    spawn(name, isBot) {
      const id = this.allocId();
      if (!id) return null;
      const W = this.W, H = this.H;
      let sx = 0, sy = 0, ok = false;
      for (let a = 0; a < 200 && !ok; a++) {
        sx = 5 + rand(W - 10); sy = 5 + rand(H - 10);
        ok = this.areaFree(sx, sy, 3);
      }
      if (!ok) { sx = 5 + rand(W - 10); sy = 5 + rand(H - 10); }
      for (let y = sy - 1; y <= sy + 1; y++) for (let x = sx - 1; x <= sx + 1; x++) this.setOwner(y * W + x, id);
      let dir;
      if (Math.abs(sx - W / 2) > Math.abs(sy - H / 2)) dir = sx < W / 2 ? 1 : 3;
      else dir = sy < H / 2 ? 2 : 0;
      const p = {
        id, name, isBot, x: sx, y: sy, ox: sx, oy: sy, dir, queue: [], trail: [],
        kills: 0, peak: 9, born: this.tickNo, dead: false, client: null,
        ai: isBot ? { mode: 'idle', legs: [], leg: 0, steps: 0, turn: 1, hx: sx, hy: sy } : null,
      };
      this.players.set(id, p);
      this.rosterDirty = true;
      return p;
    }

    maintainBots(force) {
      let humans = 0, bots = 0, lastBot = null;
      for (const p of this.players.values()) { if (p.isBot) { bots++; lastBot = p; } else humans++; }
      const want = Math.max(0, this.targetPlayers - humans);
      if (bots < want && (force || this.tickNo % 12 === 0)) {
        const used = new Set([...this.players.values()].map((p) => p.name));
        let name = BOT_NAMES[rand(BOT_NAMES.length)];
        if (used.has(name)) name += rand(90) + 10;
        this.spawn(name, true);
      } else if (bots > want && lastBot) {
        this.killPlayer(lastBot, null, 'removed');
      }
    }

    // ---------- bot AI ----------
    botThink(p) {
      const W = this.W, H = this.H, ai = p.ai;
      const idx = p.y * W + p.x;
      const home = this.owner[idx] === p.id && p.trail.length === 0;
      const safe = (d) => {
        const nx = p.x + DX[d], ny = p.y + DY[d];
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) return false;
        return this.trail[ny * W + nx] !== p.id;
      };
      const notBack = (d) => d !== (p.dir + 2) % 4;
      const startLegs = () => {
        const big = Math.random() < 0.25;
        ai.legs = [3 + rand(big ? 12 : 6), 3 + rand(big ? 12 : 6)];
        ai.leg = 0; ai.steps = 0; ai.turn = Math.random() < 0.5 ? 1 : -1;
        ai.hx = p.x; ai.hy = p.y; ai.mode = 'out';
      };
      if (home) {
        ai.mode = 'idle';
        const nx = p.x + DX[p.dir], ny = p.y + DY[p.dir];
        const straightInside = safe(p.dir) && this.owner[ny * W + nx] === p.id;
        if (straightInside && Math.random() < 0.8) return;
        const dirs = [0, 1, 2, 3].filter((d) => safe(d) && notBack(d) || d === p.dir && safe(d));
        const out = dirs.filter((d) => this.owner[(p.y + DY[d]) * W + p.x + DX[d]] !== p.id);
        const pool = out.length && Math.random() < 0.8 ? out : dirs;
        if (!pool.length) return;
        const d = pool[rand(pool.length)];
        if (this.owner[(p.y + DY[d]) * W + p.x + DX[d]] !== p.id) startLegs();
        if (d !== p.dir) p.queue = [d];
        return;
      }
      if (ai.mode !== 'out') startLegs();
      ai.steps++;
      let want = p.dir;
      if (ai.leg < ai.legs.length) {
        if (ai.steps >= ai.legs[ai.leg]) { want = (p.dir + ai.turn + 4) % 4; ai.leg++; ai.steps = 0; }
      } else {
        const dx = ai.hx - p.x, dy = ai.hy - p.y;
        const prefs = [];
        if (dx > 0) prefs.push(1); if (dx < 0) prefs.push(3);
        if (dy > 0) prefs.push(2); if (dy < 0) prefs.push(0);
        if (!prefs.includes(p.dir)) {
          const f = prefs.find((d) => safe(d) && notBack(d));
          if (f !== undefined) want = f;
        }
      }
      if (!safe(want) || !notBack(want) && want !== p.dir) {
        const alts = [0, 1, 2, 3].filter((d) => safe(d) && notBack(d));
        want = alts.length ? alts[rand(alts.length)] : p.dir;
      }
      if (want !== p.dir) p.queue = [want];
    }

    // ---------- main tick ----------
    tick() {
      if (this.clients.size === 0) return;
      this.tickNo++;
      const W = this.W, H = this.H;
      this.maintainBots(false);
      for (const p of this.players.values()) if (p.isBot) this.botThink(p);

      const alive = [...this.players.values()];
      const dying = new Map(); // player -> {by, reason}
      for (const p of alive) {
        if (p.queue.length) p.dir = p.queue.shift();
        p.ox = p.x; p.oy = p.y;
        const nx = p.x + DX[p.dir], ny = p.y + DY[p.dir];
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) dying.set(p, { by: null, reason: 'wall' });
        else { p.x = nx; p.y = ny; }
      }
      // head-on collisions: longer trail loses, tie = both lose
      for (let i = 0; i < alive.length; i++) {
        for (let j = i + 1; j < alive.length; j++) {
          const a = alive[i], b = alive[j];
          if (dying.has(a) || dying.has(b)) continue;
          const same = a.x === b.x && a.y === b.y;
          const swap = a.x === b.ox && a.y === b.oy && b.x === a.ox && b.y === a.oy;
          if (!same && !swap) continue;
          const la = a.trail.length, lb = b.trail.length;
          if (la >= lb) dying.set(a, { by: b, reason: 'killed' });
          if (lb >= la) dying.set(b, { by: a, reason: 'killed' });
        }
      }
      // trails, cuts, territory
      for (const p of alive) {
        if (dying.has(p)) continue;
        const i = p.y * W + p.x;
        const t = this.trail[i];
        if (t === p.id) { dying.set(p, { by: null, reason: 'self' }); continue; }
        if (t) {
          const v = this.players.get(t);
          if (v && !dying.has(v)) dying.set(v, { by: p, reason: 'killed' });
        }
        if (this.owner[i] === p.id) {
          if (p.trail.length) this.closeLoop(p, dying);
        } else {
          this.setTrail(i, p.id);
          p.trail.push(i);
        }
      }
      for (const p of alive) {
        if (!dying.has(p) && this.count[p.id] === 0) dying.set(p, { by: null, reason: 'enclosed' });
      }
      for (const [v, info] of dying) this.killPlayer(v, info.by, info.reason);
      for (const p of this.players.values()) if (this.count[p.id] > p.peak) p.peak = this.count[p.id];

      if (this.rosterDirty) {
        this.rosterDirty = false;
        this.broadcast({ t: 'roster', p: this.rosterList() });
      }
      const c = [];
      for (const i of this.changed) c.push(i, this.owner[i], this.trail[i]);
      this.changed.clear();
      const pl = [];
      for (const p of this.players.values()) pl.push([p.id, p.x, p.y, p.dir, this.count[p.id], p.trail.length]);
      this.broadcast({ t: 'tick', n: this.tickNo, p: pl, c });
    }

    broadcast(msg) {
      for (const cl of this.clients) { try { cl.send(msg); } catch (e) { /* ignore dead socket */ } }
    }

    closeLoop(p, dying) {
      const W = this.W, H = this.H, n = W * H, me = p.id;
      for (const c of p.trail) {
        if (this.trail[c] === me) this.setTrail(c, 0);
        this.setOwner(c, me);
      }
      p.trail = [];
      const vis = this.visited, stk = this.stack, own = this.owner;
      vis.fill(0);
      let sp = 0;
      const push = (i) => { if (!vis[i] && own[i] !== me) { vis[i] = 1; stk[sp++] = i; } };
      for (let x = 0; x < W; x++) { push(x); push((H - 1) * W + x); }
      for (let y = 0; y < H; y++) { push(y * W); push(y * W + W - 1); }
      while (sp) {
        const i = stk[--sp];
        const x = i % W, y = (i / W) | 0;
        if (x > 0) push(i - 1);
        if (x < W - 1) push(i + 1);
        if (y > 0) push(i - W);
        if (y < H - 1) push(i + W);
      }
      for (let i = 0; i < n; i++) if (!vis[i] && own[i] !== me) this.setOwner(i, me);
      for (const q of this.players.values()) {
        if (q !== p && this.count[q.id] === 0 && !dying.has(q)) dying.set(q, { by: p, reason: 'enclosed' });
      }
    }

    killPlayer(v, killer, reason) {
      if (v.dead) return;
      v.dead = true;
      for (const c of v.trail) if (this.trail[c] === v.id) this.setTrail(c, 0);
      v.trail = [];
      const n = this.W * this.H;
      for (let i = 0; i < n; i++) if (this.owner[i] === v.id) this.setOwner(i, 0);
      this.players.delete(v.id);
      this.rosterDirty = true;
      if (killer && killer !== v) killer.kills++;
      const cl = v.client;
      if (cl) {
        cl.player = null;
        if (!cl.closed) {
          cl.send({
            t: 'dead', reason, by: killer && killer !== v ? killer.name : null,
            score: Math.round(v.peak / n * 1000) / 10, kills: v.kills,
            secs: Math.round((this.tickNo - v.born) * this.tickMs / 1000),
          });
        }
      }
    }
  }
  return Game;
});
