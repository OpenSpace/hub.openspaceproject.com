import { getPayload } from 'payload'
import configPromise from '@payload-config'
import backfillAssetEntryPath from './backfill-asset-entry-path'

const run = async () => {
  const payload = await getPayload({
    config: configPromise,
  })

  try {
    await backfillAssetEntryPath(payload)
  } catch (error) {
    console.error('Error backfilling asset entryPath:', error)
    process.exitCode = 1
  } finally {
    process.exit()
  }
}

await run()
