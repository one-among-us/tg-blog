<template>
    <div v-if="shouldRender"
         ref="rootEl"
         class="tgb-media-spoiler"
         :class="{
             'media_spoiler': visible,
             'is-revealing': isRevealing,
             'with-animation': withAnimation,
             'clickable': visible,
         }"
         :style="rootStyle"
         @click.stop="handleClick">
        <canvas ref="blurCanvasEl"
                class="tgb-spoiler-canvas"
                :class="{ 'is-drawn': canvasDrawn }" />
        <img v-if="useCssBlurFallback && thumbSrc"
             :src="thumbSrc"
             alt=""
             aria-hidden="true"
             class="tgb-spoiler-blur-fallback" />
        <canvas v-if="isMounted"
                ref="particlesCanvasEl"
                class="tgb-spoiler-particles" />
        <div v-if="!particlesReady"
             class="tgb-spoiler-dots"
             aria-hidden="true" />
    </div>
</template>

<script lang="ts" setup>
import {computed, nextTick, onMounted, onUnmounted, ref, StyleValue, watch} from 'vue'
import {
    drawBlurredSpoilerThumb,
    registerSpoilerCanvas,
    SpoilerCanvasHandle,
} from '@/logic/spoilerParticles'

const REVEAL_DURATION_MS = 500

const props = withDefaults(defineProps<{
    visible: boolean
    thumbSrc?: string
    width?: number
    height?: number
    withAnimation?: boolean
}>(), {
    withAnimation: true,
})

const emit = defineEmits<{
    (e: 'reveal'): void
}>()

const rootEl = ref<HTMLDivElement | null>(null)
const blurCanvasEl = ref<HTMLCanvasElement | null>(null)
const particlesCanvasEl = ref<HTMLCanvasElement | null>(null)

const isMounted = ref(false)
const isRevealing = ref(false)
const canvasDrawn = ref(false)
const useCssBlurFallback = ref(false)
const particlesReady = ref(false)
const clickShift = ref<{x: number; y: number}>({x: 0, y: 0})
const pendingRevealOrigin = ref<{x: number; y: number} | null>(null)

let particleHandle: SpoilerCanvasHandle | null = null
let resizeObserver: ResizeObserver | null = null
let intersectionObserver: IntersectionObserver | null = null
let revealFallbackTimer: ReturnType<typeof setTimeout> | null = null
let blurLoadCancelled = false

const shouldRender = computed(() => props.visible || isRevealing.value)

const rootStyle = computed((): StyleValue => ({
    '--click-shift-x': `${clickShift.value.x}px`,
    '--click-shift-y': `${clickShift.value.y}px`,
}))

function clearRevealTimer() {
    if (revealFallbackTimer) {
        clearTimeout(revealFallbackTimer)
        revealFallbackTimer = null
    }
}

function finishReveal() {
    clearRevealTimer()
    isRevealing.value = false
    pendingRevealOrigin.value = null
}

function teardownParticles() {
    resizeObserver?.disconnect()
    resizeObserver = null
    intersectionObserver?.disconnect()
    intersectionObserver = null
    particleHandle?.destroy()
    particleHandle = null
    particlesReady.value = false
}

function syncParticleSize() {
    const canvas = particlesCanvasEl.value
    if (!canvas || !particleHandle) return
    particleHandle.resize(canvas.offsetWidth, canvas.offsetHeight)
}

function setupParticles() {
    teardownParticles()
    const canvas = particlesCanvasEl.value
    const root = rootEl.value
    if (!canvas || !root || !isMounted.value || !shouldRender.value) return

    particleHandle = registerSpoilerCanvas(canvas, {
        onFirstFrame: () => {
            particlesReady.value = true
        },
    })
    syncParticleSize()

    if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => {
            syncParticleSize()
        })
        resizeObserver.observe(root)
    }

    if (typeof IntersectionObserver !== 'undefined') {
        intersectionObserver = new IntersectionObserver((entries) => {
            const visible = entries.some(entry => entry.isIntersecting)
            particleHandle?.setVisible(visible)
        }, {threshold: 0.01})
        intersectionObserver.observe(root)
    }
}

