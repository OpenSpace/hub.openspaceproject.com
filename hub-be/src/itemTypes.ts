// Each type has its own upload checks and import code, so the types live in code; the
// site-config `itemTypes` list only picks which of them can be uploaded
export const ITEM_TYPES = [
  'asset',
  'profile',
  'recording',
  'webpanel',
  'config',
  'showcomposer',
  'package',
] as const

export type ItemType = (typeof ITEM_TYPES)[number]

export const isItemType = (value: unknown): value is ItemType =>
  ITEM_TYPES.includes(value as ItemType)

// The file extensions each type's upload may have. The frontend imports this file too, so the
// upload form offers and checks the same extensions the API accepts; keep it free of imports
export const ITEM_TYPE_EXTENSIONS: Record<ItemType, string[]> = {
  asset: ['.asset', '.jasset', '.zip'],
  profile: ['.profile'],
  recording: ['.osrec', '.osrectxt'],
  webpanel: ['.zip', '.html'],
  config: ['.json', '.zip'],
  showcomposer: ['.zip'],
  package: ['.zip'],
}

export const hasItemTypeExtension = (type: ItemType, fileName: string): boolean =>
  ITEM_TYPE_EXTENSIONS[type].some((extension) => fileName.toLowerCase().endsWith(extension))

// The extensions as a sentence, e.g. '.asset, .jasset or .zip'
export const formatItemTypeExtensions = (type: ItemType): string => {
  const extensions = ITEM_TYPE_EXTENSIONS[type]
  return extensions.length > 1
    ? `${extensions.slice(0, -1).join(', ')} or ${extensions[extensions.length - 1]}`
    : extensions[0]
}
