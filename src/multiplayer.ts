import Peer, { type DataConnection } from 'peerjs'
import type { CarId } from './vehicles.ts'

export const MAX_PLAYERS = 4
const PEER_PREFIX = 'dfs-room-v1-'
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export interface LobbyPlayer {
  id: string
  slot: number
  name: string
  carId: CarId
  isHost: boolean
}

export interface NetCarState {
  id: string
  slot: number
  name: string
  carId: CarId
  x: number
  y: number
  z: number
  yaw: number
  speed: number
  steer: number
  braking: boolean
  lap: number
  driftPts: number
  ts: number
}

export interface RemotePlayer extends NetCarState {
  lastSeen: number
}

type WireMessage =
  | { type: 'join'; name: string; carId: CarId; sentAt: number }
  | { type: 'profile'; name: string; carId: CarId }
  | { type: 'welcome'; id: string; slot: number; players: LobbyPlayer[]; hostNow: number; sentAt: number }
  | { type: 'roster'; players: LobbyPlayer[] }
  | { type: 'full' }
  | { type: 'start'; delayMs: number }
  | { type: 'state'; state: NetCarState }

export interface MultiplayerSnapshot {
  active: boolean
  isHost: boolean
  code: string
  slot: number
  players: LobbyPlayer[]
  status: 'idle' | 'hosting' | 'joining' | 'connected' | 'error'
  error: string
}

type Listener = (snap: MultiplayerSnapshot) => void
type RaceStartListener = (delayMs: number) => void

function generateCode(): string {
  let out = ''
  for (let i = 0; i < 6; i++) {
    out += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]
  }
  return out
}

export function normalizeCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)
}

class MultiplayerClient {
  private peer: Peer | null = null
  private hostConn: DataConnection | null = null
  private clientConns = new Map<string, DataConnection>()
  private roster: LobbyPlayer[] = []
  private remotes = new Map<string, RemotePlayer>()
  private listeners = new Set<Listener>()
  private raceStartListeners = new Set<RaceStartListener>()

  private _id = ''
  private _code = ''
  private _isHost = false
  private _slot = 0
  private _status: MultiplayerSnapshot['status'] = 'idle'
  private _error = ''
  private lastSendAt = 0

  get active(): boolean {
    return this._status === 'connected' && this._code.length > 0
  }
  get isHost(): boolean {
    return this._isHost
  }
  get code(): string {
    return this._code
  }
  get slot(): number {
    return this._slot
  }
  get playerId(): string {
    return this._id
  }

