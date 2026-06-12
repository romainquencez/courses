// checked est stocké en INTEGER 0/1 dans SQLite ; le contrat d'API expose un booléen.
export const serializeItem = (row) => ({ ...row, checked: Boolean(row.checked) })

export function intId(c) {
  const id = Number(c.req.param('id'))
  return Number.isInteger(id) && id > 0 ? id : null
}
