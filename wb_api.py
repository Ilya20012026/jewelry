import requests
import os
import time
import hashlib
from datetime import datetime, timedelta, timezone
from supabase import create_client

# ============================================================
# НАСТРОЙКИ
# ============================================================
WB_TOKEN = os.environ.get("WB_TOKEN")
headers = {"Authorization": WB_TOKEN} if WB_TOKEN else {}
SUPABASE_URL = "https://kjiybjmisztrwymkwwsg.supabase.co"
SUPABASE_KEY = "sb_publishable_08SQ7121NYScNVQYffjjyg_mj-VWYv-"
SUPABASE_SERVICE_ROLE_KEY = os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
MOSCOW_TZ = timezone(timedelta(hours=3), "MSK")

def now_moscow():
    return datetime.now(MOSCOW_TZ)

def stable_return_id(identity):
    # wb_returns.id имеет тип bigint; стабильный хеш позволяет upsert-ить
    # возврат при повторных выгрузках, не создавая новую строку.
    digest = hashlib.sha256(identity.encode("utf-8")).digest()
    return int.from_bytes(digest[:8], "big") & ((1 << 63) - 1)

def wb_get(url, **kwargs):
    kwargs.setdefault("timeout", (10, 90))
    return requests.get(url, headers=headers, **kwargs)

def wb_post(url, **kwargs):
    kwargs.setdefault("timeout", (10, 90))
    return requests.post(url, headers=headers, **kwargs)

def fetch_funnel(nm_ids):
    print("📊 Получение данных воронки...")
    if not nm_ids:
        print("❌ Нет nm_id для запроса воронки")
        return False

    # Семь календарных дней, включая текущий.
    date_end = now_moscow().date()
    date_start = date_end - timedelta(days=6)

    supabase = create_client(SUPABASE_URL, SUPABASE_KEY)

    all_success = True
    id_batches = [nm_ids[index:index + 1000] for index in range(0, len(nm_ids), 1000)]
    current_date = date_start
    while current_date <= date_end:
        day_str = current_date.strftime('%Y-%m-%d')
        print(f"  ⏳ Запрос за {day_str}...")
        for batch_index, batch in enumerate(id_batches):
            url = "https://seller-analytics-api.wildberries.ru/api/analytics/v3/sales-funnel/products"
            payload = {
                "selectedPeriod": {"start": day_str, "end": day_str},
                "nmIds": [int(x) for x in batch],
                "limit": 1000,
                "offset": 0
            }
            success = False
            for attempt in range(3):
                try:
                    response = wb_post(url, json=payload)
                    if response.status_code == 200:
                        products = response.json().get("data", {}).get("products", [])
                        rows = []
                        for item in products:
                            product_info = item.get("product", {})
                            stats = item.get("statistic", {}).get("selected", {})
                            if not product_info or not stats:
                                continue
                            rows.append({
                                "nm_id": str(product_info.get("nmId")),
                                "view_count": stats.get("viewCount", 0),
                                "open_count": stats.get("openCount", 0),
                                "cart_count": stats.get("cartCount", 0),
                                "order_count": stats.get("orderCount", 0),
                                "buyout_count": stats.get("buyoutCount", 0),
                                "order_sum": stats.get("orderSum", 0),
                                "avg_price": stats.get("avgPrice", 0),
                                "cancel_count": stats.get("cancelCount", 0),
                                "cancel_sum": stats.get("cancelSum", 0),
                                "buyout_percent": stats.get("conversions", {}).get("buyoutPercent", 0),
                                "date": day_str
                            })
                        if rows:
                            supabase.table("wb_funnel").upsert(rows, on_conflict="nm_id,date").execute()
                            print(f"    ✅ Сохранено: {len(rows)} записей (пакет {batch_index + 1}/{len(id_batches)})")
                        success = True
                        break
                    if response.status_code == 429:
                        retry_after = response.headers.get('X-Ratelimit-Retry')
                        wait_time = int(retry_after) if retry_after else 20
                        print(f"    ⚠️ 429 (попытка {attempt + 1}). Ждём {wait_time} сек...")
                        time.sleep(wait_time)
                    else:
                        print(f"    ❌ Ошибка API за {day_str}: {response.status_code} - {response.text[:100]}")
                        break
                except Exception as e:
                    print(f"    ❌ Ошибка за {day_str}: {e}")
                    break
            if not success:
                all_success = False
            # Метод допускает 3 запроса в минуту с интервалом 20 секунд.
            if batch_index < len(id_batches) - 1 or current_date < date_end:
                time.sleep(20)

        current_date += timedelta(days=1)

    print("✅ Воронка обработана за все дни." if all_success else "⚠️ Воронка обработана частично; проверьте ошибки выше.")
    return all_success

