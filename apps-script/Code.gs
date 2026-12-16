// Bound to the family's spreadsheet. Run setup once from the editor.
function setup() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet()
  PropertiesService.getScriptProperties().setProperty('SHEET_ID', sheet.getId())
  if (!sheet.getSheetByName('Toco')) {
    sheet.insertSheet('Toco').appendRow(['Record id', 'JSON'])
  }
}

function reply(value) {
  return ContentService.createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON)
}

function withLog(key, name, action) {
  const properties = PropertiesService.getScriptProperties()
  if (!key || key !== properties.getProperty(name)) return reply({ok:false})
  const lock = LockService.getScriptLock()
  lock.waitLock(10000)
  try {
    const log = SpreadsheetApp.openById(properties.getProperty('SHEET_ID')).getSheetByName('Toco')
    const rows = log.getDataRange().getValues().slice(1).filter(row => row[0])
    return reply(action(log, rows))
  } finally {
    lock.releaseLock()
  }
}

function doPost(e) {
  const {writeKey, revision, data} = JSON.parse(e.postData.contents)
  return withLog(writeKey, 'WRITE_KEY', (log, rows) => {
    if (!Number.isSafeInteger(revision) || data.at !== revision) return {ok:false}
    const previous = rows.find(row => row[0] === 'meta')
    const stored = previous && JSON.parse(previous[1]).at
    if (stored > revision) return {ok:false, conflict:true}
    // Upsert the complete current log by ID, removing deleted rows in the same write.
    const records = new Map([['meta', JSON.stringify({at:revision, settings:data.settings})]])
    for (const kind of ['contractions','events']) {
      for (const item of data[kind]) records.set(kind + '/' + item.id, JSON.stringify(item))
    }
    if (stored === revision) {
      const identical = records.size === rows.length &&
        rows.every(([id, json]) => records.get(id) === json)
      return identical ? {ok:true, revision} : {ok:false, conflict:true}
    }
    const values = Array.from(records)
    while (values.length < rows.length) values.push(['',''])
    if (values.length >= log.getMaxRows()) log.insertRowsAfter(log.getMaxRows(), values.length + 1 - log.getMaxRows())
    log.getRange(2,1,values.length,2).setValues(values)
    SpreadsheetApp.flush()
    return {ok:true,revision}
  })
}

function doGet(e) {
  return withLog(e.parameter.k, 'READ_KEY', (log, rows) => {
    const data = {contractions:[],events:[]}
    for (const [id,json] of rows) {
      if (id === 'meta') Object.assign(data,JSON.parse(json))
      else data[id.split('/')[0]].push(JSON.parse(json))
    }
    return data
  })
}
