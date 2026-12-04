const TILE_SIZE = 256
const PARTICLE_DENSITY = 0.03
const PARTICLE_COUNT = Math.round(TILE_SIZE * TILE_SIZE * PARTICLE_DENSITY)
const PARTICLE_BASE_SIZE = 2
const LONGEVITY = 1.4
const REVEAL_DURATION_MS = 500
const RIPPLE_RING = 48
const RIPPLE_STRENGTH = 0.35
const MEDIA_REVEAL_OVERSHOOT = 1.04
const BLUR_RADIUS = 25
const MAX_BLUR_DIM = 320

interface RevealState {
  originX: number
  originY: number
  startedAt: number
  maxRadius: number
}

interface SpoilerInstance {
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
  cssWidth: number
  cssHeight: number
  dpr: number
  offsetX: number
  offsetY: number
  isVisible: boolean
  isDirty: boolean
  reveal: RevealState | null
  onRevealComplete?: () => void
  onFirstFrame?: () => void
  hasDrawnFirstFrame: boolean
}

export interface SpoilerCanvasHandle {
  resize: (width: number, height: number) => void
  setVisible: (visible: boolean) => void
  startReveal: (originX: number, originY: number, onComplete?: () => void) => void
  destroy: () => void
}

// Per-particle packed state: [x, y, vx, vy, life, duration]
const STRIDE = 6
let particleState: Float32Array | null = null
let tileCanvas: HTMLCanvasElement | null = null
let tileCtx: CanvasRenderingContext2D | null = null
let dotSprite: HTMLCanvasElement | null = null
let tileDpr = 1
let simClock = 0
let lastTickAt: number | null = null
let rafId: number | null = null
let visibilityListenerAttached = false

const instances = new Set<SpoilerInstance>()

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function isPageHidden(): boolean {
  if (typeof document === 'undefined') return false
  return document.visibilityState === 'hidden'
}

function getEffectiveDpr(): number {
  if (typeof window === 'undefined') return 1
  return Math.min(window.devicePixelRatio || 1, 2)
}

function ensureDotSprite(dpr: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null
  if (dotSprite && tileDpr === dpr) return dotSprite

  const spritePx = Math.max(8, Math.ceil(6 * dpr))
  const c = document.createElement('canvas')
  c.width = spritePx
  c.height = spritePx
  const ctx = c.getContext('2d')
  if (!ctx) return null

  const half = spritePx / 2
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half)
  grad.addColorStop(0, 'rgba(255, 255, 255, 1)')
  grad.addColorStop(0.55, 'rgba(255, 255, 255, 0.85)')
  grad.addColorStop(1, 'rgba(255, 255, 255, 0)')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, spritePx, spritePx)

  dotSprite = c
  return dotSprite
}

function initParticles(): Float32Array {
  const arr = new Float32Array(PARTICLE_COUNT * STRIDE)
  const cols = Math.max(1, Math.ceil(Math.sqrt(PARTICLE_COUNT)))
  const rows = Math.ceil(PARTICLE_COUNT / cols)
  for (let i = 0; i < PARTICLE_COUNT; i++) {
    const base = i * STRIDE
    const col = i % cols
    const row = Math.floor(i / cols)
    arr[base] = ((col + Math.random()) / cols) * TILE_SIZE
    arr[base + 1] = ((row + Math.random()) / rows) * TILE_SIZE
    arr[base + 2] = 0
    arr[base + 3] = 0
    arr[base + 4] = Math.random()
    arr[base + 5] = 0.5 + 2.0 * Math.random()
  }
  return arr
}

/**
 * Periodic 2D curl noise on [0, TILE_SIZE) matching Telegram Web A's seamless tile swirl.
 */
function curlVelocity(x: number, y: number, t: number): [number, number] {
  const scale = (Math.PI * 2) / TILE_SIZE
  const u = x * scale
  const v = y * scale
  // Divergence-free stream function curl: (dPsi/dv, -dPsi/du)
  const dPsiDv =
    -2 * Math.sin(2 * u + t * 0.7) * Math.sin(2 * v - t * 0.5)
    + 0.5 * Math.sin(3 * u - v + t * 0.9)
    + 1.5 * Math.cos(u + 3 * v - t * 0.6)
  const dPsiDu =
    2 * Math.cos(2 * u + t * 0.7) * Math.cos(2 * v - t * 0.5)
    - 1.5 * Math.sin(3 * u - v + t * 0.9)
    + 0.5 * Math.cos(u + 3 * v - t * 0.6)
  const len = Math.hypot(dPsiDv, -dPsiDu) || 1
  return [dPsiDv / len, -dPsiDu / len]
}