def get_fbs_stocks(nm_ids):
    print("📦 Запрашиваем FBS...")
    url = "https://seller-analytics-api.wildberries.ru/api/analytics/v1/stocks-report/seller-warehouses"
    try:
        response = wb_post(url, json={})
        if response.status_code == 200:
            data = response.json()
            items = data.get("data", {}).get("items", [])
            result = {str(nm_id): {"qty": 0, "in_way": 0} for nm_id in nm_ids}
            for item in items:
                nm_id = str(item.get('nmId'))
                if nm_id in result:
                    result[nm_id]["qty"] += item.get('quantity', 0)
            return result
        return None
    except Exception as e:
        print(f"❌ Ошибка FBS: {e}")
        return None

def get_fbo_stocks(nm_ids):
    print("📦 Запрашиваем FBO...")
    url = "https://seller-analytics-api.wildberries.ru/api/analytics/v1/stocks-report/wb-warehouses"
    try:
        payload = {"nmIds": [int(x) for x in nm_ids]}
        response = wb_post(url, json=payload)
        if response.status_code == 200:
            data = response.json()
            items = data.get("data", {}).get("items", [])
            result = {str(nm_id): {"qty": 0, "in_way": 0} for nm_id in nm_ids}
            for item in items:
                nm_id = str(item.get('nmId'))
                if nm_id in result:
                    result[nm_id]["qty"] += item.get('quantity', 0)
            return result
        return None
    except Exception as e:
        print(f"❌ Ошибка FBO: {e}")
        return None

def sync_fbs_new_orders(supabase=None):
    """Read-only import of new FBS assembly orders; never changes WB order status."""
    if not WB_TOKEN:
        raise RuntimeError("Не задан обязательный секрет WB_TOKEN")
    try:
        response = wb_get("https://marketplace-api.wildberries.ru/api/v3/orders/new")
        if response.status_code != 200:
            print(f"❌ FBS-заказы WB: {response.status_code} - {response.text[:200]}")
            return False
        orders = response.json().get("orders", [])
        rows = []
        for order in orders:
            order_id = order.get("id")
            if order_id is None:
                continue
            # Не выгружаем адрес, комментарии, штрихкоды, UID корзины и прочие
            # данные клиента — только поля для складской обработки.
            rows.append({
                "id": int(order_id),
                "nm_id": int(order["nmId"]) if order.get("nmId") is not None else None,
                "article": str(order.get("article") or ""),
                "created_at": order.get("createdAt"),
                # WB monetary fields are integer minor units (x100). Prefer the seller-country conversion.
                "price": round(int(order.get("convertedFinalPrice") if order.get("convertedFinalPrice") is not None else order.get("finalPrice") if order.get("finalPrice") is not None else order.get("price") or 0) / 100, 2),
                "currency_code": int(order.get("convertedCurrencyCode") or order.get("currencyCode") or 643),
                "warehouse_id": int(order["warehouseId"]) if order.get("warehouseId") is not None else None,
                "warehouse_names": order.get("offices") or [],
                "updated_at": now_moscow().isoformat(),
            })
        client = supabase or create_client(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY or SUPABASE_KEY)
        if rows:
            client.table("wb_fbs_orders").upsert(rows, on_conflict="id").execute()
        print(f"✅ Новые FBS-заказы импортированы: {len(rows)}")
        return True
    except Exception as e:
        print(f"❌ Ошибка чтения FBS-заказов: {e}")
        return False

