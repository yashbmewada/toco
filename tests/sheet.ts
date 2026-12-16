import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

export function sheet(readKey = 'read', writeKey = 'write') {
  const rows: string[][] = [['Record id', 'JSON']]
  const log = {
    getDataRange: () => ({ getValues: () => rows }),
    getMaxRows: () => 1000,
    getRange: (row: number, column: number, count: number) => ({
      setValues: (values: string[][]) => rows.splice(row - 1, count, ...values),
    }),
  }
  const keys = { WRITE_KEY: writeKey, READ_KEY: readKey, SHEET_ID: 'test' }
  const script = runInNewContext(
    readFileSync('apps-script/Code.gs', 'utf8') + '\n;({doPost, doGet})',
    {
      SpreadsheetApp: {
        openById: () => ({ getSheetByName: () => log }),
        flush() {},
      },
      PropertiesService: {
        getScriptProperties: () => ({
          getProperty: (key: keyof typeof keys) => keys[key],
        }),
      },
      LockService: {
        getScriptLock: () => ({ waitLock() {}, releaseLock() {} }),
      },
      ContentService: {
        MimeType: { JSON: 'json' },
        createTextOutput: (text: string) => ({
          setMimeType: () => JSON.parse(text),
        }),
      },
    },
  )
  return {
    post: (contents: string) => script.doPost({ postData: { contents } }),
    read: (k = 'read') => script.doGet({ parameter: { k } }),
    write: (revision: number, ids: string[], writeKey = 'write') =>
      script.doPost({
        postData: {
          contents: JSON.stringify({
            revision,
            writeKey,
            data: {
              at: revision,
              settings: {},
              contractions: ids.map((id) => ({ id })),
              events: [],
            },
          }),
        },
      }),
  }
}
