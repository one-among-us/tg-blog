<template>
    <div id="ImageViewer" v-if="img">
        <div class="img-container">
            <div v-if="img.mediaType === 'video'" class="viewer-video-wrap">
                <VideoPlayer :key="img.url" :f="viewerVideoFile" :autoplay="true" />
            </div>
            <picture v-else>
                <source v-if="img.jxlUrl" :srcset="img.jxlUrl" type="image/jxl">
                <img :src="img.url" alt="Photo" class="undraggable" :style="imgStyle">
            </picture>
        </div>
        <div class="top">
            <span class="f-grow1"></span>
            <i-ep-close class="icn close clickable" @click="close"/>
        </div>
        <div class="bottom">
            <div class="left unselectable">
                <div class="index">{{msg.photoIndex(index + 1, imgs.length)}}</div>
                <div class="detail">
                    <span class="date" v-if="img.date">{{img.date}}</span>
                </div>
            </div>
            <div class="right">
                <i-ep-download class="icn download clickable" :title="downloadTitle" :aria-label="downloadTitle" @click="download"/>
            </div>
            <div class="description unselectable">
                <div class="text" v-if="img.text">
                    <div v-html="textHtml"></div>
                </div>
            </div>
        </div>
        <div class="arrows">
            <i-ep-arrow-left class="icn left clickable" v-if="hasPrev" @click="updateIndex(-1)"/>
            <i-ep-arrow-right class="icn right clickable" v-if="hasNext" @click="updateIndex(1)"/>
        </div>
    </div>
</template>

<script lang="ts" setup>
import * as KeyCode from 'keycode-js';
import {TGFile} from "@/logic/models";
import {sizeFmt} from "@/logic/formatter";
import {useTgbMessages} from "@/logic/messages";
import {downloadMediaFile} from "@/logic/url";
import {computed, defineAsyncComponent, onMounted, onUnmounted, ref} from "vue";

const VideoPlayer = defineAsyncComponent(() => import("./VideoPlayer.vue"));

const msg = useTgbMessages()

export interface ViewedImage
{
    url: string
    mediaType?: 'image' | 'video'
    thumb?: string
    mimeType?: string
    jxlUrl?: string
    text?: string
    date?: string
    fileName?: string
    originalUrl?: string
    originalSize?: number
    originalName?: string
}

export interface TrackedImage extends ViewedImage
{
    postIndex: number
}

const props = defineProps<{
    imgs: ViewedImage[]
    index: number
}>()
const imgs = computed(() => props.imgs)
const index = computed(() => props.index)

const emit = defineEmits<{
    (e: "close"): void
    (e: "update:index", value: number): void
}>()

const ctrlDown = ref(false)
const zoom = ref(1)

const img = computed(() => {
    if (imgs.value) return imgs.value[index.value]
    return undefined
})
const isOpen = computed(() => !!img.value)
const viewerVideoFile = computed((): TGFile => ({
    url: img.value?.url ?? '',
    thumb: img.value?.thumb,
    mime_type: img.value?.mimeType || 'video/mp4',
    media_type: 'video_file',
    original_name: img.value?.fileName,
}))
const hasPrev = computed(() => index.value > 0)
const hasNext = computed(() => index.value + 1 < imgs.value.length)
const textHtml = computed(() => img.value?.text)

const downloadTitle = computed(() => {
    if (!img.value?.originalUrl) return undefined
    if (img.value.originalSize) {
        return msg.downloadOriginalWithSize(sizeFmt(img.value.originalSize))
    }
    return msg.downloadOriginal
})

async function download() {
    if (!img.value) return
    const targetUrl = img.value.originalUrl || img.value.url
    const fallbackName = targetUrl.split("/").slice(-1)[0].split("?")[0]
    const fileName = img.value.originalUrl
        ? (img.value.originalName ?? img.value.fileName ?? fallbackName)
        : (img.value.fileName ?? fallbackName)
    await downloadMediaFile(targetUrl, fileName)
}

function close() {
    emit("close")
    rawUpdateIndex(-1)
}

function updateIndex(offset: number)
{
    const ni = index.value + offset
    if (ni < 0 || ni >= imgs.value.length) return
    zoom.value = 1
    rawUpdateIndex(ni)
}

function rawUpdateIndex(index: number) {
    emit("update:index", index)
}

