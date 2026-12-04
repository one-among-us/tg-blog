<template>
    <video ref="vid" :src="f.url" :poster="f.thumb || undefined" preload="metadata" loop playsinline>
        <img v-if="f.thumb" :src="f.thumb" alt="">
    </video>
</template>

<script lang="ts" setup>
import Plyr from "plyr";
import 'plyr/dist/plyr.css'
import {TGFile} from "@/logic";
import {onMounted, onUnmounted, ref} from "vue";

const props = withDefaults(defineProps<{
    f: TGFile
    autoplay?: boolean
}>(), {
    autoplay: false,
})

const vid = ref<HTMLVideoElement | null>(null)
let player: Plyr | null = null

onMounted(() => {
    if (!vid.value) return
    player = new Plyr(vid.value, props.autoplay ? {autoplay: true} : undefined)
    if (props.autoplay) {
        void vid.value.play().catch(() => {})
    }
})

onUnmounted(() => {
    player?.destroy()
    player = null
})
</script>

<style lang="sass" scoped>
</style>