async function renderBlurredThumb() {
    blurLoadCancelled = true
    await nextTick()
    const canvas = blurCanvasEl.value
    if (!canvas || !props.thumbSrc || !shouldRender.value) {
        canvasDrawn.value = false
        useCssBlurFallback.value = false
        return
    }
    blurLoadCancelled = false
    const cancelled = () => blurLoadCancelled
    const ok = await drawBlurredSpoilerThumb(
        canvas,
        props.thumbSrc,
        props.width,
        props.height,
        cancelled,
    )
    if (cancelled()) return
    canvasDrawn.value = ok
    useCssBlurFallback.value = !ok
}

function startRevealAnimation(originX: number, originY: number) {
    if (!props.withAnimation) {
        finishReveal()
        return
    }
    isRevealing.value = true
    clearRevealTimer()
    revealFallbackTimer = setTimeout(() => {
        finishReveal()
    }, REVEAL_DURATION_MS + 60)

    if (particleHandle) {
        particleHandle.startReveal(originX, originY, finishReveal)
    }
}

function handleClick(e: MouseEvent) {
    if (!props.visible || isRevealing.value) return
    const el = rootEl.value
    if (el) {
        const rect = el.getBoundingClientRect()
        const hasPointerPos = e.clientX !== 0 || e.clientY !== 0
        const originX = hasPointerPos ? e.clientX - rect.left : rect.width / 2
        const originY = hasPointerPos ? e.clientY - rect.top : rect.height / 2
        clickShift.value = {
            x: originX - rect.width / 2,
            y: originY - rect.height / 2,
        }
        pendingRevealOrigin.value = {x: originX, y: originY}
    }
    emit('reveal')
}

watch(() => props.visible, (nextVisible, prevVisible) => {
    if (prevVisible && !nextVisible) {
        const el = rootEl.value
        const fallbackOrigin = el
            ? {x: el.offsetWidth / 2, y: el.offsetHeight / 2}
            : {x: 100, y: 100}
        const origin = pendingRevealOrigin.value ?? fallbackOrigin
        pendingRevealOrigin.value = null
        startRevealAnimation(origin.x, origin.y)
    } else if (nextVisible) {
        clearRevealTimer()
        isRevealing.value = false
        void nextTick(() => {
            setupParticles()
            void renderBlurredThumb()
        })
    }
})

watch(() => props.thumbSrc, () => {
    if (isMounted.value && shouldRender.value) {
        void renderBlurredThumb()
    }
})

onMounted(() => {
    isMounted.value = true
    if (shouldRender.value) {
        void nextTick(() => {
            setupParticles()
            void renderBlurredThumb()
        })
    }
})

onUnmounted(() => {
    blurLoadCancelled = true
    clearRevealTimer()
    teardownParticles()
})
</script>

<style lang="sass">
@property --tgb-reveal-radius
    inherits: false
    initial-value: 0%
    syntax: "<percentage>"

@keyframes tgb-spoiler-circle-cut
    0%
        --tgb-reveal-radius: 0%
    100%
        --tgb-reveal-radius: 104%

@keyframes tgb-spoiler-dots-move
    0%
        background-position: 0 0
    100%
        background-position: var(--x-direction) var(--y-direction)

@keyframes tgb-spoiler-dots-breath
    0%
        opacity: 1
    50%
        opacity: 0.15
    100%
        opacity: 1
</style>

<style lang="sass" scoped>
$turbulence-svg: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 128 128' fill='%23fff'%3E%3Ccircle cx='12' cy='18' r='1.3' opacity='.7'/%3E%3Ccircle cx='34' cy='9' r='1.1' opacity='.5'/%3E%3Ccircle cx='58' cy='25' r='1.5' opacity='.85'/%3E%3Ccircle cx='81' cy='14' r='1.2' opacity='.45'/%3E%3Ccircle cx='109' cy='21' r='1.4' opacity='.75'/%3E%3Ccircle cx='22' cy='46' r='1.4' opacity='.8'/%3E%3Ccircle cx='49' cy='38' r='1.1' opacity='.55'/%3E%3Ccircle cx='74' cy='52' r='1.5' opacity='.9'/%3E%3Ccircle cx='98' cy='41' r='1.2' opacity='.6'/%3E%3Ccircle cx='121' cy='49' r='1.3' opacity='.7'/%3E%3Ccircle cx='8' cy='73' r='1.2' opacity='.65'/%3E%3Ccircle cx='37' cy='68' r='1.5' opacity='.85'/%3E%3Ccircle cx='63' cy='79' r='1.1' opacity='.5'/%3E%3Ccircle cx='89' cy='66' r='1.4' opacity='.78'/%3E%3Ccircle cx='115' cy='76' r='1.2' opacity='.55'/%3E%3Ccircle cx='19' cy='99' r='1.5' opacity='.88'/%3E%3Ccircle cx='44' cy='92' r='1.2' opacity='.6'/%3E%3Ccircle cx='71' cy='105' r='1.3' opacity='.72'/%3E%3Ccircle cx='96' cy='95' r='1.5' opacity='.82'/%3E%3Ccircle cx='120' cy='108' r='1.1' opacity='.52'/%3E%3Ccircle cx='29' cy='121' r='1.3' opacity='.7'/%3E%3Ccircle cx='55' cy='117' r='1.2' opacity='.58'/%3E%3Ccircle cx='84' cy='123' r='1.4' opacity='.76'/%3E%3Ccircle cx='107' cy='118' r='1.1' opacity='.48'/%3E%3C/svg%3E")