function keydown(e: KeyboardEvent)
{
    if (!isOpen.value) return
    if (e.code === KeyCode.CODE_ESCAPE) return close()
    if (e.code === KeyCode.CODE_LEFT) return updateIndex(-1)
    if (e.code === KeyCode.CODE_RIGHT) return updateIndex(1)
    if (e.key == KeyCode.VALUE_CONTROL || e.key === KeyCode.VALUE_META) return ctrlDown.value = true
}

function keyup(e: KeyboardEvent)
{
    if (e.key == KeyCode.VALUE_CONTROL || e.key === KeyCode.VALUE_META) return ctrlDown.value = false
}

function wheel(e: WheelEvent)
{
    if (!isOpen.value) return

    // Prevent page scroll
    e.preventDefault()

    // Get scroll direction
    const dir = Math.sign(e.deltaY)

    // Regular scroll: switch photos, Ctrl scroll: zoom
    if (!ctrlDown.value) updateIndex(dir)
    else zoom.value = Math.min(Math.max(zoom.value *= 1 + (dir * -0.1), 0.1), 5.0)
}

const imgStyle = computed(() =>
{
    return {transform: `scale(${zoom.value.toFixed(2)})`}
})

onMounted(() =>
{
    document.addEventListener('keydown', keydown)
    document.addEventListener('keyup', keyup)
    document.addEventListener("wheel", wheel, {passive: false})
})

onUnmounted(() =>
{
    document.removeEventListener('keydown', keydown)
    document.removeEventListener('keyup', keyup)
    document.removeEventListener("wheel", wheel)
})
</script>

<style lang="sass" scoped>
#ImageViewer
    // Absolute positioning
    position: fixed
    z-index: 1000000
    inset: 0
    background: rgba(0, 0, 0, 0.8)
    backdrop-filter: blur(2px)

.img-container
    position: absolute
    inset: 0

    display: flex
    align-items: center
    justify-content: center

    picture
        display: flex
        align-items: center
        justify-content: center
        width: 100%
        height: 100%

    img
        max-width: 100%
        max-height: 100%

    .viewer-video-wrap
        display: flex
        align-items: center
        justify-content: center
        max-width: min(92vw, 1100px)
        max-height: calc(100vh - 140px)
        z-index: 1000001

        :deep(.plyr)
            max-width: min(92vw, 1100px)
            max-height: calc(100vh - 140px)
            border-radius: 8px
            overflow: hidden

        :deep(video)
            max-width: min(92vw, 1100px)
            max-height: calc(100vh - 140px)
            width: auto
            height: auto

.icn
    font-size: 2em
    filter: drop-shadow(0px 2px 2px rgba(0, 0, 0, 0.4))

.top, .bottom, .arrows
    color: white
    opacity: 0.8
    z-index: 1000002

.top
    position: absolute

.arrows
    .icn
        position: absolute
        top: calc(50% - 0.5em)
        z-index: 1000004

    .left
        left: 10px

    .right
        right: 10px

.top
    position: absolute
    inset: 10px 10px auto 10px
    display: flex

.bottom
    position: absolute
    inset: auto 10px 10px 10px
    display: flex

    .clickable
        z-index: 1000008

    .left, .right
        // Align contents inside info box to the bottom
        display: flex
        flex-direction: column
        justify-content: end

    .left, .right
        flex-grow: 1
        flex-shrink: 0

    .left
        // Align the info box
        text-align: left

        display: flex
        flex-direction: column
        justify-content: end

        .index
            font-weight: bold

        .detail
            display: flex
            gap: 10px

    .right
        flex-direction: row
        align-items: center
        justify-content: end
        gap: 12px

.description
    position: absolute
    inset: auto 0 0 0

    display: flex
    justify-content: center

    .text
        max-width: 800px
        // Border box
        padding: 10px
        background: rgba(0, 0, 0, 0.7)
        border-radius: 10px

        // Text
        font-size: 0.8em
        text-align: left
        white-space: pre-line

        // Limit content to 10 lines
        > div
            overflow: hidden
            text-overflow: ellipsis
            display: -webkit-box
            -webkit-line-clamp: 10
            line-clamp: 10
            -webkit-box-orient: vertical
    
// Mobile optimizations
@media only screen and (max-width: 600px)
    // Put middle text block outside
    .description
        position: absolute
        bottom: 100%
        margin-bottom: 10px
</style>

<style lang="sass">
#ImageViewer
    a
        color: unset
</style>
