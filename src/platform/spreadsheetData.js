// Non-empty = any sheet with a cell. Persisted sheets carry both the flat
// `celldata` and the 2D `data` (either form may be the only one restored),
// so check both; a cell counts when non-null, mirroring `dataToCelldata`.
export const spreadsheetHasData = (data) => {
  if (!Array.isArray(data)) return false;
  return data.some((sheet) => {
    if (!sheet || typeof sheet !== 'object') return false;
    if (Array.isArray(sheet.celldata) && sheet.celldata.some((cell) => cell != null)) {
      return true;
    }
    return (
      Array.isArray(sheet.data) &&
      sheet.data.some((row) => Array.isArray(row) && row.some((cell) => cell != null))
    );
  });
};
