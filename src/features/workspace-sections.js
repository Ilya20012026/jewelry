// Progressive disclosure for forms and secondary WB reports.
function enhanceWorkspaceSections() {
  for (const [fieldId, label] of [
    ['board_title', 'Создать доску'],
    ['emp_name', 'Добавить сотрудника'],
    ['m_name', 'Добавить материал'],
    ['c_name', 'Добавить цикл прокалки'],
    ['o_name', 'Добавить размер опоки'],
  ]) {
    const card = document.getElementById(fieldId)?.closest('.card');
    const heading = card?.querySelector(':scope > h3');
    if (!card || !heading || card.tagName === 'DETAILS') continue;
    const disclosure = document.createElement('details');
    disclosure.className = card.className + ' workspace-form-details';
    const summary = document.createElement('summary');
    summary.textContent = label;
    disclosure.append(summary);
    heading.remove();
    while (card.firstChild) disclosure.append(card.firstChild);
    card.replaceWith(disclosure);
  }

  for (const [id, label] of [
    ['wb_customer_service_summary', 'Обращения покупателей'],
    ['wb_statistics_summary', 'Статистика WB'],
    ['wb_search_metrics_summary', 'Поисковая видимость'],
    ['wb_item_rating_summary', 'Оценки товаров'],
    ['wb_customer_records_table', 'Вопросы и отзывы'],
    ['wb_buyer_chat_messages_table', 'Чат с покупателями'],
    ['wb_stock_history_summary', 'История остатков'],
    ['wb_fbw_summary', 'Поставки FBW'],
    ['wb_return_claims_summary', 'Заявки на возврат'],
  ]) {
    const section = document.getElementById(id)?.closest('section');
    if (!section || section.parentElement?.classList.contains('workspace-disclosure')) continue;
    const disclosure = document.createElement('details');
    disclosure.className = 'workspace-disclosure';
    const summary = document.createElement('summary');
    summary.textContent = label;
    section.before(disclosure);
    disclosure.append(summary, section);
  }
  const overview = document.getElementById('wb-overview');
  const topProducts = overview?.querySelector('.wb-top-products');
  const firstSecondary = overview?.querySelector('.workspace-disclosure');
  if (topProducts && firstSecondary) firstSecondary.before(topProducts);
}
enhanceWorkspaceSections();