def save_to_supabase(nm_ids, fbs_stocks, fbo_stocks, cards_by_nm=None):
    print("\n⏳ Сохраняем остатки в Supabase...")
    if fbs_stocks is None or fbo_stocks is None:
        print("⚠️ Снимок не сохранён: источник остатков недоступен. Старые значения не затронуты.")
        return False
    try:
        supabase = create_client(SUPABASE_URL, SUPABASE_KEY)
        rows = []
        current_date = now_moscow().strftime('%Y-%m-%d')
        cards_by_nm = cards_by_nm or {}
        for nm_id in nm_ids:
            fbs_data = fbs_stocks.get(str(nm_id), {"qty": 0})
            fbo_data = fbo_stocks.get(str(nm_id), {"qty": 0})
            card = cards_by_nm.get(str(nm_id), {})

            rows.append({
                "nm_id": str(nm_id),
                "fbs_quantity": int(fbs_data.get("qty", 0)),
                "fbo_quantity": int(fbo_data.get("qty", 0)),
                "updated_at": now_moscow().isoformat(),
                "date": current_date,
                "article": card.get("vendor_code"),
                "title": card.get("title"),
            })
        if rows:
            supabase.table("wb_stocks").upsert(rows, on_conflict="nm_id,date").execute()
            print(f"✅ Остатки сохранены! Строк: {len(rows)}")
        return True
    except Exception as e:
        print(f"❌ Ошибка Supabase: {e}")
        return False

def fetch_promotions():
    print("🎁 Получение данных о промоакциях...")
    url = "https://dp-calendar-api.wildberries.ru/api/v1/calendar/promotions"
    params = {
        "startDateTime": (now_moscow() - timedelta(days=7)).strftime('%Y-%m-%dT00:00:00+03:00'),
        "endDateTime": (now_moscow() + timedelta(days=30)).strftime('%Y-%m-%dT23:59:59+03:00'),
        "allPromo": True, # Важно: boolean, а не строка!
        "limit": 1000
    }
    try:
        response = wb_get(url, params=params)
        if response.status_code == 200:
            data = response.json()
            promotions = data.get("data", {}).get("promoList", [])
            supabase = create_client(SUPABASE_URL, SUPABASE_KEY)
            rows = []
            for promo in promotions:
                rows.append({
                    "id": promo.get("id"),
                    "name": promo.get("name"),
                    "start_date": promo.get("startDate"),
                    "end_date": promo.get("endDate"),
                    "description": promo.get("description"),
                    "in_action": promo.get("inAction", False)
                })
            if rows:
                supabase.table("wb_promotions").upsert(rows, on_conflict="id").execute()
                print(f"✅ Промоакции сохранены: {len(rows)} записей")
        else:
            print(f"⚠️ Акции: {response.status_code} - {response.text[:500]}")
    except Exception as e:
        print(f"❌ Ошибка промоакций: {e}")

def fetch_prices():
    print("💰 Получение данных о ценах...")
    url = "https://discounts-prices-api.wildberries.ru/api/v2/list/goods/filter"
    params = {"limit": 1000, "offset": 0}
    try:
        response = wb_get(url, params=params)
        if response.status_code == 200:
            data = response.json()
            # ВОТ ЗДЕСЬ ИСПРАВЛЕНИЕ: ищем listGoods, а не goods
            goods = data.get("data", {}).get("listGoods", [])

            if not goods:
                print("ℹ️ В ответе нет данных о ценах (список пуст)")
                return

            supabase = create_client(SUPABASE_URL, SUPABASE_KEY)
            rows = []
            for good in goods:
                # Берем цену из первого размера (sizes)
                size = good.get("sizes", [{}])[0] if good.get("sizes") else {}

                rows.append({
                    "nm_id": str(good.get("nmID")),
                    "price": size.get("price", 0),
                    "discount": good.get("discount", 0),
                    "discounted_price": size.get("discountedPrice", 0),
                    "club_discount": good.get("clubDiscount", 0),
                    "quarantine": False # В этом ответе нет поля quarantine, ставим False
                })

            if rows:
                supabase.table("wb_prices").upsert(rows, on_conflict="nm_id").execute()
                print(f"✅ Цены сохранены: {len(rows)} записей")
        else:
            print(f"⚠️ Цены: {response.status_code} - {response.text[:500]}")
    except Exception as e:
        print(f"❌ Ошибка цен: {e}")

def fetch_penalties():
    # Penalties/deductions are collected as signed line items in
    # fetch_finance_reports(), together with storage, logistics and payouts.
    print("ℹ️ Удержания будут взяты из финансового отчёта WB вместе с фактическими выплатами.")
    return []

