// Migration 3: bundles uploaded before the hub checked their zip entries for zip-slip paths
// (.. or absolute entries that would extract outside the destination on import) can't be
// trusted, and bundles recorded before contents existed have no recorded list for the import
// to check at all. This reads every stored .zip bundle, checks its entries against the same
// rules the upload endpoint enforces, and records the file list on every bundle that has none
// or whose recorded list no longer matches the file on disk. After it has run, every bundle
// either has recorded contents the frontend checks before importing, or is listed below as
// unsafe and should be deleted by an admin.
//
// From the repository root, with hub-be's dependencies installed:
//   node scripts/migration/3-validate-asset-bundles.js            make the changes
//   node scripts/migration/3-validate-asset-bundles.js --dry-run  only show what would change
// The database comes from DATABASE_URI, or else hub-be/.env. The files come from UPLOADS_DIR
// (default: hub-be/uploads), the same place the hub stores them, since its working directory
// is hub-be. Running it again changes nothing.
'use strict'

const fs = require('fs')
const path = require('path')
const { createRequire } = require('module')

const hubBe = path.resolve(__dirname, '..', '..', 'hub-be')
const requireFromBackend = createRequire(path.join(hubBe, 'package.json'))
// npm installs the driver inside mongoose, out of reach of a plain require('mongodb')
const { MongoClient } = requireFromBackend('mongoose').mongo
const { unzipSync } = requireFromBackend('fflate')
requireFromBackend('dotenv').config({ path: path.join(hubBe, '.env'), quiet: true })

const uploadsRoot = path.resolve(hubBe, process.env.UPLOADS_DIR || 'uploads')

// Same checks as isUnsafeZipPath and listZipContents in hub-be/src/collections/AssetBundles.ts
const isUnsafeZipPath = (fileName) =>
  /^([a-zA-Z]:|[\\/])/.test(fileName) || fileName.split(/[\\/]/).includes('..')
const listZipContents = (zipEntries) =>
  Object.entries(zipEntries)
    .filter(([fileName]) => !fileName.endsWith('/'))
    .map(([fileName, size]) => ({ path: fileName, size }))

// Reads only the zip's directory; nothing is decompressed
const readZipEntries = (data) => {
  const entries = {}
  unzipSync(data, {
    filter: (entry) => {
      entries[entry.name] = entry.originalSize
      return false
    },
  })
  return entries
}

// A folder is a user ID or _unassigned; anything else would point outside the uploads root
const isValidFolder = (prefix) =>
  !prefix || prefix === '_unassigned' || /^[0-9a-f]{24}$/i.test(prefix)

// Shown in the terminal as JSON, so stored text can't send escape codes to it
const show = (value, max = 80) =>
  JSON.stringify(typeof value === 'string' && value.length > max ? `${value.slice(0, max)}…` : value)

// Whether the recorded contents describe exactly the files the zip holds now
const contentsMatch = (recorded, actual) => {
  if (!Array.isArray(recorded) || recorded.length !== actual.length) return false
  const sizes = new Map()
  for (const file of recorded) {
    if (!file || typeof file.path !== 'string' || typeof file.size !== 'number') return false
    sizes.set(file.path, file.size)
  }
  return actual.every((file) => sizes.get(file.path) === file.size)
}

const main = async () => {
  const args = process.argv.slice(2)
  const unknown = args.filter((arg) => arg !== '--dry-run')
  if (unknown.length) {
    console.error(`Unknown option ${unknown[0]}. Use --dry-run or nothing.`)
    process.exitCode = 1
    return
  }
  const dryRun = args.includes('--dry-run')

  const uri = process.env.DATABASE_URI
  if (!uri) {
    console.error(`DATABASE_URI is not set, neither in the environment nor in ${hubBe}/.env`)
    process.exitCode = 1
    return
  }

  const client = new MongoClient(uri)
  try {
    await client.connect()
    const bundles = await client
      .db()
      .collection('asset-bundles')
      .find({}, { projection: { filename: 1, prefix: 1, contents: 1 } })
      .toArray()

    let checked = 0
    let recorded = 0
    let reRecorded = 0
    let unsafe = 0
    let skipped = 0
    const updates = []

    for (const bundle of bundles) {
      if (!bundle.filename?.toLowerCase().endsWith('.zip')) continue
      checked++
      const label = `Bundle ${bundle._id} ${show(bundle.filename)}`

      if (!isValidFolder(bundle.prefix)) {
        skipped++
        console.log(`${label}: stored in the invalid folder ${show(bundle.prefix)}, not checked`)
        continue
      }

      let buffer
      try {
        buffer = fs.readFileSync(path.join(uploadsRoot, bundle.prefix || '', bundle.filename))
      } catch {
        skipped++
        console.log(`${label}: file missing on disk, not checked`)
        continue
      }

      let entries
      try {
        entries = readZipEntries(new Uint8Array(buffer))
      } catch {
        skipped++
        console.log(`${label}: not a readable zip, not checked`)
        continue
      }

      const badPaths = Object.keys(entries).filter(isUnsafeZipPath)
      if (badPaths.length) {
        unsafe++
        console.log(`${label}: contains unsafe path(s) ${show(badPaths)}, delete the bundle`)
      }

      const actual = listZipContents(entries)
      if (!contentsMatch(bundle.contents, actual)) {
        updates.push({ _id: bundle._id, contents: actual })
        if (Array.isArray(bundle.contents) && bundle.contents.length) {
          reRecorded++
          console.log(
            `${label}: recorded contents no longer match the file, ` +
              `${dryRun ? 'would re-record' : 're-recorded'} ${actual.length} file(s)`,
          )
        } else {
          recorded++
          console.log(`${label}: ${dryRun ? 'would record' : 'recorded'} ${actual.length} file(s)`)
        }
      }
    }

    if (!dryRun) {
      for (const { _id, contents } of updates) {
        await client.db().collection('asset-bundles').updateOne({ _id }, { $set: { contents } })
      }
    }

    if (!checked) {
      console.log('No zip bundles to check.')
      return
    }
    console.log(
      `\n${checked} zip bundle(s) checked: ${unsafe} unsafe (listed above), ` +
        `${dryRun ? 'would record' : 'recorded'} contents on ${recorded}, ` +
        `${dryRun ? 'would re-record' : 're-recorded'} ${reRecorded} whose contents no longer match, ` +
        `${skipped} not checked.`,
    )
  } finally {
    await client.close()
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
