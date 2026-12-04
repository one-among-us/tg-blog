<template>
    <div v-if="albumItems.length"
         class="images"
         :class="{'has-head': hasHead, bleed, compact}"
         :style="containerStyle">
        <div class="image_container"
             v-for="(item, i) in albumItems"
             :key="item.key"
             :style="getItemStyle(i)">
            <template v-if="item.kind === 'image' && item.image">
                <picture :class="{'tgb-spoiler-hidden': isItemSpoilerActive(item)}">
                    <source v-if="getThumbJxlSrc(item.image)" :srcset="getThumbJxlSrc(item.image)" type="image/jxl">
                    <img :src="item.image.thumb || item.image.url" alt="image"
                         class="clickable"
                         @click.stop="clickAlbumItem(item, i)"
                         style="inset: 0">
                </picture>
                <MediaSpoiler v-if="itemHadSpoiler(item)"
                              :visible="isItemSpoilerActive(item)"
                              :thumb-src="item.image.thumb || item.image.url"
                              :width="item.width"
                              :height="item.height"
                              @reveal="revealItemSpoiler(item)" />
            </template>
            <div v-else-if="item.kind === 'video' && item.file"
                 class="tgb-album-video clickable"
                 @click.stop="clickAlbumItem(item, i)">
                <img v-if="item.file.thumb"
                     :src="item.file.thumb"
                     alt="video"
                     class="tgb-album-video-media"
                     :class="{'tgb-spoiler-hidden': isItemSpoilerActive(item)}" />
                <video v-else
                       :src="item.file.url"
                       preload="metadata"
                       muted
                       playsinline
                       class="tgb-album-video-media"
                       :class="{'tgb-spoiler-hidden': isItemSpoilerActive(item)}" />
                <span v-if="item.file.duration != null"
                      class="tgb-album-duration"
                      :class="{'tgb-spoiler-hidden': isItemSpoilerActive(item)}">
                    {{ formatVideoDuration(item.file.duration) }}
                </span>
                <span class="tgb-album-play-btn"
                      :class="{'tgb-spoiler-hidden': isItemSpoilerActive(item)}"
                      aria-hidden="true">
                    <i-fas-play />
                </span>
                <MediaSpoiler v-if="itemHadSpoiler(item)"
                              :visible="isItemSpoilerActive(item)"
                              :thumb-src="item.file.thumb"
                              :width="item.width"
                              :height="item.height"
                              @reveal="revealItemSpoiler(item)" />
            </div>
        </div>
    </div>
    <div v-if="remainingFiles.length"
         class="files"
         :class="{'has-images': albumItems.length > 0, bleed, compact}">
        <FileView v-for="(f, i) in remainingFiles" :key="`${f.url}-${i}`" :f="applyPostSpoilerFallback(f)"
                  :has-head="i > 0 || hasHead || albumItems.length > 0"
                  :interactive="interactive"
                  :poll-state="f.media_type === 'poll' ? pollState : null"
                  :poll-voting="pollVoting"
                  @play-file="file => emit('play-file', file)"
                  @vote-poll="(pollId, indices) => emit('vote-poll', pollId, indices)" />
    </div>
</template>

<script lang="ts" setup>
import FileView from '@/views/FileView.vue'
import MediaSpoiler from '@/views/MediaSpoiler.vue'
import {AlbumMediaItem, formatVideoDuration, Image, MergedPoll, partitionPostMedia, TGFile} from '@/logic'
import {calculateAlbumLayout} from '@/logic/webz/calculateAlbumLayout'
import {computed, ref, StyleValue, watch} from 'vue'