def fetch_returns():
    print("🔄 Получение данных о возвратах...")
    url = "https://seller-analytics-api.wildberries.ru/api/analytics/v1/item-returns"
    base_params = {
        "dateFrom": (now_moscow() - timedelta(days=30)).strftime('%Y-%m-%d'),
        "dateTo": now_moscow().strftime('%Y-%m-%d'),
        "limit": 1000,
        "offset": 0,
    }
    rows = []
    last_request_at = None
    try:
        for status in ("archive", "active"):
            params = {**base_params, "status": status, "offset": 0}
            fetched = 0
            while True:
                # Для этого метода лимит профиля — один запрос в минуту.
                if last_request_at is not None:
                    wait_seconds = max(0, 60 - (time.monotonic() - last_request_at))
                    if wait_seconds:
                        time.sleep(wait_seconds)
                response = wb_get(url, params=params)
                last_request_at = time.monotonic()
                if response.status_code == 204:
                    break
                if response.status_code != 200:
                    print(f"⚠️ Возвраты ({status}): {response.status_code} - {response.text[:200]}")
                    return None
                data = response.json()
                page_rows = data.get("report", [])
                for ret in page_rows:
                    identity = "|".join(str(ret.get(field) or "") for field in ("srid", "shkId", "nmId"))
                    if not identity.strip("|"):
                        continue
                    rows.append({
                        "id": stable_return_id("wb-return:" + identity),
                        "nm_id": ret.get("nmId"),
                        "return_date": (ret.get("completedDt") or ret.get("readyToReturnDt") or ret.get("orderDt") or "")[:10] or None,
                        "quantity": 1,
                        "reason": ret.get("returnType") or ret.get("returnStatus"),
                    })
                fetched += len(page_rows)
                if not page_rows or fetched >= int(data.get("count", fetched) or 0):
                    break
                params["offset"] = fetched

        if rows:
            supabase = create_client(SUPABASE_URL, SUPABASE_KEY)
            supabase.table("wb_returns").upsert(rows, on_conflict="id").execute()
            print(f"✅ Возвраты сохранены: {len(rows)} записей")
        return rows
    except Exception as e:
        print(f"❌ Ошибка возвратов: {e}")
        return None