function stepTile(dt: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null
  const dpr = getEffectiveDpr()
  const pxSize = Math.round(TILE_SIZE * dpr)

  if (!tileCanvas || tileCanvas.width !== pxSize || tileDpr !== dpr) {
    tileCanvas = document.createElement('canvas')
    tileCanvas.width = pxSize
    tileCanvas.height = pxSize
    tileCtx = tileCanvas.getContext('2d')
    tileDpr = dpr
  }
  if (!tileCtx) return null
  const sprite = ensureDotSprite(dpr)
  if (!sprite) return null

  if (!particleState) {
    particleState = initParticles()
  }

  simClock += dt
  const state = particleState
  const ctx = tileCtx
  ctx.clearRect(0, 0, pxSize, pxSize)

  const spriteSize = PARTICLE_BASE_SIZE * 1.9 * dpr
  const halfSprite = spriteSize / 2
  const driftX = 4.2 * dt
  const driftY = -2.4 * dt

  for (let i = 0; i < PARTICLE_COUNT; i++) {
    const base = i * STRIDE
    let x = state[base]
    let y = state[base + 1]
    let vx = state[base + 2]
    let vy = state[base + 3]
    let life = state[base + 4] + (dt * state[base + 5]) / LONGEVITY

    if (life >= 1) {
      life -= 1
      x = Math.random() * TILE_SIZE
      y = Math.random() * TILE_SIZE
      vx = 0
      vy = 0
      state[base + 5] = 0.5 + 2.0 * Math.random()
    }

    const [cx, cy] = curlVelocity(x, y, simClock)
    vx = vx * 0.94 + cx * 16 * dt
    vy = vy * 0.94 + cy * 16 * dt
    const speed = Math.hypot(vx, vy)
    if (speed > 28) {
      vx = (vx / speed) * 28
      vy = (vy / speed) * 28
    }

    x = (x + vx * dt + driftX + TILE_SIZE) % TILE_SIZE
    y = (y + vy * dt + driftY + TILE_SIZE) % TILE_SIZE

    state[base] = x
    state[base + 1] = y
    state[base + 2] = vx
    state[base + 3] = vy
    state[base + 4] = life

    const alpha = Math.sin(Math.PI * life) * 0.92
    if (alpha <= 0.02) continue

    const px = x * dpr - halfSprite
    const py = y * dpr - halfSprite
    ctx.globalAlpha = alpha
    ctx.drawImage(sprite, px, py, spriteSize, spriteSize)
    // Seamless wrap near tile edges
    if (px < 0) ctx.drawImage(sprite, px + pxSize, py, spriteSize, spriteSize)
    else if (px + spriteSize > pxSize) ctx.drawImage(sprite, px - pxSize, py, spriteSize, spriteSize)
    if (py < 0) ctx.drawImage(sprite, px, py + pxSize, spriteSize, spriteSize)
    else if (py + spriteSize > pxSize) ctx.drawImage(sprite, px, py - pxSize, spriteSize, spriteSize)
  }
  ctx.globalAlpha = 1
  return tileCanvas
}

function drawTiledParticles(
  ctx: CanvasRenderingContext2D,
  tile: HTMLCanvasElement,
  w: number,
  h: number,
  dpr: number,
  offsetX: number,
  offsetY: number,
) {
  const tilePx = tile.width
  const ox = ((Math.round(offsetX * dpr) % tilePx) + tilePx) % tilePx
  const oy = ((Math.round(offsetY * dpr) % tilePx) + tilePx) % tilePx
  const pw = Math.round(w * dpr)
  const ph = Math.round(h * dpr)

  for (let y = -oy; y < ph; y += tilePx) {
    for (let x = -ox; x < pw; x += tilePx) {
      ctx.drawImage(tile, x, y)
    }
  }
}

