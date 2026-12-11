// Export the settings page as a manifest for ui_lint.py (skill dsh-plugin-ui).
//   node --experimental-strip-types scripts/settings-manifest.mts clean   > manifest.json
//   node --experimental-strip-types scripts/settings-manifest.mts classic > manifest.json
// `classic` describes the page before the redesign (every choice a menu, the
// old hover hints); `clean` reads src/client/settings-manifest.ts.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readGlobalSettings } from '../src/global-settings.ts'
import { en, zh } from '../src/client/locales.ts'
import { SETTING_COPY, SETTING_OPTION_COPY } from '../src/client/settings-copy.ts'
import { SETTING_ROWS } from '../src/client/settings-manifest.ts'

type Key = keyof typeof en
const both = (key: Key) => ({ zh: zh[key], en: en[key] })

const layout = process.argv[2] ?? 'clean'
const empty = mkdtempSync(join(tmpdir(), 'settings-manifest-'))
let view
try {
  view = await readGlobalSettings({ paths: { settingsFile: join(empty, 's.json'), outputStylesDir: join(empty, 'styles'), pluginSettingsFile: join(empty, 'p.json') } })
} finally {
  rmSync(empty, { recursive: true, force: true })
}
const byKey = new Map(view.settings.map(setting => [setting.key, setting]))
const values = (key: string) => {
  const setting = byKey.get(key)
  return setting?.kind === 'select' ? setting.options.map(option => option.value) : []
}
const oldLabel = (key: string, value: string) => {
  const copy = SETTING_OPTION_COPY[`${key}:${value}`] as Key | undefined
  return copy === undefined ? { zh: value, en: value } : both(copy)
}

let rows
if (layout === 'classic') {
  rows = view.settings.map(setting => {
    const copy = SETTING_COPY[setting.key]!
    return {
      key: setting.key,
      control: setting.kind === 'select' ? 'menu' : 'input',
      options: values(setting.key).map(value => ({ value, label: oldLabel(setting.key, value) })),
      title: both(copy.label as Key),
      description: both(copy.hint as Key),
      parent: null,
    }
  })
} else if (layout === 'clean') {
  rows = SETTING_ROWS.map(row => ({
    key: row.key,
    control: row.control,
    options: row.control === 'input' ? [] : values(row.key).map(value => ({
      value,
      label: row.optionLabels?.[value] !== undefined ? both(row.optionLabels[value]!) : oldLabel(row.key, value),
    })),
    title: both(row.title),
    description: row.description === null ? null : both(row.description),
    parent: row.parent ?? null,
  }))
} else {
  console.error(`unknown layout ${layout}; use clean or classic`)
  process.exit(2)
}
console.log(JSON.stringify({ layout, rows }, null, 2))
