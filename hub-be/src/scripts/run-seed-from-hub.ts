// Copy a sample of items from the live hub into the local database, for development:
//   npm run seed:from-hub              30 items (the smallest of each type, then the smallest)
//   npm run seed:from-hub -- 10        10 items
// Set HUB_URL to copy from another hub. See seed-from-hub.ts
import { getPayload } from 'payload'
import configPromise from '@payload-config'
import seedFromHub from './seed-from-hub'

const list = (title: string, entries: string[]) => {
  if (entries.length > 0) {
    console.log(`\n${title} (${entries.length}):`)
    entries.forEach((entry) => console.log(`  - ${entry}`))
  }
}

const run = async () => {
  const countArg = process.argv.slice(2).find((arg) => /^\d+$/.test(arg))
  const count = countArg ? Number(countArg) : 30

  // Starting the local API also adds the default site settings and tags to an empty database
  const payload = await getPayload({ config: configPromise })
  try {
    const report = await seedFromHub(payload, count)
    console.log(
      `\nItems: ${report.itemsCreated.length} created, ${report.itemsSkipped.length} already ` +
        `existed, ${report.itemsFailed.length} failed ` +
        `(${(report.bytesDownloaded / 1e6).toFixed(1)} MB downloaded)`,
    )
    list('Placeholder authors created', report.usersCreated)
    list('Tags created', report.tagsCreated)
    list('Failed items', report.itemsFailed)
    if (report.itemsFailed.length > 0) {
      process.exitCode = 1
    }
  } catch (error) {
    console.error('Error copying items:', error)
    process.exitCode = 1
  } finally {
    process.exit()
  }
}

await run()