function renderInstance(inst: SpoilerInstance, tile: HTMLCanvasElement, now: number) {
  if (inst.cssWidth <= 0 || inst.cssHeight <= 0) return
  const dpr = getEffectiveDpr()
  const targetW = Math.max(1, Math.round(inst.cssWidth * dpr))
  const targetH = Math.max(1, Math.round(inst.cssHeight * dpr))

  if (inst.canvas.width !== targetW || inst.canvas.height !== targetH || inst.dpr !== dpr) {
    inst.canvas.width = targetW
    inst.canvas.height = targetH
    inst.dpr = dpr
  }

  const ctx = inst.ctx
  ctx.clearRect(0, 0, targetW, targetH)
  drawTiledParticles(ctx, tile, inst.cssWidth, inst.cssHeight, dpr, inst.offsetX, inst.offsetY)

  if (inst.reveal) {
    const elapsed = Math.max(0, now - inst.reveal.startedAt)
    const rawProgress = Math.min(1, elapsed / REVEAL_DURATION_MS)
    // Quadratic ease-in matching Web A GPU canvas reveal & CSS cubic-bezier(0.3333, 0, 0.6667, 0.3333)
    const eased = rawProgress * rawProgress
    const radiusCss = eased * inst.reveal.maxRadius
    const ox = inst.reveal.originX * dpr
    const oy = inst.reveal.originY * dpr
    const rPx = radiusCss * dpr
    const ringPx = RIPPLE_RING * dpr
    const featherPx = ringPx * 0.25

    // Cut out behind the reveal front and feather the ripple edge
    ctx.save()
    ctx.globalCompositeOperation = 'destination-out'
    const innerR = Math.max(0, rPx - 2 * dpr)
    const outerR = Math.max(innerR + 1, rPx + featherPx)
    const maskGrad = ctx.createRadialGradient(ox, oy, innerR, ox, oy, outerR)
    maskGrad.addColorStop(0, 'rgba(0, 0, 0, 1)')
    maskGrad.addColorStop(1, 'rgba(0, 0, 0, 0)')
    ctx.fillStyle = maskGrad
    ctx.fillRect(0, 0, targetW, targetH)
    ctx.restore()

    // Draw displaced shockwave particles riding just ahead of the ripple front
    const sprite = ensureDotSprite(dpr)
    if (sprite && rawProgress < 1) {
      const spriteSize = PARTICLE_BASE_SIZE * 2.1 * dpr
      const halfSprite = spriteSize / 2
      const ringSamples = 96
      for (let i = 0; i < ringSamples; i++) {
        const angle = (i / ringSamples) * Math.PI * 2 + rawProgress * 0.8
        const radialOffset = ((i * 37) % 100) / 100
        const behindFront = radialOffset * ringPx
        const wave = Math.max(0, 1 - behindFront / ringPx)
        const push = wave * wave * ringPx * RIPPLE_STRENGTH
        const dist = rPx + behindFront + push
        const px = ox + Math.cos(angle) * dist - halfSprite
        const py = oy + Math.sin(angle) * dist - halfSprite
        if (px < -spriteSize || py < -spriteSize || px > targetW || py > targetH) continue
        ctx.globalAlpha = wave * (1 - rawProgress * 0.5) * 0.85
        ctx.drawImage(sprite, px, py, spriteSize, spriteSize)
      }
      ctx.globalAlpha = 1
    }

    if (rawProgress >= 1) {
      const cb = inst.onRevealComplete
      inst.reveal = null
      inst.onRevealComplete = undefined
      ctx.clearRect(0, 0, targetW, targetH)
      cb?.()
    }
  }

  inst.isDirty = false
  if (!inst.hasDrawnFirstFrame) {
    inst.hasDrawnFirstFrame = true
    inst.onFirstFrame?.()
  }
}

function hasActiveWork(): boolean {
  if (isPageHidden()) return false
  for (const inst of instances) {
    if (inst.reveal || (inst.isVisible && (inst.isDirty || !prefersReducedMotion()))) {
      return true
    }
  }
  return false
}

function tick(now: number) {
  rafId = null
  if (!hasActiveWork()) {
    lastTickAt = null
    return
  }

  const dt = lastTickAt === null ? 1 / 60 : Math.min(0.1, Math.max(0.001, (now - lastTickAt) / 1000))
  lastTickAt = now

  const tile = stepTile(dt)
  if (tile) {
    for (const inst of Array.from(instances)) {
      if (inst.isVisible || inst.reveal || inst.isDirty) {
        renderInstance(inst, tile, now)
      }
    }
  }

  if (hasActiveWork()) {
    rafId = window.requestAnimationFrame(tick)
  } else {
    lastTickAt = null
  }
}

