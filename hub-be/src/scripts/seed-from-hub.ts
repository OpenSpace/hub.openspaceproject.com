import { Payload } from 'payload'
import { randomBytes } from 'crypto'
import path from 'path'
import {
  bundleMimeTypes,
  findAssetEntryPath,
  listZipContents,
  readZipEntries,
} from '@/collections/AssetBundles'
import type { Item, Tag } from '@/payload-types'
import { usernameKey } from '@/validation/textFields'

// Copies a sample of published items from a running hub (by default the live one) into this
// database, for local development. It only reads the hub's public API, so it needs no login.
// Each item comes with its image and its current file; older versions are not copied.
// Authors become placeholder users (<username>@placeholder.invalid) with a random password.
// Re-running skips items that already exist (same title and author).

const HUB_URL = (process.env.HUB_URL || 'https://hub.openspaceproject.com').replace(/\/+$/, '')

interface RemoteFile {
  url?: string | null
  filename?: string | null
  mimeType?: string | null
  filesize?: number | null
  alt?: string | null
  entryPath?: string | null
}

interface RemoteItem {
  id: string
  title: string
  description: string
  type: Item['type']
  license?: string | null
  openspaceVersion: string
  createdAt: string
  author?: {
    name?: string
    username?: string
    link?: string | null
    institution?: string | null
  } | null
  image?: RemoteFile | null
  assetBundle?: RemoteFile | null
  tags?: { name: string; type: Tag['type'] }[]
  currentVersion?: { version?: string } | null
}

export interface HubSeedReport {
  itemsCreated: string[]
  itemsSkipped: string[]
  itemsFailed: string[]
  usersCreated: string[]
  tagsCreated: string[]
  bytesDownloaded: number
}

const userAgent = { 'User-Agent': 'openspace-hub-dev-seed' }

const fetchJson = async <T>(url: string): Promise<T> => {
  const response = await fetch(url, { headers: userAgent })
  if (!response.ok) {
    throw new Error(`${url}: HTTP ${response.status}`)
  }
  return response.json() as Promise<T>
}

const download = async (url: string) => {
  const response = await fetch(new URL(url, HUB_URL), { headers: userAgent })
  if (!response.ok) {
    throw new Error(`${url}: HTTP ${response.status}`)
  }
  return Buffer.from(await response.arrayBuffer())
}

// The smallest item of every type first, so each type shows up, then the smallest of the rest
export const pickItems = (items: RemoteItem[], count: number) => {
  const size = (item: RemoteItem) => (item.assetBundle?.filesize ?? 0) + (item.image?.filesize ?? 0)
  const bySize = [...items].filter((item) => item.assetBundle?.url).sort((a, b) => size(a) - size(b))
  const picked = new Map<string, RemoteItem>()
  for (const item of bySize) {
    if (picked.size < count && ![...picked.values()].some((p) => p.type === item.type)) {
      picked.set(item.id, item)
    }
  }
  for (const item of bySize) {
    if (picked.size < count) {
      picked.set(item.id, item)
    }
  }
  return [...picked.values()]
}

