import sharp from 'sharp'
const mark = (pad) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="#0C0C0B"/><g transform="translate(256 256) scale(${pad}) translate(-256 -256)"><path d="M112 144h74l70 190 70-190h74L290 400h-68z" fill="#F4F2EC"/><rect x="368" y="96" width="48" height="48" fill="#FF4A1C"/></g></svg>`
const out = [['icon-192.png', 192, 1], ['icon-512.png', 512, 1], ['icon-maskable-512.png', 512, 0.72], ['apple-touch-icon.png', 180, 0.9]]
for (const [name, size, pad] of out) await sharp(Buffer.from(mark(pad))).resize(size, size).png().toFile(`public/icons/${name}`)
console.log('icons ok')