function ensureVisibilityListener() {
  if (visibilityListenerAttached || typeof document === 'undefined') return
  visibilityListenerAttached = true
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      lastTickAt = null
      scheduleTick()
    }
  })
}

function scheduleTick() {
  if (typeof window === 'undefined' || rafId !== null) return
  if (!hasActiveWork()) return
  ensureVisibilityListener()
  rafId = window.requestAnimationFrame(tick)
}

export function registerSpoilerCanvas(
  canvas: HTMLCanvasElement,
  options?: {
    onFirstFrame?: () => void
  },
): SpoilerCanvasHandle {
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    return {
      resize: () => {},
      setVisible: () => {},
      startReveal: (_x, _y, onComplete) => onComplete?.(),
      destroy: () => {},
    }
  }

  const inst: SpoilerInstance = {
    canvas,
    ctx,
    cssWidth: canvas.offsetWidth || 0,
    cssHeight: canvas.offsetHeight || 0,
    dpr: getEffectiveDpr(),
    offsetX: Math.random() * TILE_SIZE,
    offsetY: Math.random() * TILE_SIZE,
    isVisible: true,
    isDirty: true,
    reveal: null,
    onFirstFrame: options?.onFirstFrame,
    hasDrawnFirstFrame: false,
  }
  instances.add(inst)
  scheduleTick()

  return {
    resize(width: number, height: number) {
      if (width <= 0 || height <= 0) return
      inst.cssWidth = width
      inst.cssHeight = height
      inst.isDirty = true
      scheduleTick()
    },
    setVisible(visible: boolean) {
      inst.isVisible = visible
      if (visible) {
        inst.isDirty = true
        scheduleTick()
      }
    },
    startReveal(originX: number, originY: number, onComplete?: () => void) {
      if (prefersReducedMotion()) {
        onComplete?.()
        return
      }
      const w = inst.cssWidth || canvas.offsetWidth || 100
      const h = inst.cssHeight || canvas.offsetHeight || 100
      const maxRadius = Math.hypot(
        Math.max(originX, w - originX),
        Math.max(originY, h - originY),
      ) * MEDIA_REVEAL_OVERSHOOT
      inst.reveal = {
        originX,
        originY,
        startedAt: performance.now(),
        maxRadius,
      }
      inst.onRevealComplete = onComplete
      inst.isDirty = true
      scheduleTick()
    },
    destroy() {
      instances.delete(inst)
      if (instances.size === 0 && rafId !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(rafId)
        rafId = null
        lastTickAt = null
      }
    },
  }
}

export function drawBlurredSpoilerThumb(
  canvas: HTMLCanvasElement,
  src: string,
  preferredWidth?: number,
  preferredHeight?: number,
  isCancelled?: () => boolean,
): Promise<boolean> {
  if (typeof document === 'undefined' || typeof Image === 'undefined' || !src) {
    return Promise.resolve(false)
  }

  return new Promise((resolve) => {
    const img = new window.Image()
    img.onload = () => {
      if (isCancelled?.()) {
        resolve(false)
        return
      }
      const ctx = canvas.getContext('2d', { alpha: false })
      if (!ctx || typeof ctx.filter !== 'string') {
        resolve(false)
        return
      }

      const rawW = preferredWidth && preferredWidth > 0 ? preferredWidth : (img.naturalWidth || img.width || 256)
      const rawH = preferredHeight && preferredHeight > 0 ? preferredHeight : (img.naturalHeight || img.height || 256)
      const scale = Math.min(1, MAX_BLUR_DIM / Math.max(rawW, rawH))
      const width = Math.max(32, Math.round(rawW * scale))
      const height = Math.max(32, Math.round(rawH * scale))
      const radius = Math.max(10, Math.round(BLUR_RADIUS * (Math.max(width, height) / MAX_BLUR_DIM)))

      canvas.width = width
      canvas.height = height
      ctx.filter = `blur(${radius}px)`
      ctx.drawImage(img, -radius * 2, -radius * 2, width + radius * 4, height + radius * 4)
      resolve(true)
    }
    img.onerror = () => resolve(false)
    img.src = src
  })
}
