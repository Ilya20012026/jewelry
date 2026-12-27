importScripts('../vendor/sheetjs-0.20.3/xlsx.mini.min.js');

function checkWorkbook(buffer) {
  const zip = new DataView(buffer);
  if (zip.byteLength < 22 || zip.byteLength > 4 * 1024 * 1024 || zip.getUint32(0, true) !== 0x04034b50) {
    throw Error('Выберите файл .xlsx размером до 4 МБ.');
  }
  const minimum = Math.max(0, zip.byteLength - 65557);
  let end = zip.byteLength - 22;
  while (end >= minimum && (zip.getUint32(end, true) !== 0x06054b50 ||
      end + 22 + zip.getUint16(end + 20, true) !== zip.byteLength)) end--;
  if (end < minimum) throw Error('Не удалось прочитать структуру .xlsx.');
  const count = zip.getUint16(end + 10, true);
  const limit = zip.getUint32(end + 16, true) + zip.getUint32(end + 12, true);
  let cursor = zip.getUint32(end + 16, true);
  let expanded = 0;
  if (count > 160 || limit > end || limit < cursor || zip.getUint32(end + 4, true) !== 0) throw Error('Книга слишком сложная для импорта.');
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > limit || zip.getUint32(cursor, true) !== 0x02014b50) throw Error('Повреждён файл .xlsx.');
    expanded += zip.getUint32(cursor + 24, true);
    if (expanded > 24 * 1024 * 1024) throw Error('Книга слишком большая после распаковки.');
    cursor += 46 + zip.getUint16(cursor + 28, true) + zip.getUint16(cursor + 30, true) + zip.getUint16(cursor + 32, true);
  }
  if (cursor !== limit) throw Error('Повреждён файл .xlsx.');
}

self.onmessage = event => {
  try {
    const { operation, buffer, matrix } = event.data;
    if (operation === 'read') {
      checkWorkbook(buffer);
      const workbook = XLSX.read(buffer, { type: 'array', sheets: 0, sheetRows: 61, cellFormula: false, cellHTML: false });
      const first = workbook.SheetNames[0];
      const sheet = workbook.Sheets[first];
      if (!sheet?.['!ref']) throw Error('На первом листе книги нет данных.');
      const range = XLSX.utils.decode_range(sheet['!fullref'] || sheet['!ref']);
      if (range.e.r >= 60 || range.e.c >= 16) throw Error('Первый лист должен помещаться в 60 строк и 16 столбцов.');
      const cells = XLSX.utils.sheet_to_json(sheet, {
        header: 1, defval: '', raw: false, range: { s: { r: 0, c: 0 }, e: range.e }
      }).map(row => row.map(value => String(value ?? '')));
      self.postMessage({ cells, first, additional: workbook.SheetNames.length - 1 });
    } else if (operation === 'write') {
      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(matrix), 'Данные');
      const data = XLSX.write(book, { type: 'array', bookType: 'xlsx', compression: true });
      self.postMessage({ data }, [data]);
    }
  } catch (error) {
    self.postMessage({ error: String(error.message || 'Ошибка файла .xlsx').slice(0, 160) });
  }
};