def fetch_ad_stats():
    """Сохраняет дневную статистику рекламы в таблицу, закрытую для anon."""
    print("📊 Получение статистики рекламы WB...")
    if not SUPABASE_SERVICE_ROLE_KEY:
        print("🔒 Реклама не сохранена: настройте секрет GitHub SUPABASE_SERVICE_ROLE_KEY; финансовые данные не пишем в открытую таблицу.")
        return False
    try:
        private_sb = create_client(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
        count_url = "https://advert-api.wildberries.ru/adv/v1/promotion/count"
        response = wb_get(count_url)
        if response.status_code != 200:
            print(f"⚠️ Кампании WB: {response.status_code} - {response.text[:200]}")
            return False
        campaigns = []
        for group in response.json().get("adverts", []):
            if int(group.get("status", 0)) not in (7, 9, 11):
                continue
            campaigns.extend(item.get("advertId") for item in group.get("advert_list", []) if item.get("advertId"))
        campaign_ids = sorted({int(x) for x in campaigns})
        if not campaign_ids:
            print("ℹ️ Нет кампаний со статистикой за последние 31 день")
            return True

        begin_date, end_date, next_cursor = _next_history_window(private_sb, "advertising_backfill_next")
        rows = []
        batches = [campaign_ids[index:index + 50] for index in range(0, len(campaign_ids), 50)]
        for batch_index, batch in enumerate(batches):
            if batch_index:
                time.sleep(20)
            stats = wb_get(
                "https://advert-api.wildberries.ru/api/advert/v4/fullstats",
                params={"advertIds": ",".join(map(str, batch)), "beginDate": begin_date.isoformat(), "endDate": end_date.isoformat()},
            )
            if stats.status_code != 200:
                print(f"⚠️ Реклама: {stats.status_code} - {stats.text[:200]}")
                return False
            payload = stats.json()
            items = payload if isinstance(payload, list) else payload.get("rows", [])
            for item in items:
                if item.get("nmId") is None:
                    continue
                spend = float(item.get("sum") or 0)
                attributed_sales = float(item.get("sumPrice") or 0)
                rows.append({
                    "advert_id": int(item["advertId"]),
                    "nm_id": int(item["nmId"]) if item.get("nmId") is not None else None,
                    "date": item["date"],
                    "placement": item.get("placement") or "unknown",
                    "conversion_type": item.get("conversionType") or "unknown",
                    "currency": item.get("currency") or "RUB",
                    "views": int(item.get("views") or 0), "clicks": int(item.get("clicks") or 0),
                    "ctr": float(item.get("ctr") or 0), "cpc": float(item.get("cpc") or 0),
                    "spend": spend, "add_to_cart": int(item.get("atbs") or 0),
                    "orders": int(item.get("orders") or 0), "conversion_rate": float(item.get("cr") or 0),
                    "units": int(item.get("shks") or 0), "attributed_sales": attributed_sales,
                    "canceled": int(item.get("canceled") or 0), "avg_position": item.get("avgPos"),
                    "drr_percent": round(spend / attributed_sales * 100, 4) if attributed_sales > 0 else None,
                })
        for start in range(0, len(rows), 500):
            private_sb.table("wb_advertising_metrics").upsert(
                rows[start:start + 500],
                on_conflict="advert_id,nm_id,date,placement,conversion_type",
            ).execute()
        _set_private_state(private_sb, "advertising_backfill_next", next_cursor)
        print(f"✅ Статистика рекламы сохранена: {len(rows)} строк за {begin_date} — {end_date}")
        return True
    except Exception as e:
        print(f"❌ Ошибка статистики рекламы: {e}")
        return False


FINANCE_FIELDS = [
    "rrdId", "reportId", "nmId", "vendorCode", "title", "subjectName", "docTypeName",
    "quantity", "retailAmount", "forPay", "acquiringFee", "deliveryService", "penalty",
    "additionalPayment", "paidStorage", "deduction", "paidAcceptance", "saleDt", "orderDt", "rrDt",
]

HISTORY_START = datetime(2024, 1, 29, tzinfo=MOSCOW_TZ).date()

def _private_state(client, key):
    result = client.table("wb_sync_state").select("value").eq("key", key).limit(1).execute()
    rows = result.data or []
    if isinstance(rows, dict):
        return rows.get("value")
    return rows[0].get("value") if rows else None

def _set_private_state(client, key, value):
    client.table("wb_sync_state").upsert({"key": key, "value": str(value), "updated_at": now_moscow().isoformat()}, on_conflict="key").execute()

def _next_history_window(client, key):
    today = now_moscow().date()
    cursor = _private_state(client, key)
    if cursor == "rolling":
        return today - timedelta(days=30), today, "rolling"
    start = datetime.strptime(cursor, "%Y-%m-%d").date() if cursor else HISTORY_START
    if start > today:
        return today - timedelta(days=30), today, "rolling"
    end = min(start + timedelta(days=30), today)
    next_cursor = end + timedelta(days=1)
    return start, end, "rolling" if next_cursor > today else next_cursor.isoformat()

def _number_or_none(value):
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None

def fetch_finance_reports(days=31):
    """Сохраняет фактические строки фин. отчёта, исключая персональные данные WB."""
    print("💳 Получение финансового отчёта реализации WB...")
    if not SUPABASE_SERVICE_ROLE_KEY:
        print("🔒 Финансовые данные не сохранены: настройте секрет GitHub SUPABASE_SERVICE_ROLE_KEY; не публикуем их в доступную anon таблицу.")
        return False
    supabase = create_client(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
    start_date, end_date, next_cursor = _next_history_window(supabase, "finance_backfill_next")
    list_url = "https://finance-api.wildberries.ru/api/finance/v1/sales-reports/list"
    url = "https://finance-api.wildberries.ru/api/finance/v1/sales-reports/detailed"
    all_rows = []
    rrd_id = 0
    try:
        reports_response = wb_post(list_url, json={
            "dateFrom": start_date.isoformat(), "dateTo": end_date.isoformat(),
            "limit": 1000, "offset": 0, "period": "daily",
        })
        if reports_response.status_code not in (200, 204):
            print(f"⚠️ Сводка финансовых отчётов: {reports_response.status_code} - {reports_response.text[:200]}")
            return False
        summary_rows = []
        if reports_response.status_code == 200:
            reports = reports_response.json()
            if isinstance(reports, dict):
                reports = reports.get("data", reports.get("reports", []))
            for report in reports or []:
                # The API has general and per-purchase variants. Keep reportType=1
                # only so a rollup can never double count the same sale.
                if int(report.get("reportType") or 1) != 1 or report.get("reportId") is None:
                    continue
                summary_rows.append({
                    "report_id": str(report["reportId"]), "report_type": 1,
                    "date_from": report.get("dateFrom"), "date_to": report.get("dateTo"),
                    "create_date": report.get("createDate"), "currency": report.get("currency"),
                    "retail_amount_sum": _number_or_none(report.get("retailAmountSum")) or 0,
                    "for_pay_sum": _number_or_none(report.get("forPaySum")) or 0,
                    "delivery_service_sum": _number_or_none(report.get("deliveryServiceSum")) or 0,
                    "paid_storage_sum": _number_or_none(report.get("paidStorageSum")) or 0,
                    "paid_acceptance_sum": _number_or_none(report.get("paidAcceptanceSum")) or 0,
                    "penalty_sum": _number_or_none(report.get("penaltySum")) or 0,
                    "deduction_sum": _number_or_none(report.get("deductionSum")) or 0,
                    "additional_payment_sum": _number_or_none(report.get("additionalPaymentSum")) or 0,
                    "bank_payment_sum": _number_or_none(report.get("bankPaymentSum")) or 0,
                })
        for offset in range(0, len(summary_rows), 500):
            supabase.table("wb_finance_reports").upsert(summary_rows[offset:offset + 500], on_conflict="report_id").execute()

        # Finance methods have separate one-request-per-minute limits.
        time.sleep(60)
        while True:
            response = wb_post(url, json={
                "dateFrom": start_date.isoformat(), "dateTo": end_date.isoformat(),
                "limit": 100000, "rrdId": rrd_id, "fields": FINANCE_FIELDS,
            })
            if response.status_code == 204:
                break
            if response.status_code != 200:
                print(f"⚠️ Финансовый отчёт: {response.status_code} - {response.text[:200]}")
                return False
            page = response.json()
            if not isinstance(page, list) or not page:
                break
            for item in page:
                # Only allowlisted business fields are persisted; IDs such as srid,
                # seller TIN, legal entity and bank details are deliberately omitted.
                raw_id = item.get("rrdId")
                if raw_id is None:
                    continue
                all_rows.append({
                    "rrd_id": str(raw_id), "report_id": str(item.get("reportId") or "") or None,
                    "nm_id": str(item.get("nmId") or "") or None,
                    "vendor_code": item.get("vendorCode"), "title": item.get("title"),
                    "subject_name": item.get("subjectName"), "document_type": item.get("docTypeName"),
                    "quantity": int(item.get("quantity") or 0),
                    "retail_amount": _number_or_none(item.get("retailAmount")),
                    "for_pay": _number_or_none(item.get("forPay")),
                    "acquiring_fee": _number_or_none(item.get("acquiringFee")),
                    "delivery_service": _number_or_none(item.get("deliveryService")),
                    "penalty": _number_or_none(item.get("penalty")),
                    "additional_payment": _number_or_none(item.get("additionalPayment")),
                    "paid_storage": _number_or_none(item.get("paidStorage")),
                    "deduction": _number_or_none(item.get("deduction")),
                    "paid_acceptance": _number_or_none(item.get("paidAcceptance")),
                    "sale_date": (item.get("saleDt") or item.get("orderDt") or item.get("rrDt") or "")[:10] or None,
                })
            last_id = page[-1].get("rrdId")
            if last_id is None or str(last_id) == str(rrd_id):
                raise RuntimeError("WB вернул повторяющийся/пустой rrdId; останавливаю загрузку, чтобы не зациклиться")
            rrd_id = last_id
            if len(page) < 100000:
                break
            time.sleep(60)  # финансовый API: не чаще одного запроса в минуту
        for start in range(0, len(all_rows), 500):
            supabase.table("wb_finance_details").upsert(all_rows[start:start + 500], on_conflict="rrd_id").execute()
        _set_private_state(supabase, "finance_backfill_next", next_cursor)
        print(f"✅ Финансовые строки: {len(all_rows)}; сводки: {len(summary_rows)} за {start_date} — {end_date}; следующий период: {next_cursor}")
        return True
    except Exception as e:
        print(f"❌ Ошибка финансового отчёта: {e}")
        return False

def sync_cards(supabase):
    """Выгружает все карточки курсором, а не только первую страницу из 100."""
    print("🔄 Обновление списка карточек с WB...")
    url = "https://content-api.wildberries.ru/content/v2/get/cards/list"
    cursor = {"limit": 100}
    seen_cursors = set()
    total_saved = 0
    while True:
        payload = {
            "settings": {
                "cursor": cursor,
                "filter": {"withPhoto": -1},
                "sort": {"ascending": True},
            }
        }
        try:
            response = wb_post(url, json=payload)
            if response.status_code != 200:
                print(f"⚠️ Ошибка обновления карточек: {response.status_code} - {response.text[:200]}")
                return False
            data = response.json()
            cards = data.get("cards", [])
            rows = [{
                "nm_id": str(card.get("nmID")),
                "vendor_code": card.get("vendorCode"),
                "title": card.get("title"),
                "description": card.get("description"),
                "characteristics": card.get("characteristics", []),
                "subject_name": card.get("subjectName"),
                "photo_count": len(card.get("photos") or []),
                "has_video": bool(card.get("video") or card.get("videoUrl") or card.get("videoURL")),
                "updated_at": now_moscow().isoformat(),
            } for card in cards if card.get("nmID") is not None]
            if rows:
                supabase.table("wb_cards").upsert(rows, on_conflict="nm_id").execute()
                total_saved += len(rows)
            page_cursor = data.get("cursor") or {}
            page_total = int(page_cursor.get("total", len(cards)) or 0)
            if page_total < cursor["limit"] or not cards:
                break
            next_pair = (page_cursor.get("updatedAt"), page_cursor.get("nmID"))
            if not all(next_pair) or next_pair in seen_cursors:
                print("❌ WB вернул повторяющийся или неполный курсор карточек; остановлена пагинация.")
                return False
            seen_cursors.add(next_pair)
            cursor = {"limit": 100, "updatedAt": next_pair[0], "nmID": next_pair[1]}
            time.sleep(0.7)
        except Exception as e:
            print(f"❌ Ошибка карточек: {e}")
            return False
    print(f"✅ Карточки обновлены: {total_saved} записей")
    return True

if __name__ == "__main__":
    print("СТАРТ ПРОГРАММЫ")
    if not WB_TOKEN:
        raise SystemExit("Не задан обязательный секрет WB_TOKEN. Добавьте токен в окружение запуска.")

    supabase = create_client(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY or SUPABASE_KEY)
    if os.environ.get("WB_FBS_ONLY") == "1":
        if not sync_fbs_new_orders(supabase):
            raise SystemExit("Синхронизация новых FBS-заказов завершилась ошибкой.")
        raise SystemExit(0)

    # 1. Сначала загружаем все страницы карточек WB.
    if not sync_cards(supabase):
        raise SystemExit("Синхронизация карточек WB завершилась ошибкой; дальнейшая синхронизация остановлена.")

    # 2. Теперь читаем актуальный список nm_ids из базы
    try:
        res = supabase.table("wb_cards").select("nm_id,vendor_code,title").execute()
        nm_ids = [item["nm_id"] for item in res.data] if res.data else []
        cards_by_nm = {str(item["nm_id"]): item for item in (res.data or [])}
    except Exception as e:
        print(f"❌ Ошибка чтения базы: {e}")
        raise SystemExit("Не удалось прочитать список карточек из Supabase.") from e

    if not nm_ids:
        raise SystemExit("В базе нет карточек WB после синхронизации.")
    else:
        print(f"📋 Найдено в базе товаров: {len(nm_ids)}")

        fetch_funnel(nm_ids)
        fetch_promotions()
        fetch_prices()
        fetch_returns()
        fetch_ad_stats()
        fetch_finance_reports()

        fbs_stocks = get_fbs_stocks(nm_ids)
        fbo_stocks = get_fbo_stocks(nm_ids)

        save_to_supabase(nm_ids, fbs_stocks, fbo_stocks, cards_by_nm)

    print("✅ Программа завершена")
