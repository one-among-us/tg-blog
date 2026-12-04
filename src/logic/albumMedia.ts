import type {Image, TGFile} from '@/logic/models'

export interface AlbumMediaItem {
  kind: 'image' | 'video'
  key: string
  width: number
  height: number
  tgMsgId: number | null
  imageIndex?: number
  fileIndex?: number
  image?: Image
  file?: TGFile
}

export interface PartitionedPostMedia {
  albumItems: AlbumMediaItem[]
  remainingFiles: TGFile[]
}

function normalizeDim(val: unknown, fallback: number): number {
  return typeof val === 'number' && Number.isFinite(val) && val > 0 ? val : fallback
}

/**
 * Extract Telegram message ID from explicit `tg_msg_id` metadata or from
 * canonical media filenames such as `/9539.mp4`, `/9540.jpg`, `/9540_thumb.webp`.
 */
export function extractMediaTgMsgId(item: {
  tg_msg_id?: number | null
  url?: string | null
  thumb?: string | null
}): number | null {
  if (typeof item.tg_msg_id === 'number' && Number.isFinite(item.tg_msg_id) && item.tg_msg_id > 0) {
    return Math.trunc(item.tg_msg_id)
  }

  const candidates = [item.url, item.thumb]
  for (let i = 0; i < candidates.length; i++) {
    const raw = candidates[i]
    if (!raw) continue
    const clean = raw.split('?')[0].split('#')[0]
    const fileName = clean.split('/').pop() || ''
    const stem = fileName.replace(/\.[^.]+$/, '')
    const match = i === 0 ? /^(\d+)$/.exec(stem) : /^(\d+)(?:_thumb)?$/.exec(stem)
    if (match) {
      const parsed = Number(match[1])
      if (Number.isFinite(parsed) && parsed > 0) return parsed
    }
  }
  return null
}

/**
 * Group photos and `video_file` items together into a single Telegram-style album
 * whenever there are at least 2 visual items (or 1+ photos). A lone video with no
 * photos remains in `remainingFiles` so it renders as a standalone inline player.
 */
export function partitionPostMedia(
  images?: Image[] | null,
  files?: TGFile[] | null,
): PartitionedPostMedia {
  const imageList = images ?? []
  const fileList = files ?? []
  const videoIndices = new Set<number>()

  fileList.forEach((f, idx) => {
    if (f.media_type === 'video_file' && f.url) {
      videoIndices.add(idx)
    }
  })

  if (imageList.length === 0 && videoIndices.size <= 1) {
    return {
      albumItems: [],
      remainingFiles: fileList,
    }
  }

  const items: AlbumMediaItem[] = []
  imageList.forEach((img, idx) => {
    items.push({
      kind: 'image',
      key: `img:${img.url}:${idx}`,
      width: normalizeDim(img.width, 1000),
      height: normalizeDim(img.height, 1000),
      tgMsgId: extractMediaTgMsgId(img),
      imageIndex: idx,
      image: img,
    })
  })

  fileList.forEach((f, idx) => {
    if (!videoIndices.has(idx)) return
    items.push({
      kind: 'video',
      key: `vid:${f.url}:${idx}`,
      width: normalizeDim(f.width, 1280),
      height: normalizeDim(f.height, 720),
      tgMsgId: extractMediaTgMsgId(f),
      fileIndex: idx,
      file: f,
    })
  })

  // Restore exact Telegram message order when every album item carries a message ID
  // (e.g. a video sent before a photo in the same media group).
  if (items.length >= 2 && items.every(item => item.tgMsgId !== null)) {
    items.sort((a, b) => (a.tgMsgId as number) - (b.tgMsgId as number))
  }

  const remainingFiles = fileList.filter((_, idx) => !videoIndices.has(idx))
  return {
    albumItems: items,
    remainingFiles,
  }
}

export function formatVideoDuration(duration?: number | null): string {
  if (typeof duration !== 'number' || !Number.isFinite(duration) || duration < 0) {
    return ''
  }
  const total = Math.floor(duration)
  const hours = Math.floor(total / 3600)
  const mins = Math.floor((total % 3600) / 60)
  const secs = total % 60
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
  }
  return `${mins}:${String(secs).padStart(2, '0')}`
}
