import { deflateSync } from 'zlib'
import { mkdirSync, writeFileSync } from 'fs'
import { dirname, resolve } from 'path'

function crc32(buf) {
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i]
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii')
  const lenBuf = Buffer.alloc(4)
  lenBuf.writeUInt32BE(data.length, 0)
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf])
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  }

  const idat = deflateSync(raw, { level: 9 })
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0))
  ])
}

function roundedRectSdf(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - (hw - r)
  const dy = Math.abs(py - cy) - (hh - r)
  const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0))
  const inside = Math.min(Math.max(dx, dy), 0)
  return outside + inside - r
}

function blendPixel(rgba, idx, r, g, b, a) {
  const srcA = Math.max(0, Math.min(1, a))
  if (srcA <= 0) return
  const dstA = rgba[idx + 3] / 255
  const outA = srcA + dstA * (1 - srcA)
  if (outA <= 0) return
  rgba[idx] = Math.round((r * srcA + rgba[idx] * dstA * (1 - srcA)) / outA)
  rgba[idx + 1] = Math.round((g * srcA + rgba[idx + 1] * dstA * (1 - srcA)) / outA)
  rgba[idx + 2] = Math.round((b * srcA + rgba[idx + 2] * dstA * (1 - srcA)) / outA)
  rgba[idx + 3] = Math.round(outA * 255)
}

function renderPureIslandIcon(size, variant = 'app') {
  const rgba = Buffer.alloc(size * size * 4)
  const cx = size / 2
  const cy = size / 2

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4
      const px = x + 0.5
      const py = y + 0.5

      if (variant === 'drag') {
        // 俐落純白圓角卡片拖曳圖示
        const outer = roundedRectSdf(px, py, cx, cy, size * 0.42, size * 0.42, size * 0.14)
        const fillAlpha = Math.max(0, Math.min(1, 0.5 - outer))
        blendPixel(rgba, idx, 255, 255, 255, fillAlpha * 0.96)
        const borderAlpha = Math.max(0, Math.min(1, 1.1 - Math.abs(outer)))
        blendPixel(rgba, idx, 15, 23, 42, borderAlpha * 0.16)

        // 中央檔案折角條紋意象
        const bar1 = roundedRectSdf(px, py, cx, cy - size * 0.08, size * 0.2, size * 0.04, size * 0.04)
        const bar2 = roundedRectSdf(px, py, cx - size * 0.04, cy + size * 0.08, size * 0.16, size * 0.04, size * 0.04)
        blendPixel(rgba, idx, 51, 65, 85, Math.max(0, Math.min(1, 0.5 - bar1)) * 0.85)
        blendPixel(rgba, idx, 100, 116, 139, Math.max(0, Math.min(1, 0.5 - bar2)) * 0.75)
        continue
      }

      // 應用程式與系統匣圖示：純白霧面圓角方塊 + 極簡靈動島膠囊
      const pad = variant === 'tray' ? 0.45 : 0.43
      const radius = variant === 'tray' ? size * 0.18 : size * 0.22
      const bgDist = roundedRectSdf(px, py, cx, cy, size * pad, size * pad, radius)
      const bgAlpha = Math.max(0, Math.min(1, 0.5 - bgDist))

      // 細膩白灰頂部微漸層
      const grad = py / size
      const r = Math.round(255 - grad * 10)
      const g = Math.round(255 - grad * 8)
      const b = Math.round(255 - grad * 4)
      blendPixel(rgba, idx, r, g, b, bgAlpha)

      // 精細外描邊
      const borderWidth = Math.max(1, size * 0.025)
      const borderAlpha = Math.max(0, Math.min(1, borderWidth - Math.abs(bgDist)))
      blendPixel(rgba, idx, 15, 23, 42, borderAlpha * 0.18)

      // 頂部中央深灰黑極簡膠囊
      const pillCy = cy - size * 0.06
      const pillHw = size * 0.27
      const pillHh = size * 0.11
      const pillDist = roundedRectSdf(px, py, cx, pillCy, pillHw, pillHh, pillHh)
      const pillAlpha = Math.max(0, Math.min(1, 0.5 - pillDist))
      blendPixel(rgba, idx, 15, 23, 42, pillAlpha * 0.92)

      // 膠囊內部左側柔白圓點（象徵媒體與狀態微燈）
      const dotDist = Math.hypot(px - (cx - size * 0.15), py - pillCy) - size * 0.042
      const dotAlpha = Math.max(0, Math.min(1, 0.5 - dotDist))
      blendPixel(rgba, idx, 255, 255, 255, dotAlpha * 0.95)

      // 膠囊右側三條極簡頻譜微條
      for (let i = 0; i < 3; i++) {
        const bx = cx + size * (0.04 + i * 0.065)
        const bh = size * (i === 1 ? 0.058 : 0.036)
        const barDist = roundedRectSdf(px, py, bx, pillCy, size * 0.016, bh, size * 0.016)
        const barAlpha = Math.max(0, Math.min(1, 0.5 - barDist))
        blendPixel(rgba, idx, 241, 245, 249, barAlpha * 0.92)
      }

      // 下方柔和展開光暈線
      const lineDist = roundedRectSdf(px, py, cx, cy + size * 0.18, size * 0.16, size * 0.024, size * 0.024)
      const lineAlpha = Math.max(0, Math.min(1, 0.5 - lineDist))
      blendPixel(rgba, idx, 148, 163, 184, lineAlpha * 0.55)
    }
  }

  return encodePng(size, size, rgba)
}

function savePng(relativePath, buffer) {
  const fullPath = resolve(relativePath)
  mkdirSync(dirname(fullPath), { recursive: true })
  writeFileSync(fullPath, buffer)
  console.log(`Generated ${relativePath} (${buffer.length} bytes)`)
}

savePng('resources/icon.png', renderPureIslandIcon(256, 'app'))
savePng('resources/tray-icon.png', renderPureIslandIcon(32, 'tray'))
savePng('resources/drag-icon.png', renderPureIslandIcon(48, 'drag'))
