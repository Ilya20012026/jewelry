/* WB merchant articles may mix visually identical Cyrillic and Latin letters. */
function normalizeWbArticle(value) {
  return String(value || '')
    .normalize('NFKC')
    .trim()
    .replace(/[АВЕКМНОРСТУХавекмнорстух]/g, character => ({
      'А': 'A', 'В': 'B', 'Е': 'E', 'К': 'K', 'М': 'M', 'Н': 'H', 'О': 'O', 'Р': 'P', 'С': 'C', 'Т': 'T', 'У': 'Y', 'Х': 'X',
      'а': 'A', 'в': 'B', 'е': 'E', 'к': 'K', 'м': 'M', 'н': 'H', 'о': 'O', 'р': 'P', 'с': 'C', 'т': 'T', 'у': 'Y', 'х': 'X',
    })[character] || character)
    .replace(/[‐‑‒–—−]/g, '-')
    .replace(/\s*-\s*/g, '-')
    .toLocaleUpperCase('ru-RU');
}

function findProductByWbArticle(products, article, nmId) {
  const rows = products || [];
  if (nmId != null && String(nmId)) {
    const linked = rows.filter(item => String(item.wb_nm_id ?? '') === String(nmId));
    if (linked.length) return linked.length === 1 ? linked[0] : null;
  }
  const normalized = normalizeWbArticle(article);
  if (!normalized) return null;
  const matches = rows.filter(item => (!nmId || !item.wb_nm_id) && normalizeWbArticle(item.article) === normalized);
  return matches.length === 1 ? matches[0] : null;
}

/* Convert final WB finance documents into idempotent archive operations. */
function mapWbFinanceRowToArchive(row, products = []) {
  const documentType = String(row.document_type || row.docTypeName || '').toLocaleLowerCase('ru-RU');
  const isReturn = /возврат/.test(documentType);
  const isSale = !isReturn && /(продаж|реализац)/.test(documentType);
  if ((!isSale && !isReturn) || row.rrd_id == null && row.rrdId == null) return null;

  const rrdId = String(row.rrd_id ?? row.rrdId);
  const quantity = Math.abs(Number(row.quantity) || 0);
  if (!Number.isSafeInteger(quantity) || quantity <= 0) return null;
  const amount = Math.abs(Number(row.retail_amount ?? row.retailAmount) || 0);
  const signedAmount = isReturn ? -amount : amount;
  const vendorCode = String(row.vendor_code || row.vendorCode || '');
  const product = findProductByWbArticle(products, vendorCode, row.nm_id ?? row.nmId);
  const dateIso = String(row.sale_date || row.saleDt || row.orderDt || row.rrDt || '').slice(0, 10) || null;

  return {
    id: `wb_finance_${rrdId}`,
    source: 'wb_finance',
    sourceId: rrdId,
    dateIso,
    date: dateIso ? new Date(`${dateIso}T12:00:00`).toLocaleDateString('ru-RU') : 'Дата WB не указана',
    productId: product?.id ?? null,
    productName: product?.name || row.title || 'Изделие WB без совпавшей карточки',
    article: vendorCode || null,
    batchId: 'WB',
    qty: quantity,
    price: quantity ? amount / quantity : 0,
    sum: signedAmount,
    wbPayout: isReturn ? -Math.abs(Number(row.for_pay ?? row.forPay) || 0) : Math.abs(Number(row.for_pay ?? row.forPay) || 0),
    cost: null,
    costKnown: false,
    profit: null,
    channel: isReturn ? 'Возврат WB' : 'Поставщик WB',
    note: `Финансовый отчёт WB №${String(row.report_id ?? row.reportId ?? '—')}; строка rrdId ${rrdId}`,
  };
}

function mergeWbFinanceIntoArchive(appData, financeRows) {
  const ledger = new Map((appData.archive || []).map(row => [String(row.id), row]));
  let inserted = 0;
  let updated = 0;
  for (const row of financeRows || []) {
    const operation = mapWbFinanceRowToArchive(row, appData.products || []);
    if (!operation) continue;
    const existed = ledger.has(operation.id);
    ledger.set(operation.id, { ...(ledger.get(operation.id) || {}), ...operation });
    if (existed) updated += 1;
    else inserted += 1;
  }
  appData.archive = [...ledger.values()];
  return { inserted, updated, total: inserted + updated };
}