const props = withDefaults(defineProps<{
    images?: Image[]
    files?: TGFile[]
    hasHead?: boolean
    postSpoiler?: boolean
    interactive?: boolean
    pollState?: MergedPoll | null
    pollVoting?: boolean
    maxWidth?: number
    maxHeight?: number
    scale?: number
    bleed?: boolean
    compact?: boolean
}>(), {
    images: () => [],
    files: () => [],
    hasHead: false,
    postSpoiler: false,
    interactive: false,
    pollState: null,
    pollVoting: false,
    maxWidth: 450,
    maxHeight: 450,
    scale: 1,
    bleed: true,
    compact: false,
})

const emit = defineEmits<{
    (e: 'click-img', idx: number): void
    (e: 'click-media', idx: number): void
    (e: 'play-file', file: TGFile): void
    (e: 'vote-poll', pollId: string, optionIndices: number[]): void
}>()

const partitioned = computed(() => partitionPostMedia(props.images, props.files))
const albumItems = computed(() => partitioned.value.albumItems)
const remainingFiles = computed(() => partitioned.value.remainingFiles)

const anyExplicitSpoiler = computed(() =>
    (props.images ?? []).some(img => !!img.spoiler) ||
    (props.files ?? []).some(f => !!f.spoiler)
)

function rawItemSpoiler(item: AlbumMediaItem): boolean {
    const explicit = item.kind === 'image' ? !!item.image?.spoiler : !!item.file?.spoiler
    if (explicit) return true
    return Boolean(props.postSpoiler && !anyExplicitSpoiler.value)
}

function applyPostSpoilerFallback(f: TGFile): TGFile {
    if (!props.postSpoiler || anyExplicitSpoiler.value || f.spoiler) return f
    if (f.media_type === 'video_file' || f.media_type === 'animation') {
        return {...f, spoiler: true}
    }
    return f
}

const hadSpoilerKeys = ref<Set<string>>(new Set())
const revealedSpoilerKeys = ref<Set<string>>(new Set())

watch(albumItems, (items) => {
    const nextHad = new Set(hadSpoilerKeys.value)
    for (const item of items) {
        if (rawItemSpoiler(item)) {
            nextHad.add(item.key)
        }
    }
    hadSpoilerKeys.value = nextHad
}, {immediate: true})

const dims = computed(() =>
    albumItems.value.length
        ? calculateAlbumLayout(albumItems.value, props.maxWidth, props.maxHeight, props.bleed)
        : null
)

const layoutBox = computed(() => {
    if (!dims.value) return null
    const dm = dims.value.containerStyle
    const width = dm.width || Math.max(0, ...dims.value.layout.map(l => l.dimensions.x + l.dimensions.width))
    const height = dm.height || Math.max(0, ...dims.value.layout.map(l => l.dimensions.y + l.dimensions.height))
    return {width, height}
})

const containerStyle = computed((): StyleValue => {
    if (!layoutBox.value) return {}
    const {width, height} = layoutBox.value
    if (props.bleed) {
        return width > 0 && height > 0 ? {aspectRatio: `${width} / ${height}`} : {}
    }
    const ss = props.scale
    return {width: width * ss + 'px', height: height * ss + 'px'}
})

function getItemStyle(i: number): StyleValue {
    if (!dims.value?.layout[i] || !layoutBox.value) return {}
    const dm = dims.value.layout[i].dimensions
    if (props.bleed && layoutBox.value.width > 0 && layoutBox.value.height > 0) {
        const cw = layoutBox.value.width
        const ch = layoutBox.value.height
        return {
            left: `${(dm.x / cw) * 100}%`,
            top: `${(dm.y / ch) * 100}%`,
            width: `${(dm.width / cw) * 100}%`,
            height: `${(dm.height / ch) * 100}%`,
        }
    }
    const ss = props.scale
    return {
        left: dm.x * ss + 'px',
        top: dm.y * ss + 'px',
        width: dm.width * ss + 'px',
        height: dm.height * ss + 'px',
    }
}

function getThumbJxlSrc(img: Image): string | undefined {
    if (img.thumb_jxl_url) return img.thumb_jxl_url
    if (!img.thumb && img.jxl_url) return img.jxl_url
    return undefined
}