  snapshot(): MultiplayerSnapshot {
    return {
      active: this.active,
      isHost: this._isHost,
      code: this._code,
      slot: this._slot,
      players: [...this.roster].sort((a, b) => a.slot - b.slot),
      status: this._status,
      error: this._error
    }
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn)
    fn(this.snapshot())
    return () => this.listeners.delete(fn)
  }

  onRaceStart(fn: RaceStartListener): () => void {
    this.raceStartListeners.add(fn)
    return () => this.raceStartListeners.delete(fn)
  }

  private emit() {
    const snap = this.snapshot()
    this.listeners.forEach(fn => fn(snap))
  }

  private broadcast(msg: WireMessage, exceptId?: string) {
    for (const [id, conn] of this.clientConns) {
      if (id === exceptId) continue
      if (conn.open) conn.send(msg)
    }
  }

  private nextFreeSlot(): number | null {
    const used = new Set(this.roster.map(p => p.slot))
    for (let s = 0; s < MAX_PLAYERS; s++) {
      if (!used.has(s)) return s
    }
    return null
  }

  async host(name: string, carId: CarId): Promise<string> {
    this.leave()
    const code = generateCode()
    this._code = code
    this._isHost = true
    this._slot = 0
    this._status = 'hosting'
    this._error = ''
    this.emit()

    return new Promise<string>((resolve, reject) => {
      const peer = new Peer(PEER_PREFIX + code)
      this.peer = peer

      peer.on('open', id => {
        this._id = id
        this.roster = [{ id, slot: 0, name: name || 'Host', carId, isHost: true }]
        this._status = 'connected'
        this.emit()
        resolve(code)
      })

      peer.on('connection', conn => {
        conn.on('data', raw => {
          const msg = raw as WireMessage
          if (!msg || typeof msg !== 'object') return

          if (msg.type === 'join') {
            if (this.roster.length >= MAX_PLAYERS) {
              conn.send({ type: 'full' } satisfies WireMessage)
              setTimeout(() => conn.close(), 120)
              return
            }
            const slot = this.nextFreeSlot()
            if (slot === null) {
              conn.send({ type: 'full' } satisfies WireMessage)
              setTimeout(() => conn.close(), 120)
              return
            }
            const player: LobbyPlayer = {
              id: conn.peer,
              slot,
              name: (msg.name || `Player ${slot + 1}`).slice(0, 18),
              carId: msg.carId,
              isHost: false
            }
            this.clientConns.set(conn.peer, conn)
            this.roster.push(player)
            conn.send({
              type: 'welcome',
              id: conn.peer,
              slot,
              players: this.roster,
              hostNow: Date.now(),
              sentAt: msg.sentAt
            } satisfies WireMessage)
            this.broadcast({ type: 'roster', players: this.roster }, conn.peer)
            this.emit()
          } else if (msg.type === 'profile') {
            const p = this.roster.find(x => x.id === conn.peer)
            if (p) {
              p.name = (msg.name || p.name).slice(0, 18)
              p.carId = msg.carId
              this.broadcast({ type: 'roster', players: this.roster })
              this.emit()
            }
          } else if (msg.type === 'state') {
            this.remotes.set(msg.state.id, { ...msg.state, lastSeen: performance.now() })
            this.broadcast(msg, conn.peer)
          }
        })

        const drop = () => {
          if (this.clientConns.delete(conn.peer)) {
            this.roster = this.roster.filter(p => p.id !== conn.peer)
            this.remotes.delete(conn.peer)
            this.broadcast({ type: 'roster', players: this.roster })
            this.emit()
          }
        }
        conn.on('close', drop)
        conn.on('error', drop)
      })

      peer.on('error', err => {
        this._status = 'error'
        this._error = err?.message || 'Could not create room'
        this.emit()
        reject(err)
      })
    })
  }

  async join(rawCode: string, name: string, carId: CarId): Promise<number> {
    const code = normalizeCode(rawCode)
    if (code.length < 4) {
      throw new Error('Enter a valid 6-character room code')
    }
    this.leave()
    this._code = code
    this._isHost = false
    this._status = 'joining'
    this._error = ''
    this.emit()

    return new Promise<number>((resolve, reject) => {
      const peer = new Peer()
      this.peer = peer
      let settled = false

      const timeout = setTimeout(() => {
        if (settled) return
        settled = true
        this._status = 'error'
        this._error = 'Room not found or host offline'
        this.emit()
        this.leave()
        reject(new Error(this._error))
      }, 9000)

      peer.on('open', id => {
        this._id = id
        const conn = peer.connect(PEER_PREFIX + code, { reliable: false })
        this.hostConn = conn

        conn.on('open', () => {
          conn.send({
            type: 'join',
            name: name || 'Driver',
            carId,
            sentAt: Date.now()
          } satisfies WireMessage)
        })

        conn.on('data', raw => {
          const msg = raw as WireMessage
          if (!msg || typeof msg !== 'object') return

          if (msg.type === 'full') {
            if (!settled) {
              settled = true
              clearTimeout(timeout)
              this._status = 'error'
              this._error = 'Room is full (4/4)'
              this.emit()
              this.leave()
              reject(new Error(this._error))
            }
          } else if (msg.type === 'welcome') {
            if (!settled) {
              settled = true
              clearTimeout(timeout)
              this._slot = msg.slot
              this.roster = msg.players
              this._status = 'connected'
              this.emit()
              resolve(msg.slot)
            }
          } else if (msg.type === 'roster') {
            this.roster = msg.players
            const ids = new Set(msg.players.map(p => p.id))
            for (const key of this.remotes.keys()) {
              if (!ids.has(key)) this.remotes.delete(key)
            }
            this.emit()
          } else if (msg.type === 'start') {
            this.raceStartListeners.forEach(fn => fn(msg.delayMs))
          } else if (msg.type === 'state') {
            if (msg.state.id !== this._id) {
              this.remotes.set(msg.state.id, { ...msg.state, lastSeen: performance.now() })
            }
          }
        })

        conn.on('close', () => {
          if (this._status === 'connected') {
            this._status = 'error'
            this._error = 'Host disconnected'
            this.remotes.clear()
            this.emit()
          }
        })
      })

      peer.on('error', err => {
        if (!settled) {
          settled = true
          clearTimeout(timeout)
          this._status = 'error'
          this._error = err?.message || 'Connection failed'
          this.emit()
          reject(err)
        }
      })
    })
  }

  updateProfile(name: string, carId: CarId) {
    const clean = (name || 'Driver').slice(0, 18)
    if (this._isHost) {
      const me = this.roster.find(p => p.id === this._id)
      if (me) {
        me.name = clean
        me.carId = carId
        this.broadcast({ type: 'roster', players: this.roster })
        this.emit()
      }
    } else if (this.hostConn?.open) {
      this.hostConn.send({ type: 'profile', name: clean, carId } satisfies WireMessage)
    }
  }

  startRace(delayMs = 5600) {
    if (!this._isHost || this._status !== 'connected') return
    this.broadcast({ type: 'start', delayMs })
    this.raceStartListeners.forEach(fn => fn(delayMs))
  }

  sendState(state: Omit<NetCarState, 'id' | 'slot' | 'ts'>) {
    if (!this.active) return
    const now = performance.now()
    if (now - this.lastSendAt < 48) return // ~20 Hz
    this.lastSendAt = now
    const packet: WireMessage = {
      type: 'state',
      state: {
        ...state,
        id: this._id,
        slot: this._slot,
        ts: Date.now()
      }
    }
    if (this._isHost) {
      this.broadcast(packet)
    } else if (this.hostConn?.open) {
      this.hostConn.send(packet)
    }
  }

  getRemotes(): RemotePlayer[] {
    const cutoff = performance.now() - 4000
    const out: RemotePlayer[] = []
    for (const [_id, r] of this.remotes) {
      if (r.lastSeen < cutoff) continue
      out.push(r)
    }
    return out
  }

  leave() {
    this.clientConns.forEach(c => { try { c.close() } catch {} })
    this.clientConns.clear()
    try { this.hostConn?.close() } catch {}
    this.hostConn = null
    try { this.peer?.destroy() } catch {}
    this.peer = null
    this.roster = []
    this.remotes.clear()
    this._code = ''
    this._isHost = false
    this._slot = 0
    this._status = 'idle'
    this._error = ''
    this.emit()
  }
}

export const mp = new MultiplayerClient()
