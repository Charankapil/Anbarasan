import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outputDirectory = path.join(projectRoot, 'build')
const png = await sharp(path.join(projectRoot, 'public', 'app-icon.svg'))
  .resize(256, 256)
  .png()
  .toBuffer()

const header = Buffer.alloc(22)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(1, 4)
header.writeUInt16LE(0, 6)
header.writeUInt16LE(0, 8)
header.writeUInt16LE(1, 10)
header.writeUInt16LE(32, 12)
header.writeUInt32LE(png.length, 14)
header.writeUInt32LE(header.length, 18)

await mkdir(outputDirectory, { recursive: true })
await writeFile(path.join(outputDirectory, 'app-icon.ico'), Buffer.concat([header, png]))
await readFile(path.join(outputDirectory, 'app-icon.ico'))