function itemHadSpoiler(item: AlbumMediaItem): boolean {
    return rawItemSpoiler(item) || hadSpoilerKeys.value.has(item.key)
}

function isItemSpoilerActive(item: AlbumMediaItem): boolean {
    return rawItemSpoiler(item) && !revealedSpoilerKeys.value.has(item.key)
}

function revealItemSpoiler(item: AlbumMediaItem) {
    const next = new Set(revealedSpoilerKeys.value)
    next.add(item.key)
    revealedSpoilerKeys.value = next
    if (item.kind === 'image' && item.image) {
        item.image.spoiler = false
    } else if (item.kind === 'video' && item.file) {
        item.file.spoiler = false
    }
}

function clickAlbumItem(item: AlbumMediaItem, i: number) {
    if (isItemSpoilerActive(item)) {
        revealItemSpoiler(item)
        return
    }
    emit('click-media', i)
    if (item.kind === 'image' && item.imageIndex !== undefined) {
        emit('click-img', item.imageIndex)
    }
}
</script>

<style lang="sass" scoped>
.images
    display: block
    position: relative

    .image_container
        overflow: hidden
        position: absolute
        background: rgba(0, 0, 0, 0.08)

    picture
        display: block
        width: 100%
        height: 100%

    img
        width: 100%
        height: 100%
        object-fit: cover

    .tgb-spoiler-hidden
        visibility: hidden

    .tgb-album-video
        position: relative
        width: 100%
        height: 100%
        background: #000

    .tgb-album-video-media
        width: 100%
        height: 100%
        object-fit: cover
        display: block

    .tgb-album-duration
        position: absolute
        top: 6px
        left: 6px
        z-index: 2
        padding: 1px 6px
        border-radius: 6px
        background: rgba(0, 0, 0, 0.45)
        color: #fff
        font-size: 0.75rem
        font-weight: 500
        line-height: 1.35
        font-variant-numeric: tabular-nums
        pointer-events: none

    .tgb-album-play-btn
        position: absolute
        top: 50%
        left: 50%
        transform: translate(-50%, -50%)
        z-index: 2
        display: flex
        align-items: center
        justify-content: center
        width: 3.125rem
        height: 3.125rem
        border-radius: 50%
        background: rgba(0, 0, 0, 0.45)
        color: #fff
        font-size: 1.25rem
        pointer-events: none
        transition: background-color 0.15s ease

        svg
            margin-left: 2px

    .tgb-album-video:hover .tgb-album-play-btn
        background: rgba(0, 0, 0, 0.62)

    &.compact
        .tgb-album-play-btn
            width: 2.35rem
            height: 2.35rem
            font-size: 0.95rem

        .tgb-album-duration
            top: 4px
            left: 4px
            padding: 0 5px
            font-size: 0.68rem

    &.bleed
        margin: -12px -20px 10px

        &.has-head
            margin: 0 -20px 10px

    &:not(.bleed)
        margin: 0
        max-width: 100%
        border-radius: 10px
        overflow: hidden

.files
    &.bleed
        margin-left: -20px
        margin-right: -20px

        > * + *
            margin-top: 10px

    &:not(.bleed)
        display: flex
        flex-direction: column
        gap: 6px

    &.has-images:not(.bleed)
        margin-top: 6px

    &.compact
        :deep(.file), :deep(.sticker), :deep(.web-page)
            margin-left: 0
            margin-right: 0

        :deep(.no-head)
            margin-top: 0

        :deep(.video)
            margin: 0
            border-radius: 10px
            overflow: hidden

        :deep(.location)
            margin: 0
            border-radius: 10px
            overflow: hidden

        :deep(.location .map)
            height: 220px

        :deep(.sticker > *)
            width: 140px
            min-height: 140px

        :deep(#Poll)
            margin: 0
            border-radius: 10px
</style>