const seedFromHub = async (payload: Payload, count: number): Promise<HubSeedReport> => {
  const report: HubSeedReport = {
    itemsCreated: [],
    itemsSkipped: [],
    itemsFailed: [],
    usersCreated: [],
    tagsCreated: [],
    bytesDownloaded: 0,
  }

  const { docs } = await fetchJson<{ docs: RemoteItem[] }>(
    `${HUB_URL}/api/items?pagination=false&depth=1&where[state][equals]=published`,
  )
  const items = pickItems(docs, count)
  console.log(`${HUB_URL} has ${docs.length} items; copying ${items.length}`)

  // Authors by username (ignoring case, like the uniqueness rule), so re-runs reuse them
  const userIds = new Map<string, string>()
  const authorId = async (author: NonNullable<RemoteItem['author']>) => {
    const username = author.username || 'hub-author'
    const key = usernameKey(username)
    if (!userIds.has(key)) {
      const existing = await payload.find({
        collection: 'users',
        where: { usernameLower: { equals: key } },
        depth: 0,
        limit: 1,
      })
      let userId = existing.docs[0]?.id
      if (!userId) {
        const user = await payload.create({
          collection: 'users',
          data: {
            name: author.name || username,
            email: `${key}@placeholder.invalid`,
            username,
            link: author.link || '',
            institution: author.institution || 'OpenSpace',
            role: ['user'],
            // Nobody logs in as these users; a known password would let anyone do so
            password: randomBytes(32).toString('hex'),
          },
        })
        userId = user.id
        report.usersCreated.push(username)
      }
      userIds.set(key, userId)
    }
    return userIds.get(key)!
  }

  // Tags by type and name, created when this database doesn't have them yet
  const tagIds = new Map(
    (await payload.find({ collection: 'tags', pagination: false, depth: 0 })).docs.map((tag) => [
      `${tag.type}:${tag.name}`,
      tag.id,
    ]),
  )
  const tagId = async ({ type, name }: { type: Tag['type']; name: string }) => {
    const key = `${type}:${name}`
    if (!tagIds.has(key)) {
      const tag = await payload.create({ collection: 'tags', data: { type, name } })
      tagIds.set(key, tag.id)
      report.tagsCreated.push(key)
    }
    return tagIds.get(key)!
  }

  for (const remote of items) {
    const label = `${remote.title} (${remote.type})`
    try {
      const ownerId = await authorId(remote.author ?? {})
      const existing = await payload.find({
        collection: 'items',
        where: { title: { equals: remote.title }, author: { equals: ownerId } },
        depth: 0,
        limit: 1,
      })
      if (existing.docs[0]) {
        report.itemsSkipped.push(label)
        continue
      }

      let imageId: string | undefined
      if (remote.image?.url) {
        const buffer = await download(remote.image.url)
        report.bytesDownloaded += buffer.length
        imageId = (
          await payload.create({
            collection: 'media',
            data: { alt: remote.image.alt || remote.title, prefix: ownerId },
            file: {
              data: buffer,
              mimetype: remote.image.mimeType || 'image/png',
              name: remote.image.filename || path.basename(remote.image.url),
              size: buffer.length,
            },
          })
        ).id
      }

      // Like /validate-and-upload: the zip's file list, and the asset's entry path
      const bundle = remote.assetBundle!
      const buffer = await download(bundle.url!)
      report.bytesDownloaded += buffer.length
      const fileName = bundle.filename || path.basename(bundle.url!)
      const extension = path.extname(fileName).toLowerCase()
      let contents
      let entryPath = bundle.entryPath || undefined
      if (extension === '.zip') {
        const zipEntries = readZipEntries(new Uint8Array(buffer))
        contents = listZipContents(zipEntries)
        if (remote.type === 'asset' && !entryPath) {
          entryPath = findAssetEntryPath(zipEntries, path.basename(fileName, '.zip'))
        }
      }
      const bundleId = (
        await payload.create({
          collection: 'asset-bundles',
          data: { title: remote.title, type: remote.type, entryPath, contents, prefix: ownerId },
          file: {
            data: buffer,
            mimetype: bundle.mimeType || bundleMimeTypes[extension] || 'application/octet-stream',
            name: fileName,
            size: buffer.length,
          },
        })
      ).id

      const tags = await Promise.all((remote.tags ?? []).map(tagId))
      const item = await payload.create({
        collection: 'items',
        data: {
          title: remote.title,
          type: remote.type,
          description: remote.description,
          image: imageId,
          author: ownerId,
          license: remote.license || undefined,
          openspaceVersion: remote.openspaceVersion,
          assetBundle: bundleId,
          state: 'published',
          tags,
          createdAt: remote.createdAt,
        },
      })

      // Scripts have no user, so the item's own hook doesn't make its first version
      const version = await payload.create({
        collection: 'versions',
        data: {
          item: item.id,
          version: remote.currentVersion?.version || '1',
          createdAt: remote.createdAt,
          createdBy: ownerId,
          snapshot: {
            title: remote.title,
            description: remote.description,
            type: remote.type,
            license: remote.license || undefined,
            openspaceVersion: remote.openspaceVersion,
            image: imageId,
            assetBundle: bundleId,
          },
          changedFields: [],
        },
      })
      await payload.update({
        collection: 'items',
        id: item.id,
        data: { currentVersion: version.id, archives: [] },
        context: { skipItemHooks: true },
      })
      report.itemsCreated.push(label)
      console.log(`  + ${label}`)
    } catch (error) {
      report.itemsFailed.push(`${label}: ${(error as Error).message}`)
      console.log(`  ! ${label}: ${(error as Error).message}`)
    }
  }

  return report
}

export default seedFromHub
