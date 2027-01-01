import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fingerprintExtensionRecordSchema, type FingerprintExtensionRecord } from '@solipaw/api'
import { chromeExtensionId, type ExtensionServerPort, type ExtensionUpload } from '../browsers/extension-store'
import type { LocalRecords } from './records'

/** Preserve the package outside ExtensionStore's disposable unpacked cache. */
export class LocalExtensions implements ExtensionServerPort {
  constructor(private readonly db: LocalRecords, private readonly directory: string) {}
  async get(ids: string[]) { return ids.flatMap(id => this.db.extensions.get(id) ?? []) }
  usage() {
    return this.db.profiles.all().sort((a, b) => a.serial - b.serial)
      .flatMap(({ profile, serial }) => (profile.extensions ?? []).map(extension => ({
        fingerprintId: profile.id, serial, name: profile.name, extensionId: extension.id,
      })))
  }
  async list() {
    const usage = this.usage()
    return this.db.extensions.all().sort((a, b) => b.createdAt - a.createdAt).map(item => ({
      ...item, configs: usage.filter(entry => entry.extensionId === item.id).length,
    }))
  }
  private file(record: FingerprintExtensionRecord) {
    return path.join(this.directory, fingerprintExtensionRecordSchema.parse(record).sha256 + '.bin')
  }
  async upload({ content, ...meta }: ExtensionUpload) {
    const record = fingerprintExtensionRecordSchema.parse({
      ...meta, size: content.byteLength, createdAt: Date.now(), chromeId: chromeExtensionId(meta.key),
    })
    await mkdir(this.directory, { recursive: true })
    const tmp = path.join(this.directory, randomUUID() + '.tmp')
    try {
      await writeFile(tmp, content, { mode: 0o600 })
      await rename(tmp, this.file(record))
    } finally {
      await rm(tmp, { force: true })
    }
    this.db.extensions.put(record.id, record)
    return record
  }
  async download(id: string) {
    const record = this.db.extensions.require(id)
    const bytes = await readFile(this.file(record))
    if (createHash('sha256').update(bytes).digest('hex') !== record.sha256) throw new Error('本地扩展数据损坏，请重新导入')
    return bytes
  }
  async remove(ids: string[]) {
    if (this.usage().some(row => ids.includes(row.extensionId))) throw new Error('还有配置在使用这些扩展，请先卸载')
    const removed = this.db.write(() => ids.flatMap(id => {
      const record = this.db.extensions.get(id)
      if (!record) return []
      this.db.extensions.remove(id)
      return [record]
    }))
    await Promise.all(removed.map(item => rm(this.file(item), { force: true })))
  }
}
