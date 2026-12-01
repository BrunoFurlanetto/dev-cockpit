/* eslint-disable */
// Gera build/icon.ico (16–256 px) e build/icon.png (512 px) a partir do logo em SVG.
// Roda no próprio Electron (renderiza o SVG offscreen), sem dependências extras:
//   npm run icon
const { app, BrowserWindow, nativeImage } = require('electron')
const fs = require('fs')
const path = require('path')

const ACCENT = '#5EE1F0'
const BG = '#090D12'
const SIZE = 512

// Quadrado de borda fina com o prompt ">_" (mesmo desenho do logo da barra).
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 64 64">
  <rect x="3" y="3" width="58" height="58" rx="14" fill="${BG}" stroke="${ACCENT}" stroke-width="3.2"/>
  <g transform="translate(14 14) scale(1.5)" fill="none" stroke="${ACCENT}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
    <path d="M5 7l5 5-5 5M13 17h6"/>
  </g>
</svg>`

const html = `<!doctype html><html><body style="margin:0;background:transparent;overflow:hidden">
${svg}</body></html>`

/** ICO com imagens PNG embutidas (suportado desde o Windows Vista). */
function buildIco(pngs) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(pngs.length, 4)
  const entries = []
  let offset = 6 + 16 * pngs.length
  for (const { size, data } of pngs) {
    const e = Buffer.alloc(16)
    e.writeUInt8(size >= 256 ? 0 : size, 0)
    e.writeUInt8(size >= 256 ? 0 : size, 1)
    e.writeUInt8(0, 2)
    e.writeUInt8(0, 3)
    e.writeUInt16LE(1, 4)
    e.writeUInt16LE(32, 6)
    e.writeUInt32LE(data.length, 8)
    e.writeUInt32LE(offset, 12)
    offset += data.length
    entries.push(e)
  }
  return Buffer.concat([header, ...entries, ...pngs.map((p) => p.data)])
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: SIZE,
    height: SIZE,
    show: false,
    frame: false,
    transparent: true,
    useContentSize: true,
    webPreferences: { offscreen: true }
  })
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
  await new Promise((r) => setTimeout(r, 300))
  const image = await win.webContents.capturePage({ x: 0, y: 0, width: SIZE, height: SIZE })
  const base = nativeImage.createFromBuffer(image.toPNG())
  const outDir = path.join(__dirname, '..', 'build')
  fs.mkdirSync(outDir, { recursive: true })
  fs.writeFileSync(path.join(outDir, 'icon.png'), base.resize({ width: 512, height: 512, quality: 'best' }).toPNG())
  const sizes = [16, 24, 32, 48, 64, 128, 256]
  const pngs = sizes.map((size) => ({ size, data: base.resize({ width: size, height: size, quality: 'best' }).toPNG() }))
  fs.writeFileSync(path.join(outDir, 'icon.ico'), buildIco(pngs))
  console.log('ícones gerados em', outDir)
  app.quit()
})
