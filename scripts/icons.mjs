import sharp from 'sharp'
const mark = (pad) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="#0C0C0B"/><g transform="translate(256 256) scale(${pad}) translate(-256 -256)"><rect x="208" y="120" width="96" height="96" fill="#FF4A1C"/><path d="M208 296h96v70c0 50-34 84-96 90v-40c26-6 40-20 42-40h-42z" fill="#FF4A1C"/></g></svg>`
const out = [['icon-192.png', 192, 1], ['icon-512.png', 512, 1], ['icon-maskable-512.png', 512, 0.72], ['apple-touch-icon.png', 180, 0.9]]
for (const [name, size, pad] of out) await sharp(Buffer.from(mark(pad))).resize(size, size).png().toFile(`public/icons/${name}`)
console.log('icons ok')