.tgb-media-spoiler
    --click-shift-x: 0px
    --click-shift-y: 0px
    position: absolute
    inset: 0
    z-index: 3
    width: 100%
    height: 100%
    overflow: hidden
    user-select: none
    -webkit-user-select: none

    &.is-revealing
        pointer-events: none

    &.is-revealing.with-animation
        .tgb-spoiler-canvas,
        .tgb-spoiler-blur-fallback,
        .tgb-spoiler-dots
            -webkit-mask-image: radial-gradient(circle at calc(50% + var(--click-shift-x)) calc(50% + var(--click-shift-y)), transparent calc(var(--tgb-reveal-radius) - 4%), #000000 var(--tgb-reveal-radius))
            mask-image: radial-gradient(circle at calc(50% + var(--click-shift-x)) calc(50% + var(--click-shift-y)), transparent calc(var(--tgb-reveal-radius) - 4%), #000000 var(--tgb-reveal-radius))
            animation: 500ms cubic-bezier(0.3333, 0, 0.6667, 0.3333) tgb-spoiler-circle-cut forwards

        .tgb-spoiler-dots
            transform: scale(1.2)

.tgb-spoiler-canvas
    display: block
    width: 100%
    height: 100%
    object-fit: cover
    background-color: #76726b
    filter: brightness(0.9)

.tgb-spoiler-blur-fallback
    position: absolute
    inset: 0
    width: 100%
    height: 100%
    object-fit: cover
    filter: blur(22px) brightness(0.9)
    transform: scale(1.18)
    pointer-events: none

.tgb-spoiler-particles
    position: absolute
    inset: 0
    width: 100%
    height: 100%
    pointer-events: none

.tgb-spoiler-dots
    --x-direction: var(--background-size)
    --y-direction: 0px
    --background-size: 160px
    position: absolute
    inset: 0
    width: 100%
    height: 100%
    transform-origin: calc(50% + var(--click-shift-x)) calc(50% + var(--click-shift-y))
    background-image: $turbulence-svg
    background-size: var(--background-size) var(--background-size)
    transition: transform 500ms ease-in
    animation: 18s linear infinite tgb-spoiler-dots-move
    pointer-events: none

    &::before,
    &::after
        content: ""
        position: absolute
        inset: 0
        width: 100%
        height: 100%
        background-image: $turbulence-svg
        background-size: var(--background-size) var(--background-size)

    &::before
        --x-direction: 0px
        --y-direction: var(--background-size)
        background-position: 0 calc(var(--background-size) / 2)
        animation: 19s linear -7s infinite tgb-spoiler-dots-move, 2s linear -0.8s infinite tgb-spoiler-dots-breath

    &::after
        --x-direction: calc(-1 * var(--background-size))
        --y-direction: calc(-1 * var(--background-size))
        background-position: calc(var(--background-size) / -2) calc(var(--background-size) / -2)
        animation: 20s linear -14s infinite tgb-spoiler-dots-move, 2s linear -1.5s infinite tgb-spoiler-dots-breath

@media (prefers-reduced-motion: reduce)
    .tgb-spoiler-dots,
    .tgb-spoiler-dots::before,
    .tgb-spoiler-dots::after
        animation: none !important
</style>
