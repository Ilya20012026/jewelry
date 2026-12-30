import requests
import os
import time
import hashlib
import re
import csv
import io
import json
import uuid
import zipfile
import base64
from datetime import date, datetime, timedelta, timezone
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

def _wb_token_account_type():
    """Read only the documented acc claim for rate pacing; never log or persist the token."""
    try:
        parts = (WB_TOKEN or "").split(".")
        if len(parts) != 3:
            return None
        payload = parts[1] + "=" * (-len(parts[1]) % 4)
        decoded = json.loads(base64.urlsafe_b64decode(payload.encode("ascii")).decode("utf-8"))
        return int(decoded.get("acc")) if decoded.get("acc") is not None else None
    except Exception:
        return None

def fetch_funnel(nm_ids):
    print("📊 Получение данных воронки...")
    if not nm_ids:
        print("❌ Нет nm_id для запроса воронки")
        return False

    # Семь календарных дней, включая текущий.
    date_end = now_moscow().date()
    date_start = date_end - timedelta(days=6)

    supabase = create_client(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY or SUPABASE_KEY)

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
                        products = response.json().get("data", {}).get("products")
                        if not isinstance(products, list):
                            raise ValueError("WB не вернул список товаров воронки")
                        rows = []
                        for item in products:
                            product_info = item.get("product", {})
                            stats = item.get("statistic", {}).get("selected", {})
                            if not product_info.get("nmId") or not stats:
                                raise ValueError("В ответе WB нет артикула или статистики")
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
                                "updated_at": now_moscow().isoformat(),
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

def fbs_phase(supplier, wb):
    # A refusal after dispatch is not a physical receipt at our warehouse.
    if wb in {"canceled_by_client", "defect", "canceled_by_carrier"}:
        return "return_check"
    if wb in {"sold", "sorted", "ready_for_pickup", "postponed_delivery",
              "delivering_by_carrier", "accepted_by_carrier", "sent_to_carrier"}:
        return "transit"
    if wb == "declined_by_client" or (supplier != "complete" and
                                       (supplier == "cancel" or wb == "canceled")):
        return "cancelled"
    if supplier == "complete" and wb == "canceled":
        return "return_check"
    if supplier == "complete":
        return "transit"
    return "active" if supplier in {"new", "confirm"} else "review"


def fbs_history():
    end = int(datetime.now(timezone.utc).timestamp())
    cursor, seen = 0, set()
    while True:
        time.sleep(0.25)
        response = wb_get("https://marketplace-api.wildberries.ru/api/v3/orders",
                          params={"limit": 1000, "next": cursor, "dateFrom": end - 7*86400, "dateTo": end})
        response.raise_for_status()
        payload = response.json()
        rows = payload["orders"]
        if not isinstance(rows, list):
            raise ValueError("Некорректная история FBS")
        yield from rows
        cursor = payload.get("next")
        if not rows or not cursor:
            return
        if cursor in seen:
            raise ValueError("Повтор страницы WB")
        seen.add(cursor)


def fbs_statuses(ids):
    for start in range(0, len(ids), 500):
        chunk = ids[start:start+500]
        time.sleep(0.25)
        response = wb_post("https://marketplace-api.wildberries.ru/api/v3/orders/status",
                           json={"orders": chunk})
        response.raise_for_status()
        statuses = {int(r["id"]): r for r in response.json()["orders"]}
        if not set(chunk).issubset(statuses):
            raise ValueError("WB вернул неполные статусы FBS")
        for key in chunk:
            yield key, statuses[key]


def sync_fbs_new_orders(supabase=None):
    """Read-only import of new FBS assembly orders; never changes WB order status."""
    if not WB_TOKEN:
        raise RuntimeError("Не задан обязательный секрет WB_TOKEN")
    if supabase is None and not SUPABASE_SERVICE_ROLE_KEY:
        raise RuntimeError("Для FBS-заказов задайте SUPABASE_SERVICE_ROLE_KEY; публичный ключ доступен только на чтение")
    try:
        response = wb_get("https://marketplace-api.wildberries.ru/api/v3/orders/new")
        if response.status_code != 200:
            print(f"❌ FBS-заказы WB: {response.status_code} - {response.text[:200]}")
            return False
        orders = response.json().get("orders")
        if not isinstance(orders, list):
            raise ValueError("WB не вернул список заказов FBS")
        client = supabase or create_client(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
        pending = _rows_in_pages(client.table("wb_fbs_orders").select("id").eq("tracking", True).order("id"))
        current = {int(o["id"]): o for o in orders}
        # Recover orders already moved to assembly between two polls.
        history_failed = False
        try:
            for o in fbs_history():
                current.setdefault(int(o["id"]), o)
        except Exception:
            history_failed = True
            print("История WB недоступна, проверяем новые и открытые заказы")
        current = {i: o for i, o in current.items() if o.get("deliveryType", "fbs") == "fbs"}
        ids = sorted(set(current) | {int(o["id"]) for o in pending})
        rows = []
        # Open orders must still be checked after they leave the seven-day window.
        for key, status in fbs_statuses(ids):
            supplier, wb = status["supplierStatus"], status["wbStatus"]
            fields = {"supplier_status": supplier, "wb_status": wb,
                      "phase": fbs_phase(supplier, wb), "updated_at": now_moscow().isoformat(),
                      "tracking": wb not in {"sold", "canceled_by_client", "defect"} and
                                  fbs_phase(supplier, wb) != "cancelled"}
            if key not in current:
                client.table("wb_fbs_orders").update(fields).eq("id", key).execute()
                continue
            order = current[key]
            order_id = order.get("id")
            if order_id is None:
                continue
            # Не выгружаем адрес, комментарии, штрихкоды, UID корзины и прочие
            # данные клиента — только поля для складской обработки.
            rows.append({
                "id": int(order_id),
                "nm_id": int(order["nmId"]) if order.get("nmId") is not None else None,
                "article": str(order.get("article") or ""),
                "wb_order_key": _wb_order_digest(order["rid"]) if order.get("rid") else None,
                "created_at": order.get("createdAt"),
                # WB monetary fields are integer minor units (x100). Prefer the seller-country conversion.
                "price": round(int(order.get("convertedFinalPrice") if order.get("convertedFinalPrice") is not None else order.get("finalPrice") if order.get("finalPrice") is not None else order.get("price") or 0) / 100, 2),
                "currency_code": int(order.get("convertedCurrencyCode") or order.get("currencyCode") or 643),
                "warehouse_id": int(order["warehouseId"]) if order.get("warehouseId") is not None else None,
                "warehouse_names": order.get("offices") or [],
                **fields,
            })
            if len(rows) == 500:
                client.table("wb_fbs_orders").upsert(rows, on_conflict="id").execute()
                rows = []
        if rows:
            client.table("wb_fbs_orders").upsert(rows, on_conflict="id").execute()
        print(f"Проверено заказов FBS: {len(ids)}")
        return not history_failed
    except Exception as e:
        print(f"❌ Ошибка чтения FBS-заказов: {e}")
        return False

def backfill_fbs_order_keys(client):
    """Link previously imported FBS orders using the documented assembly rid."""
    try:
        cutoff = int((datetime.now(timezone.utc) - timedelta(days=29)).timestamp())
        existing = _rows_in_pages(client.table("wb_fbs_orders").select("id,wb_order_key,created_at"))
        missing = {str(row["id"]) for row in existing if not row.get("wb_order_key")
                   and str(row.get("created_at") or "") >= datetime.fromtimestamp(cutoff, timezone.utc).date().isoformat()}
        if not missing:
            return
        end = int(datetime.now(timezone.utc).timestamp())
        cursor = 0
        seen = set()
        while missing:
            response = wb_get("https://marketplace-api.wildberries.ru/api/v3/orders", params={
                "limit": 1000, "next": cursor, "dateFrom": cutoff, "dateTo": end})
            if response.status_code != 200:
                print(f"⚠️ История FBS недоступна: HTTP {response.status_code}")
                return
            payload = response.json()
            for order in payload.get("orders", []):
                order_id = str(order.get("id"))
                if order_id in missing and order.get("rid"):
                    client.table("wb_fbs_orders").update({"wb_order_key": _wb_order_digest(order["rid"])}).eq("id", order["id"]).execute()
                    missing.remove(order_id)
            cursor = payload.get("next")
            if not cursor or cursor in seen:
                break
            seen.add(cursor)
            time.sleep(0.25)
    except Exception as error:
        # A missing migration or unavailable history must not stop new orders.
        print(f"⚠️ Связь истории FBS не обновлена: {type(error).__name__}")


def _wb_order_digest(srid):
    return hashlib.sha256(("rusich-wb-order:" + str(srid)).encode("utf-8")).hexdigest()

def _wb_order_operation_id(order_key, status):
    digest = hashlib.sha256(f"{order_key}:{status}".encode("utf-8")).digest()
    return int.from_bytes(digest[:8], "big") & ((1 << 52) - 1)

def _canonical_archive_order_status(status):
    # WB may refine a return into a defective return. It is still one returned
    # unit in the archive, so both lifecycle labels share one idempotency key.
    return "return" if str(status) in ("return", "returnDefective") else str(status)

def _rows_in_pages(query, page_size=1000):
    rows = []
    offset = 0
    while True:
        result = query.range(offset, offset + page_size - 1).execute()
        page = result.data or []
        rows.extend(page)
        if len(page) < page_size:
            break
        offset += len(page)
    return rows

def _sync_wb_order_archive(client, orders, now):
    eligible = [row for row in orders if row.get("status") in ("buyout", "return", "returnDefective")]
    if not eligible:
        return 0
    cards = _rows_in_pages(client.table("wb_cards").select("nm_id,vendor_code,title"))
    card_map = {str(card.get("nm_id")): card for card in cards}
    operations = _rows_in_pages(client.table("wb_order_archive_operations").select("*"))
    current_return_keys = {
        _wb_order_digest(row.get("srid"))
        for row in eligible
        if row.get("status") in ("return", "returnDefective") and row.get("srid")
    }
    legacy_defective = [row for row in operations if str(row.get("wb_order_status")) == "returnDefective" and str(row.get("wb_order_key")) in current_return_keys]
    for row in legacy_defective:
        client.table("wb_order_archive_operations").delete().eq("id", row.get("id")).execute()
    if legacy_defective:
        removed_ids = {str(row.get("id")) for row in legacy_defective}
        operations = [row for row in operations if str(row.get("id")) not in removed_ids]
    operation_map = {(str(row.get("wb_order_key")), _canonical_archive_order_status(row.get("wb_order_status"))): row for row in operations}
    outbound = _rows_in_pages(client.table("archive").select("id,channel,productName,cost,dateIso,wbNmId,wbOrderKey").eq("channel", "WB FBS"))
    products = _rows_in_pages(client.table("products").select("id,article,name"))
    products_by_article = {str(item.get("article") or "").strip().casefold(): item for item in products if item.get("article")}
    saved = 0
    for order in eligible:
        srid = str(order.get("srid") or "")
        if not srid:
            continue
        key = _wb_order_digest(srid)
        source_status = str(order.get("status"))
        status = _canonical_archive_order_status(source_status)
        unique = (key, status)
        nm_id = str(order.get("nm_id") or "")
        card = card_map.get(nm_id, {})
        article = str(card.get("vendor_code") or "")
        product = products_by_article.get(article.strip().casefold())
        name = str((product or {}).get("name") or card.get("title") or (article or nm_id or "Товар WB"))
        date_value = order.get("created_at") if status == "buyout" else (order.get("status_updated_at") or order.get("created_at"))
        date_iso = str(date_value or now.isoformat())[:10]
        seller_price = _number_or_none(order.get("seller_price"))
        gross = abs(seller_price) if seller_price is not None and seller_price > 0 else None
        is_return = status != "buyout"
        sale = operation_map.get((key, "buyout"))
        cost = None
        if is_return and sale and sale.get("cost_known") and sale.get("cost") is not None:
            cost = abs(float(sale["cost"]))
        elif not is_return:
            # Only a recorded order key establishes which shipment was sold.
            # Product names and nearby dates can match several different orders.
            candidates = [entry for entry in outbound if str(entry.get("wbOrderKey") or "") == key]
            if len(candidates) == 1 and candidates[0].get("cost") is not None:
                cost = abs(float(candidates[0]["cost"]))
        signed_sum = None if gross is None else -gross if is_return else gross
        signed_cost = -cost if is_return and cost is not None else cost
        signed_profit = None if signed_cost is None or signed_sum is None else signed_sum - signed_cost
        label = "Возврат · брак" if source_status == "returnDefective" else "Возврат" if is_return else "Выкуп"
        record = {
            "id": _wb_order_operation_id(key, status), "wb_order_key": key, "wb_order_status": status,
            "nm_id": nm_id or None, "warehouse_name": order.get("warehouse_name") or order.get("warehouseName"), "product_name": name, "article": article or None,
            "fulfillment": "seller" if order.get("is_mp") is True else "wb" if order.get("is_mp") is False else None,
            "date": date_iso, "qty": 1, "price": signed_sum,
            "sum": signed_sum, "cost": signed_cost, "cost_known": cost is not None,
            "profit": signed_profit, "channel": "Возврат WB" if is_return else "Поставщик WB",
            "note": f"{label} WB · цена продавца до удержаний, не выплата.{'' if cost is not None else ' Себестоимость не сопоставлена с отгрузкой.'}",
            "updated_at": now.isoformat(),
        }
        client.table("wb_order_archive_operations").upsert(record, on_conflict="wb_order_key,wb_order_status").execute()
        operation_map[unique] = record
        saved += 1
    return saved

def sync_order_feed():
    """Store WB order lifecycle privately; publish only aggregates and hashed archive operations."""
    if not WB_TOKEN:
        raise RuntimeError("Не задан обязательный секрет WB_TOKEN")
    if not SUPABASE_SERVICE_ROLE_KEY:
        print("🔒 Лента заказов не сохранена: требуется SUPABASE_SERVICE_ROLE_KEY для закрытой таблицы WB.")
        return False
    client = create_client(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
    now = datetime.now(timezone.utc)
    start = (now - timedelta(days=30)).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    end = now.replace(microsecond=0).isoformat().replace("+00:00", "Z")
    offset = 0
    snapshot_time = None
    saved = 0
    all_orders = []
    limit = 10000
    while True:
        pagination = {"offset": offset, "limit": limit}
        if snapshot_time:
            pagination["snapshotTime"] = snapshot_time
        response = wb_post("https://seller-analytics-api.wildberries.ru/api/analytics/v1/order-feed", json={
            "selectedPeriod": {"start": start, "end": end},
            "pagination": pagination,
        })
        if response.status_code != 200:
            print(f"⚠️ Лента статусов WB: {response.status_code} - {response.text[:200]}")
            return False
        payload = response.json().get("data", {})
        orders = payload.get("orders", []) or []
        snapshot_time = payload.get("snapshotTime") or snapshot_time
        currency = str(payload.get("currency") or "RUB")
        rows = []
        all_orders.extend(orders)
        for order in orders:
            srid = order.get("srid")
            if not srid:
                continue
            # Customer destination and identity are intentionally excluded.
            rows.append({
                "srid": str(srid),
                "nm_id": str(order.get("nmId") or "") or None,
                "chrt_id": str(order.get("chrtId") or "") or None,
                "created_at": order.get("createdAt"),
                "status_updated_at": order.get("updatedAt"),
                "status": str(order.get("status") or "unknown"),
                "cancel_type": order.get("cancelType"),
                "warehouse_name": order.get("warehouseName"),
                "warehouse_region": order.get("warehouseRegion"),
                "is_mp": order.get("isMp"),
                "seller_price": _number_or_none(order.get("sellerPrice")),
                "currency": currency,
                "is_b2b": bool(order.get("isB2b", False)),
                "updated_at": now_moscow().isoformat(),
            })
        for batch_start in range(0, len(rows), 500):
            client.table("wb_order_feed").upsert(rows[batch_start:batch_start + 500], on_conflict="srid").execute()
        saved += len(rows)
        if len(orders) < limit:
            break
        offset += len(orders)
        # WB limits this snapshot-paginated report to one request per minute.
        time.sleep(61)
    # Build a compact non-identifying daily view. The raw srid stays service-role only.
    daily = {}
    for order in all_orders:
        status = str(order.get("status") or "unknown")
        day = str(order.get("updatedAt") or order.get("createdAt") or "")[:10]
        if not day:
            continue
        bucket = daily.setdefault((day, status), {"period_date": day, "status": status, "order_count": 0, "seller_price_sum": 0.0, "updated_at": now_moscow().isoformat()})
        bucket["order_count"] += 1
        bucket["seller_price_sum"] += _number_or_none(order.get("sellerPrice")) or 0
    cutoff = (now - timedelta(days=31)).date().isoformat()
    client.table("wb_order_feed_daily").delete().gte("period_date", cutoff).execute()
    if daily:
        client.table("wb_order_feed_daily").upsert(list(daily.values()), on_conflict="period_date,status").execute()
    operations = _sync_wb_order_archive(client, all_orders, now)
    print(f"✅ Лента заказов WB обновлена: {saved} строк за 30 дней; операций в архив добавлено: {operations}; сумма — цена продавца до удержаний, не выплата.")
    return True

def save_to_supabase(nm_ids, fbs_stocks, fbo_stocks, cards_by_nm=None):
    print("\n⏳ Сохраняем остатки в Supabase...")
    if fbs_stocks is None or fbo_stocks is None:
        print("⚠️ Снимок не сохранён: источник остатков недоступен. Старые значения не затронуты.")
        return False
    try:
        supabase = create_client(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY or SUPABASE_KEY)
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
            supabase = create_client(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY or SUPABASE_KEY)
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
    try:
        # У продавца может быть больше 1000 карточек, поэтому читаем все страницы.
        # offset передаётся числом из API, а пустая страница завершает обход.
        goods = []
        offset = 0
        while True:
            response = wb_get(url, params={"limit": 1000, "offset": offset})
            if response.status_code != 200:
                print(f"⚠️ Цены: {response.status_code} - {response.text[:500]}")
                return
            page = response.json().get("data", {}).get("listGoods", []) or []
            goods.extend(page)
            if len(page) < 1000:
                break
            offset += len(page)

        if not goods:
            print("ℹ️ В ответе нет данных о ценах (список пуст)")
            return

        supabase = create_client(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY or SUPABASE_KEY)
        rows = []
        for good in goods:
            sizes = good.get("sizes", []) or []
            prices = [_number_or_none(size.get("price")) for size in sizes]
            prices = [value for value in prices if value is not None]
            discounted = [_number_or_none(size.get("discountedPrice")) for size in sizes]
            discounted = [value for value in discounted if value is not None]
            nm_id = good.get("nmID")
            if nm_id is None:
                continue
            rows.append({
                "nm_id": str(nm_id),
                "price": min(prices) if prices else 0,
                "discount": good.get("discount", 0),
                "discounted_price": min(discounted) if discounted else 0,
                "club_discount": good.get("clubDiscount", 0),
                "min_price": min(prices) if prices else None,
                "max_price": max(prices) if prices else None,
                "discounted_min_price": min(discounted) if discounted else None,
                "discounted_max_price": max(discounted) if discounted else None,
            })
        for start in range(0, len(rows), 500):
            supabase.table("wb_prices").upsert(rows[start:start + 500], on_conflict="nm_id").execute()
        print(f"✅ Цены сохранены: {len(rows)} записей")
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
            supabase = create_client(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY or SUPABASE_KEY)
            supabase.table("wb_returns").upsert(rows, on_conflict="id").execute()
            print(f"✅ Возвраты сохранены: {len(rows)} записей")
        return rows
    except Exception as e:
        print(f"❌ Ошибка возвратов: {e}")
        return None

def normalize_wb_return_claims(claims):
    """Whitelist non-identifying claim fields; never persist photos, SRID or buyer IDs."""
    rows = []
    for claim in claims or []:
        claim_id = claim.get("id")
        if not claim_id:
            continue
        rows.append({
            "claim_id": str(claim_id),
            "is_archive": bool(claim.get("_is_archive", False)),
            "claim_type": claim.get("claim_type"),
            "status": claim.get("status"),
            "status_ex": claim.get("status_ex"),
            "nm_id": claim.get("nm_id"),
            "product_name": str(claim.get("imt_name") or "")[:300] or None,
            "created_at": claim.get("dt"),
            "updated_at": claim.get("dt_update"),
            "order_at": claim.get("order_dt"),
            "delivery_at": claim.get("delivery_dt"),
            "price": _number_or_none(claim.get("price")),
            "currency_code": str(claim.get("currency_code") or "")[:8] or None,
            "buyer_comment": redact_customer_text(claim.get("user_comment") or "", 2000) or None,
            "seller_comment": redact_customer_text(claim.get("wb_comment") or "", 2000) or None,
            "available_actions": [str(action)[:40] for action in (claim.get("actions") or []) if isinstance(action, str)][:20],
        })
    return rows

def fetch_wb_return_claims():
    """Read-only buyer return claims. Personal identifiers/media are discarded before persistence."""
    if not SUPABASE_SERVICE_ROLE_KEY:
        print("🔒 Заявки возвратов покупателей не сохранены: нет service-role ключа.")
        return False
    client = create_client(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
    url = "https://returns-api.wildberries.ru/api/v1/claims"
    all_claims = []
    try:
        account_type = _wb_token_account_type()
        # A Base token is limited to one call/hour. Alternate active/archive and
        # continue a large page on that side on its next scheduled turn.
        conservative_rate = account_type not in (3, 4)
        archive_states = (bool(now_moscow().hour % 2),) if conservative_rate else (False, True)
        for is_archive in archive_states:
            state_key = f"return_claims_offset_{'archive' if is_archive else 'active'}"
            offset = int(_private_state(client, state_key) or 0) if conservative_rate else 0
            while True:
                response = wb_get(url, params={"is_archive": str(is_archive).lower(), "limit": 200, "offset": offset})
                if response.status_code != 200:
                    print(f"⚠️ Заявки покупателей на возврат недоступны: {response.status_code} - {response.text[:200]}")
                    return False
                payload = response.json() or {}
                claims = payload.get("claims", []) if isinstance(payload, dict) else []
                all_claims.extend({**claim, "_is_archive": is_archive} for claim in claims)
                offset += len(claims)
                total = int(payload.get("total", offset) or offset)
                if conservative_rate:
                    _set_private_state(client, state_key, 0 if not claims or offset >= total else offset)
                    break
                if not claims or offset >= total:
                    break
                time.sleep(3.1)
        rows = normalize_wb_return_claims(all_claims)
        for index in range(0, len(rows), 500):
            client.table("wb_return_claims").upsert(rows[index:index + 500], on_conflict="claim_id").execute()
        print(f"✅ Заявки возвратов покупателей сохранены: {len(rows)}; персональные ID, фото и видео отброшены.")
        return True
    except Exception as error:
        print(f"❌ Ошибка загрузки заявок возвратов: {error}")
        return False

def normalize_fbw_supply(supply):
    supply_id = supply.get("supplyID")
    preorder_id = supply.get("preorderID")
    if supply_id is None and preorder_id is None:
        return None
    is_preorder = supply_id is None
    identifier = preorder_id if is_preorder else supply_id
    ref = ("preorder:" if is_preorder else "supply:") + str(identifier)
    return {
        "supply_ref": ref,
        "supply_id": supply_id,
        "preorder_id": preorder_id,
        "is_preorder": is_preorder,
        "status_id": supply.get("statusID"),
        "created_at": supply.get("createDate"),
        "planned_at": supply.get("supplyDate"),
        "shipped_at": supply.get("factDate"),
        "updated_at": supply.get("updatedDate"),
        "warehouse_name": str(supply.get("warehouseName") or "")[:200] or None,
        "quantity": supply.get("quantity") or 0,
        "accepted_quantity": supply.get("acceptedQuantity") or 0,
        "discrepancies": supply.get("discrepancies") or 0,
        "box_type_id": supply.get("boxTypeID"),
    }

def _fbw_items_payload(payload):
    if isinstance(payload, list):
        return payload
    if isinstance(payload, dict):
        for key in ("goods", "items", "data"):
            if isinstance(payload.get(key), list):
                return payload[key]
    return []

def fetch_fbw_supplies():
    """Read-only FBW supply tracking. Never creates or edits WB supply drafts."""
    if not SUPABASE_SERVICE_ROLE_KEY:
        print("🔒 Поставки FBW не сохранены: нет service-role ключа.")
        return False
    client = create_client(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
    list_url = "https://supplies-api.wildberries.ru/api/v1/supplies"
    try:
        supplies = []
        offset = 0
        while True:
            response = wb_post(list_url, json={"limit": 1000, "offset": offset})
            if response.status_code != 200:
                print(f"⚠️ Поставки FBW недоступны: {response.status_code} - {response.text[:200]}")
                return False
            payload = response.json()
            page = payload if isinstance(payload, list) else payload.get("supplies", payload.get("data", []))
            if not isinstance(page, list):
                print("⚠️ WB вернул неизвестный формат списка FBW-поставок.")
                return False
            supplies.extend(page)
            offset += len(page)
            if len(page) < 1000:
                break
            time.sleep(2.1)

        supply_rows = [row for row in (normalize_fbw_supply(item) for item in supplies) if row]
        for index in range(0, len(supply_rows), 500):
            client.table("wb_fbw_supplies").upsert(supply_rows[index:index + 500], on_conflict="supply_ref").execute()

        # Personal/service tokens allow up to 30/min. Base tokens allow two/hour,
        # so they only receive the list call here instead of a flood of details.
        hydrate_limit = 10 if _wb_token_account_type() in (3, 4) else 0
        hydrate = sorted(
            (row for row in supply_rows if row["supply_id"] is not None),
            key=lambda row: row.get("updated_at") or row.get("created_at") or "",
            reverse=True,
        )[:hydrate_limit]
        items_written = 0
        for supply in hydrate:
            supply_id = supply["supply_id"]
            detail_url = f"https://supplies-api.wildberries.ru/api/v1/supplies/{supply_id}"
            time.sleep(2.1)
            detail_response = wb_get(detail_url)
            if detail_response.status_code != 200:
                # Some list entries are still preorder records or have aged out.
                continue
            detail = detail_response.json() or {}
            detail_fields = {
                key: detail.get(source) for key, source in {
                    "warehouse_name": "warehouseName", "actual_warehouse_name": "actualWarehouseName",
                    "transit_warehouse_name": "transitWarehouseName", "quantity": "quantity",
                    "accepted_quantity": "acceptedQuantity", "unloading_quantity": "unloadingQuantity",
                    "ready_for_sale_quantity": "readyForSaleQuantity", "corrected_quantity": "correctedQuantity",
                    "discrepancies": "discrepancies", "acceptance_cost": "acceptanceCost",
                    "reject_reason": "rejectReason",
                }.items() if detail.get(source) is not None
            }
            if detail_fields:
                client.table("wb_fbw_supplies").update(detail_fields).eq("supply_ref", supply["supply_ref"]).execute()
            offset = 0
            while True:
                time.sleep(2.1)
                goods_response = wb_get(detail_url + "/goods", params={"limit": 1000, "offset": offset})
                if goods_response.status_code != 200:
                    break
                goods = _fbw_items_payload(goods_response.json())
                item_rows = []
                for item in goods:
                    safe = {"supply_ref": supply["supply_ref"], "nm_id": item.get("nmID"),
                        "vendor_code": str(item.get("vendorCode") or "")[:100] or None,
                        "barcode": str(item.get("barcode") or "")[:100] or None,
                        "tech_size": str(item.get("techSize") or "")[:40] or None,
                        "quantity": item.get("quantity") or 0,
                        "accepted_quantity": item.get("acceptedQuantity") or 0,
                        "unloading_quantity": item.get("unloadingQuantity") or 0,
                        "ready_for_sale_quantity": item.get("readyForSaleQuantity") or 0,
                        "corrected_quantity": item.get("correctedQuantity") or 0}
                    key_data = "|".join(str(safe.get(field) or "") for field in ("supply_ref", "nm_id", "vendor_code", "barcode", "tech_size"))
                    safe["item_key"] = hashlib.sha256(key_data.encode("utf-8")).hexdigest()
                    item_rows.append(safe)
                for index in range(0, len(item_rows), 500):
                    client.table("wb_fbw_supply_items").upsert(item_rows[index:index + 500], on_conflict="item_key").execute()
                items_written += len(item_rows)
                offset += len(goods)
                if len(goods) < 1000:
                    break
        print(f"✅ Поставки FBW: {len(supply_rows)}; подробные позиции свежих поставок: {items_written}.")
        return True
    except Exception as error:
        print(f"❌ Ошибка загрузки поставок FBW: {error}")
        return False

def _normalize_stock_history_csv(blob):
    """Extract only inventory fields from the WB ZIP/CSV; drop unknown columns."""
    with zipfile.ZipFile(io.BytesIO(blob)) as archive:
        candidates = [name for name in archive.namelist() if name.lower().endswith(".csv") and not name.startswith("__MACOSX/")]
        if not candidates:
            return []
        content = archive.read(candidates[0])
    decoded = None
    for encoding in ("utf-8-sig", "cp1251"):
        try:
            decoded = content.decode(encoding)
            break
        except UnicodeDecodeError:
            continue
    if decoded is None:
        raise ValueError("Неизвестная кодировка CSV истории остатков WB")
    sample = decoded[:4096]
    try:
        dialect = csv.Sniffer().sniff(sample, delimiters=";,\t")
    except csv.Error:
        dialect = csv.excel
    reader = csv.DictReader(io.StringIO(decoded), dialect=dialect)
    aliases = {
        "nm_id": ("nmid", "нм", "артикул wb"), "vendor_code": ("vendorcode", "supplierarticle", "артикул продавца"),
        "brand_name": ("brandname", "бренд"), "subject_name": ("subjectname", "предмет"),
        "warehouse_name": ("warehousename", "склад"), "region_name": ("regionname", "регион"),
        "tech_size": ("techsize", "размер"), "barcode": ("barcode", "баркод"),
        "snapshot_date": ("date", "dt", "snapshotdate", "дата"), "quantity": ("quantity", "stockcount", "остаток"),
        "in_way_to_client": ("inwaytoclient", "впутикклиенту"), "in_way_from_client": ("inwayfromclient", "впутиотклиента"),
    }
    def norm(text):
        return re.sub(r"[^a-zа-я0-9]", "", str(text or "").lower())
    rows = []
    for source in reader:
        values = {norm(key): value for key, value in source.items() if key is not None}
        row = {}
        for target, names in aliases.items():
            value = next((values.get(norm(name)) for name in names if values.get(norm(name)) not in (None, "")), None)
            if value is not None:
                row[target] = value.strip() if isinstance(value, str) else value
        if not row.get("nm_id"):
            continue
        try:
            row["nm_id"] = int(float(str(row["nm_id"]).replace(",", ".")))
        except (ValueError, TypeError):
            continue
        for field in ("quantity", "in_way_to_client", "in_way_from_client"):
            try: row[field] = float(str(row.get(field) or 0).replace(",", "."))
            except (ValueError, TypeError): row[field] = 0
        raw_date = str(row.get("snapshot_date") or "")[:10]
        try: row["snapshot_date"] = datetime.strptime(raw_date, "%Y-%m-%d").date().isoformat()
        except ValueError: row["snapshot_date"] = now_moscow().date().isoformat()
        identity = "|".join(str(row.get(field) or "") for field in ("snapshot_date", "nm_id", "warehouse_name", "tech_size", "barcode"))
        row["row_key"] = hashlib.sha256(identity.encode("utf-8")).hexdigest()
        rows.append(row)
    return rows

def fetch_stock_history_csv():
    """Daily, resumable stock-history CSV collector. This report is available without Jam."""
    if not SUPABASE_SERVICE_ROLE_KEY:
        print("🔒 История остатков CSV не сохранена: нет service-role ключа.")
        return False
    client = create_client(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
    today = now_moscow().date()
    start = today - timedelta(days=89)
    # One report per day respects the strictest base-token hourly create limit;
    # alternating WB/merchant stock types covers both models over time.
    stock_type = "wb" if today.toordinal() % 2 == 0 else "mp"
    report_id = str(uuid.uuid5(uuid.NAMESPACE_URL, f"rusich-stock-history-{stock_type}-{today.isoformat()}"))
    base = "https://seller-analytics-api.wildberries.ru/api/v2/nm-report/downloads"
    try:
        if _private_state(client, "stock_history_csv_completed") == today.isoformat():
            print("ℹ️ История остатков CSV за сегодня уже загружена.")
            return True
        listing = wb_get(base, params={"filter[downloadIds]": report_id})
        if listing.status_code != 200:
            print(f"⚠️ Статус истории остатков WB: {listing.status_code} - {listing.text[:200]}")
            return False
        payload = listing.json() or {}
        reports = payload.get("data", []) if isinstance(payload, dict) else payload
        report = next((item for item in reports if str(item.get("id")) == report_id), None)
        if report is None:
            if _private_state(client, "stock_history_csv_report") == report_id:
                print("⏳ Задание истории остатков создано, ждём появления статуса WB.")
                return True
            created = wb_post(base, json={"id": report_id, "reportType": "STOCK_HISTORY_DAILY_CSV", "userReportName": "РУСИЧЪ — история остатков", "params": {
                "currentPeriod": {"start": start.isoformat(), "end": today.isoformat()}, "stockType": stock_type, "skipDeletedNm": False,
            }})
            if created.status_code not in (200, 201, 202):
                print(f"⚠️ Не удалось запустить CSV истории остатков: {created.status_code} - {created.text[:250]}")
                return False
            _set_private_state(client, "stock_history_csv_report", report_id)
            print(f"⏳ CSV истории остатков ({stock_type}) сформируется в следующей синхронизации.")
            return True
        status = str(report.get("status") or "").upper()
        if status != "SUCCESS":
            if status in ("FAILED", "ERROR"):
                retry = wb_post(base + "/retry", json={"downloadId": report_id})
                if retry.status_code not in (200, 201, 202):
                    print(f"⚠️ Повторная генерация истории остатков не запущена: {retry.status_code} - {retry.text[:200]}")
                    return False
                print("🔁 WB повторно формирует CSV истории остатков после ошибки.")
                return True
            print(f"⏳ CSV истории остатков WB: {status or 'ожидание'}; повторим при следующем запуске.")
            return True
        download = wb_get(base + "/file/" + report_id)
        if download.status_code != 200:
            print(f"⚠️ Архив истории остатков недоступен: {download.status_code} - {download.text[:200]}")
            return False
        rows = _normalize_stock_history_csv(download.content)
        for index in range(0, len(rows), 500):
            client.table("wb_stock_history").upsert(rows[index:index + 500], on_conflict="row_key").execute()
        _set_private_state(client, "stock_history_csv_completed", today.isoformat())
        print(f"✅ История остатков WB сохранена: {len(rows)} строк, период {start} — {today}.")
        return True
    except Exception as error:
        print(f"❌ Ошибка истории остатков WB: {error}")
        return False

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

        history_start, history_end, next_cursor = _next_history_window(private_sb, "advertising_backfill_next")
        today = now_moscow().date()
        current_start = today - timedelta(days=30)
        windows = [(current_start, today)]
        # Serve live decisions immediately while the bounded monthly backfill
        # walks from the first date supported by WB. Overlap is already covered
        # by the rolling window, so don't spend the API quota twice on it.
        if history_start < current_start:
            backfill_end = min(history_end, current_start - timedelta(days=1))
            if history_start <= backfill_end:
                windows.append((history_start, backfill_end))
        rows = []
        batches = [campaign_ids[index:index + 50] for index in range(0, len(campaign_ids), 50)]
        request_index = 0
        for begin_date, end_date in windows:
            for batch in batches:
                if request_index:
                    time.sleep(20)
                request_index += 1
                stats = wb_get(
                    "https://advert-api.wildberries.ru/api/advert/v4/fullstats",
                    params={"advertIds": ",".join(map(str, batch)), "beginDate": begin_date.isoformat(), "endDate": end_date.isoformat()},
                )
                if stats.status_code != 200:
                    print(f"⚠️ Реклама за {begin_date} — {end_date}: {stats.status_code} - {stats.text[:200]}")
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
        unique_rows = {}
        for row in rows:
            unique_rows.setdefault((row["advert_id"], row["nm_id"], row["date"], row["placement"], row["conversion_type"]), row)
        rows = list(unique_rows.values())
        for start in range(0, len(rows), 500):
            private_sb.table("wb_advertising_metrics").upsert(
                rows[start:start + 500],
                on_conflict="advert_id,nm_id,date,placement,conversion_type",
            ).execute()
        _set_private_state(private_sb, "advertising_backfill_next", next_cursor)
        print(f"✅ Статистика рекламы сохранена: {len(rows)} строк; актуальное окно {current_start} — {today}; бэкфилл {history_start} — {history_end}.")
        return True
    except Exception as e:
        print(f"❌ Ошибка статистики рекламы: {e}")
        return False

def fetch_promotion_financials():
    """Read-only Promotion account, campaign budgets, daily limits and histories."""
    if not WB_TOKEN:
        raise RuntimeError("Не задан обязательный секрет WB_TOKEN")
    if not SUPABASE_SERVICE_ROLE_KEY:
        print("🔒 Финансы продвижения не сохранены: нужен SUPABASE_SERVICE_ROLE_KEY.")
        return False
    client = create_client(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
    today = now_moscow().date()
    start = today - timedelta(days=30)
    end = today
    now = now_moscow().isoformat()
    ok = True

    balance_response = wb_get("https://advert-api.wildberries.ru/adv/v1/balance")
    if balance_response.status_code == 200:
        balance = balance_response.json()
        client.table("wb_promotion_balances").insert({
            "snapshot_at": now, "currency": str(balance.get("currency") or "RUB"),
            "balance": _number_or_none(balance.get("balance")) or 0,
            "settlement_net": _number_or_none(balance.get("net")) or 0,
            "bonus": _number_or_none(balance.get("bonus")) or 0,
            "cashbacks": balance.get("cashbacks") or [],
        }).execute()
    else:
        print(f"⚠️ Баланс продвижения: {balance_response.status_code} - {balance_response.text[:180]}")
        ok = False

    campaign_response = wb_get("https://advert-api.wildberries.ru/adv/v1/promotion/count")
    campaign_ids = set()
    if campaign_response.status_code == 200:
        for group in campaign_response.json().get("adverts", []):
            for item in group.get("advert_list", []):
                try:
                    campaign_ids.add(int(item.get("advertId")))
                except (TypeError, ValueError):
                    continue
    else:
        print(f"⚠️ ID рекламных кампаний: {campaign_response.status_code} - {campaign_response.text[:180]}")
        ok = False

    ids = sorted(campaign_ids)
    for offset in range(0, len(ids), 50):
        batch = ids[offset:offset + 50]
        response = wb_post("https://advert-api.wildberries.ru/api/advert/v2/budget", json={"advertIds": batch})
        if response.status_code != 200:
            print(f"⚠️ Остатки бюджетов кампаний: {response.status_code} - {response.text[:180]}")
            ok = False
            continue
        payload = response.json()
        items = payload.get("adverts", []) if isinstance(payload, dict) else payload
        rows = [{"advert_id": int(item["advertId"]), "currency": item.get("currency") or "RUB", "budget_total": _number_or_none(item.get("total")) or 0, "updated_at": now} for item in items or [] if item.get("advertId") is not None]
        if rows:
            client.table("wb_promotion_budgets").upsert(rows, on_conflict="advert_id").execute()

    # WB daily caps are defined only for CPC campaigns. Passing a mixed CPM/CPC
    # batch makes the entire request fail with 400, hiding the usable CPC caps.
    cpc_ids = []
    campaign_types_ok = True
    for offset in range(0, len(ids), 50):
        details = wb_get("https://advert-api.wildberries.ru/api/advert/v3/adverts", params={"advertIds": ",".join(map(str, ids[offset:offset + 50]))})
        if details.status_code == 200:
            payload = details.json()
            campaigns = payload.get("adverts", []) if isinstance(payload, dict) else payload
            cpc_ids.extend(int(item["advertId"]) for item in campaigns or [] if item.get("advertId") is not None and str(((item.get("settings") or {}).get("paymentType") or "")).lower() == "cpc")
        else:
            print(f"ℹ️ Типы рекламных кампаний для дневных лимитов недоступны: {details.status_code} - {details.text[:180]}")
            campaign_types_ok = False
            break

    # Read-only endpoint is available only to Personal/Service tokens. A 403
    # means this token type cannot expose daily caps; no write endpoint is called.
    for offset in range(0, len(cpc_ids) if campaign_types_ok else 0, 100):
        batch = cpc_ids[offset:offset + 100]
        response = wb_get("https://advert-api.wildberries.ru/api/advert/v0/daily-limits", params={"advertIds": ",".join(map(str, batch))})
        if response.status_code == 403:
            print("ℹ️ Настройки дневных рекламных лимитов недоступны этому типу токена.")
            break
        if response.status_code != 200:
            print(f"⚠️ Дневные лимиты рекламы: {response.status_code} - {response.text[:180]}")
            ok = False
            continue
        items = response.json().get("adverts", [])
        rows = [{
            "advert_id": int(item["advertId"]), "enabled": bool(item.get("enabled")),
            "daily_limit_minor": int(item.get("dailyLimit") or 0), "spent_today_minor": int(item.get("spentToday") or 0),
            "currency": item.get("currency") or "RUB", "carry_over_enabled": bool(item.get("carryOverEnabled")),
            "valid": bool(item.get("valid", True)), "required_limit_minor": int(item.get("requiredLimit") or 0),
            "updated_at": now,
        } for item in items if item.get("advertId") is not None]
        if rows:
            client.table("wb_promotion_daily_limits").upsert(rows, on_conflict="advert_id").execute()

    for endpoint, table, kind in (
        ("https://advert-api.wildberries.ru/adv/v1/upd", "wb_promotion_spend", "spend"),
        ("https://advert-api.wildberries.ru/adv/v1/payments", "wb_promotion_topups", "topup"),
    ):
        response = wb_get(endpoint, params={"from": start.isoformat(), "to": end.isoformat()})
        if response.status_code == 204:
            continue
        if response.status_code != 200:
            print(f"⚠️ История {kind} рекламы: {response.status_code} - {response.text[:180]}")
            ok = False
            continue
        payload = response.json()
        items = payload if isinstance(payload, list) else payload.get("data", [])
        rows = []
        for item in items or []:
            if kind == "spend":
                identity = "|".join(str(item.get(field) or "") for field in ("updNum", "updTime", "advertId", "updSum"))
                rows.append({
                    "event_id": hashlib.sha256(identity.encode("utf-8")).hexdigest(),
                    "event_at": item.get("updTime"), "advert_id": item.get("advertId"),
                    "campaign_name": item.get("campName"), "amount": _number_or_none(item.get("updSum")) or 0,
                    "currency": "RUB", "payment_type": item.get("paymentType"), "advert_type": item.get("advertType"),
                    "advert_status": item.get("advertStatus"), "updated_at": now,
                })
            else:
                identity = str(item.get("id") or hashlib.sha256(str(item).encode("utf-8")).hexdigest())
                rows.append({
                    "event_id": identity, "event_at": item.get("date"),
                    "amount": _number_or_none(item.get("sum")) or 0, "currency": item.get("currency") or "RUB",
                    "payment_type": item.get("type"), "status_id": item.get("statusId"), "card_status": item.get("cardStatus"),
                    "updated_at": now,
                })
        for chunk in range(0, len(rows), 500):
            client.table(table).upsert(rows[chunk:chunk + 500], on_conflict="event_id").execute()
    print(f"✅ Read-only данные продвижения обработаны: кампаний {len(ids)}, период расходов/пополнений {start} — {end}.")
    return ok

def normalize_customer_service_records(items, record_type):
    """Keep only buyer-facing content and product context; never names/contact/order IDs."""
    rows = []
    for item in items or []:
        identity = str(item.get("id") or "").strip()
        if not identity:
            continue
        product = item.get("productDetails") or {}
        answer = item.get("answer") or {}
        body = redact_customer_text(item.get("text"), 12000)
        rows.append({
            "record_hash": hashlib.sha256(("rusich-customer-record:" + record_type + ":" + identity).encode("utf-8")).hexdigest(),
            "record_type": record_type,
            "created_at": item.get("createdDate"),
            "nm_id": product.get("nmId"),
            "vendor_code": product.get("supplierArticle"),
            "product_name": product.get("productName"),
            "rating": item.get("productValuation"),
            "is_answered": bool(str(answer.get("text") or "").strip()),
            "body": body,
            "pros": redact_customer_text(item.get("pros"), 4000) or None,
            "cons": redact_customer_text(item.get("cons"), 4000) or None,
            "seller_answer": redact_customer_text(answer.get("text"), 12000) or None,
            "updated_at": now_moscow().isoformat(),
        })
    return rows


def normalize_buyer_chat_message_event(event, current_day):
    """Prepare one read-only buyer-chat event without retaining raw chat/event IDs."""
    message = event.get("message") or {}
    sender = str(event.get("sender") or "").lower()
    if event.get("eventType") != "message" or sender not in ("client", "seller"):
        return None
    identity = str(event.get("eventID") or "")
    chat_id = str(event.get("chatID") or "")
    if not identity:
        identity = chat_id + ":" + str(event.get("addTimestamp") or message.get("addTimestamp") or "")
    if not identity.strip(":"):
        return None
    timestamp = event.get("addTimestamp") or message.get("addTimestamp")
    try:
        event_day = datetime.fromtimestamp(int(timestamp) / 1000, tz=timezone.utc).astimezone(MOSCOW_TZ).date().isoformat()
    except (TypeError, ValueError, OSError):
        event_day = current_day
    return {
        "event_hash": hashlib.sha256(("rusich-buyer-chat-event:" + identity).encode("utf-8")).hexdigest(),
        "event_date": event_day,
        "chat_hash": hashlib.sha256(("rusich-buyer-chat:" + chat_id).encode("utf-8")).hexdigest()[:20] if chat_id else None,
        "sender": sender,
        "message_text": redact_customer_text(message.get("text"), 12000) or None,
    }


def redact_customer_text(value, max_length):
    """Redact obvious contact details and long personal/order numbers in buyer text."""
    if value is None:
        return None
    text = str(value)
    text = re.sub(r"(?i)\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b", "[email скрыт]", text)
    text = re.sub(r"(?<!\w)(?:\+?7|8)[\s().-]*(?:\d[\s().-]*){10}(?!\d)", "[телефон скрыт]", text)
    text = re.sub(r"(?<!\d)\d{10,}(?!\d)", "[длинный номер скрыт]", text)
    return text[:max_length]


def fetch_customer_service_counts():
    """Store safe aggregates and private read-only buyer messages without identities."""
    if not WB_TOKEN:
        raise RuntimeError("Не задан обязательный секрет WB_TOKEN")
    if not SUPABASE_SERVICE_ROLE_KEY:
        print("🔒 Сводка отзывов и вопросов не сохранена: нужен SUPABASE_SERVICE_ROLE_KEY.")
        return False
    client = create_client(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
    endpoints = {
        "questions": "https://feedbacks-api.wildberries.ru/api/v1/questions/count-unanswered",
        "feedbacks": "https://feedbacks-api.wildberries.ru/api/v1/feedbacks/count-unanswered",
        "new": "https://feedbacks-api.wildberries.ru/api/v1/new-feedbacks-questions",
    }
    payloads = {}
    for key, endpoint in endpoints.items():
        response = wb_get(endpoint)
        if response.status_code != 200:
            print(f"ℹ️ Сводка покупательских обращений недоступна ({key}): {response.status_code} - {response.text[:160]}")
            return False
        payloads[key] = response.json().get("data", {})
        time.sleep(0.35)

    # Read-only queue: one request per endpoint/hour to respect the stricter
    # Base-token quota (5 requests/hour across Questions & Feedback methods).
    queues = [
        ("question", "https://feedbacks-api.wildberries.ru/api/v1/questions", {"isAnswered": "false", "take": 1000, "skip": 0, "order": "dateDesc"}, "questions"),
        ("feedback", "https://feedbacks-api.wildberries.ru/api/v1/feedbacks", {"isAnswered": "false", "take": 1000, "skip": 0, "order": "dateDesc"}, "feedbacks"),
    ]
    for record_type, endpoint, params, list_key in queues:
        try:
            response = wb_get(endpoint, params=params)
            if response.status_code == 200:
                data = response.json().get("data", {}) or {}
                rows = normalize_customer_service_records(data.get(list_key) or [], record_type)
                for start in range(0, len(rows), 500):
                    client.table("wb_customer_service_records").upsert(rows[start:start + 500], on_conflict="record_hash").execute()
                print(f"✅ WB {record_type}: обновлено {len(rows)} неотвеченных записей.")
            else:
                print(f"ℹ️ Список WB {record_type} недоступен: {response.status_code} - {response.text[:160]}")
        except Exception as error:
            print(f"ℹ️ Список WB {record_type} временно не обновлён: {error}")
        time.sleep(0.35)
    questions = payloads["questions"] if isinstance(payloads["questions"], dict) else {}
    feedbacks = payloads["feedbacks"] if isinstance(payloads["feedbacks"], dict) else {}
    new = payloads["new"] if isinstance(payloads["new"], dict) else {}
    current_day = now_moscow().date().isoformat()
    chat_next_cursor = None
    record = {
        "period_date": current_day,
        "questions_unanswered": int(questions.get("countUnanswered") or 0),
        "questions_unanswered_today": int(questions.get("countUnansweredToday") or 0),
        "feedbacks_unanswered": int(feedbacks.get("countUnanswered") or 0),
        "feedbacks_unanswered_today": int(feedbacks.get("countUnansweredToday") or 0),
        "has_new_questions": bool(new.get("hasNewQuestions")),
        "has_new_feedbacks": bool(new.get("hasNewFeedbacks")),
        "updated_at": now_moscow().isoformat(),
    }

    # Store only private read-only event text with hashed event/chat IDs; never
    # persist WB chat IDs, buyer names or reply signatures.
    chat_cursor_key = "buyer_chat_events_next_v2"
    chat_cursor = _private_state(client, chat_cursor_key)
    chat_params = {"next": chat_cursor} if chat_cursor else None
    try:
        chat_response = wb_get("https://buyer-chat-api.wildberries.ru/api/v1/seller/events", params=chat_params)
    except Exception as error:
        chat_response = None
        print(f"ℹ️ Счётчик чатов покупателей временно недоступен: {error}")
    if chat_response is not None and chat_response.status_code == 200:
        chat_payload = chat_response.json()
        chat_result = chat_payload.get("result") or (chat_payload.get("data") or {}).get("result") or {}
        events = chat_result.get("events", []) or []
        candidates = []
        for event in events:
            normalized = normalize_buyer_chat_message_event(event, current_day)
            if normalized:
                candidates.append(normalized)
        new_by_day = {}
        private_chat_columns_available = True
        for start in range(0, len(candidates), 200):
            chunk = candidates[start:start + 200]
            hashes = [item["event_hash"] for item in chunk]
            existing = _rows_in_pages(client.table("wb_buyer_chat_event_digests").select("event_hash").in_("event_hash", hashes)) if hashes else []
            known = {row["event_hash"] for row in existing}
            try:
                client.table("wb_buyer_chat_event_digests").upsert(chunk, on_conflict="event_hash").execute()
            except Exception as error:
                message = str(error).lower()
                schema_missing = "column" in message and ("does not exist" in message or "schema cache" in message or "not found" in message)
                if not schema_missing:
                    raise
                private_chat_columns_available = False
                legacy_buyer_rows = [{"event_hash": item["event_hash"], "event_date": item["event_date"]} for item in chunk if item["sender"] == "client"]
                if legacy_buyer_rows:
                    client.table("wb_buyer_chat_event_digests").upsert(legacy_buyer_rows, on_conflict="event_hash").execute()
                print(f"🔒 Детальная лента WB-чата ждёт приватную миграцию; безопасные счётчики сохранены: {error}")
            fresh = [item for item in chunk if item["event_hash"] not in known]
            for item in fresh:
                if item["sender"] == "client":
                    new_by_day[item["event_date"]] = new_by_day.get(item["event_date"], 0) + 1
        event_days = set(new_by_day) | {item["event_date"] for item in candidates} | {current_day}
        for event_day in event_days:
            day_query = client.table("wb_buyer_chat_event_digests").select("event_hash").eq("event_date", event_day)
            if private_chat_columns_available:
                day_query = day_query.eq("sender", "client")
            day_digests = _rows_in_pages(day_query)
            count_row = {
                "period_date": event_day,
                "incoming_buyer_messages": len(day_digests),
                "updated_at": now_moscow().isoformat(),
            }
            if event_day == current_day:
                record["incoming_buyer_messages"] = count_row["incoming_buyer_messages"]
            else:
                client.table("wb_customer_service_summary").upsert(count_row, on_conflict="period_date").execute()
        chat_next_cursor = chat_result.get("next")
        digest_cutoff = (now_moscow().date() - timedelta(days=365)).isoformat()
        client.table("wb_buyer_chat_event_digests").delete().lt("event_date", digest_cutoff).execute()
    else:
        if chat_response is not None:
            print(f"ℹ️ Счётчик чатов покупателей недоступен: {chat_response.status_code} - {chat_response.text[:160]}")
        previous = client.table("wb_customer_service_summary").select("incoming_buyer_messages").eq("period_date", current_day).limit(1).execute().data or []
        record["incoming_buyer_messages"] = int(previous[0].get("incoming_buyer_messages") or 0) if previous else 0
    client.table("wb_customer_service_summary").upsert(record, on_conflict="period_date").execute()
    if chat_next_cursor is not None and (chat_response is None or chat_response.status_code != 200 or not candidates or private_chat_columns_available):
        _set_private_state(client, chat_cursor_key, chat_next_cursor)
    print("✅ Обновлены сводки и приватная очередь покупательских вопросов, отзывов и сообщений без имён и контактов.")
    return True

def _statistics_datetime(value):
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=MOSCOW_TZ)
        return parsed
    except ValueError:
        return None

def _dedupe_statistics_rows(rows):
    """Keep the newest WB snapshot for each conflict key before bulk upsert."""
    unique = {}
    for row in rows:
        key = (row["source"], row["srid_hash"])
        previous = unique.get(key)
        if previous is None or (row.get("last_change_at") or "") >= (previous.get("last_change_at") or ""):
            unique[key] = row
    return list(unique.values())

def fetch_statistics_reports():
    """Store preliminary daily aggregates from Statistics Main Reports only."""
    if not WB_TOKEN:
        raise RuntimeError("Не задан обязательный секрет WB_TOKEN")
    if not SUPABASE_SERVICE_ROLE_KEY:
        print("🔒 Сводки Statistics API не сохранены: нужен SUPABASE_SERVICE_ROLE_KEY.")
        return False
    client = create_client(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
    cutoff = now_moscow() - timedelta(days=89)
    ok = True
    for source in ("orders", "sales"):
        key = f"statistics_{source}_last_change"
        cursor = _private_state(client, key)
        start = _statistics_datetime(cursor) if cursor else cutoff.replace(hour=0, minute=0, second=0, microsecond=0)
        if start is None or start < cutoff:
            start = cutoff
        response = wb_get(
            f"https://statistics-api.wildberries.ru/api/v1/supplier/{source}",
            params={"dateFrom": start.isoformat(timespec="seconds"), "flag": 0},
        )
        if response.status_code != 200:
            print(f"ℹ️ Основной отчёт Statistics ({source}) недоступен: {response.status_code} - {response.text[:180]}")
            ok = False
            continue
        items = response.json() or []
        rows = []
        latest = start
        for item in items:
            srid = item.get("srid")
            changed = _statistics_datetime(item.get("lastChangeDate"))
            if changed and changed > latest:
                latest = changed
            if not srid:
                continue
            event_date = str(item.get("date") or "")[:10]
            if not event_date:
                continue
            amount = item.get("finishedPrice")
            if amount in (None, ""):
                amount = item.get("priceWithDisc")
            rows.append({
                "source": source,
                "srid_hash": hashlib.sha256(("rusich-statistics:" + str(srid)).encode("utf-8")).hexdigest(),
                "event_date": event_date,
                "last_change_at": changed.isoformat() if changed else None,
                "nm_id": str(item.get("nmId") or "") or None,
                "supplier_article": str(item.get("supplierArticle") or "") or None,
                "warehouse_type": str(item.get("warehouseType") or "") or None,
                "preliminary_price": _number_or_none(amount),
                "is_cancel": bool(item.get("isCancel", False)),
                "is_return": bool(item.get("isReturn", False)),
                "updated_at": now_moscow().isoformat(),
            })
        # WB can return the same srid more than once in a response when its
        # status changed. Postgres rejects duplicate keys in one upsert batch.
        rows = _dedupe_statistics_rows(rows)
        for offset in range(0, len(rows), 500):
            client.table("wb_statistics_rows").upsert(rows[offset:offset + 500], on_conflict="source,srid_hash").execute()
        # A small overlap prevents loss when WB updates several rows at the same timestamp.
        next_start = max(cutoff, latest - timedelta(seconds=2))
        _set_private_state(client, key, next_start.isoformat(timespec="seconds"))
        print(f"✅ Statistics {source}: получено {len(rows)} строк изменений с {start.isoformat(timespec='seconds')}.")
        time.sleep(61)

    private_rows = _rows_in_pages(client.table("wb_statistics_rows").select("source,event_date,preliminary_price,is_cancel,is_return").gte("event_date", cutoff.date().isoformat()))
    daily = {}
    for row in private_rows:
        ident = (row["event_date"], row["source"])
        bucket = daily.setdefault(ident, {
            "period_date": row["event_date"], "source": row["source"], "row_count": 0,
            "cancel_count": 0, "return_count": 0, "preliminary_price_sum": 0.0,
            "updated_at": now_moscow().isoformat(),
        })
        bucket["row_count"] += 1
        bucket["cancel_count"] += int(bool(row.get("is_cancel")))
        bucket["return_count"] += int(bool(row.get("is_return")))
        bucket["preliminary_price_sum"] += _number_or_none(row.get("preliminary_price")) or 0
    client.table("wb_statistics_daily").delete().gte("period_date", cutoff.date().isoformat()).execute()
    for offset in range(0, len(daily), 500):
        client.table("wb_statistics_daily").upsert(list(daily.values())[offset:offset + 500], on_conflict="period_date,source").execute()
    return ok

def fetch_search_product_metrics():
    """Fetch product search visibility/rank metrics (WB Jam-gated report)."""
    if not WB_TOKEN or not SUPABASE_SERVICE_ROLE_KEY:
        print("🔒 Поисковая аналитика не сохранена: нужны WB_TOKEN и SUPABASE_SERVICE_ROLE_KEY.")
        return False
    client = create_client(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
    token_fingerprint = hashlib.sha256(WB_TOKEN.encode("utf-8")).hexdigest()
    previous_fingerprint = _private_state(client, "search_report_token_fingerprint")
    token_changed = previous_fingerprint != token_fingerprint
    if token_changed:
        # A previous token's 403 must not prevent a newly issued token from
        # being tried. Store only a one-way fingerprint, never the token.
        _set_private_state(client, "search_report_token_fingerprint", token_fingerprint)
        _set_private_state(client, "search_report_last_denied", "")
    last_sync = None if token_changed else _statistics_datetime(_private_state(client, "search_report_last_sync"))
    now = now_moscow()
    if last_sync and now - last_sync < timedelta(hours=2):
        print("ℹ️ Поисковая аналитика WB обновляется раз в 2 часа; пропуск.")
        return True
    last_denied = None if token_changed else _statistics_datetime(_private_state(client, "search_report_last_denied"))
    if last_denied and now - last_denied < timedelta(hours=24):
        print("ℹ️ WB Search Report ранее отказал по доступу; повторная проверка через 24 часа.")
        return False
    end = now.date()
    start = end - timedelta(days=6)
    past_end = start - timedelta(days=1)
    past_start = past_end - timedelta(days=6)
    response = wb_post("https://seller-analytics-api.wildberries.ru/api/v2/search-report/report", json={
        "currentPeriod": {"start": start.isoformat(), "end": end.isoformat()},
        "pastPeriod": {"start": past_start.isoformat(), "end": past_end.isoformat()},
        "nmIds": [], "subjectIds": [], "brandNames": [], "tagIds": [],
        "positionCluster": "all", "orderBy": {"field": "avgPosition", "mode": "asc"},
        "includeSubstitutedSKUs": True, "includeSearchTexts": True,
        "limit": 1000, "offset": 0,
    })
    if response.status_code != 200:
        # This Analytics report requires the matching Jam subscription; a
        # missing entitlement should not fail the rest of the WB collectors.
        print(f"ℹ️ Рейтинг и позиции поиска WB недоступны: {response.status_code} - {response.text[:180]}")
        if response.status_code in (401, 403, 402):
            _set_private_state(client, "search_report_last_denied", now.isoformat())
        return False
    payload = response.json().get("data", {})
    items = []
    for group in payload.get("groups", []) or []:
        for item in group.get("items", []) or []:
            nm_id = item.get("nmId")
            if nm_id is None:
                continue
            items.append({
                "nm_id": str(nm_id), "snapshot_date": end.isoformat(),
                "title": item.get("name"), "vendor_code": item.get("vendorCode"),
                "main_photo": item.get("mainPhoto"), "is_advertised": bool(item.get("isAdvertised")),
                "is_substituted_sku": bool(item.get("isSubstitutedSKU")),
                "is_card_rated": bool(item.get("isCardRated")),
                "rating": _number_or_none(item.get("rating")),
                "feedback_rating": _number_or_none(item.get("feedbackRating")),
                "price_min": _number_or_none((item.get("price") or {}).get("minPrice")),
                "price_max": _number_or_none((item.get("price") or {}).get("maxPrice")),
                "avg_position": _number_or_none((item.get("avgPosition") or {}).get("current")),
                "avg_position_dynamic": _number_or_none((item.get("avgPosition") or {}).get("dynamics")),
                "median_position": _number_or_none((item.get("medianPosition") or {}).get("current")),
                "visibility": _number_or_none((item.get("visibility") or {}).get("current")),
                "open_card": _number_or_none((item.get("openCard") or {}).get("current")),
                "add_to_cart": _number_or_none((item.get("addToCart") or {}).get("current")),
                "open_to_cart": _number_or_none((item.get("openToCart") or {}).get("current")),
                "orders": _number_or_none((item.get("orders") or {}).get("current")),
                "cart_to_order": _number_or_none((item.get("cartToOrder") or {}).get("current")),
                "currency": payload.get("currency") or "RUB", "updated_at": now.isoformat(),
            })
    for offset in range(0, len(items), 500):
        client.table("wb_search_product_metrics").upsert(items[offset:offset + 500], on_conflict="nm_id,snapshot_date").execute()
    # WB also exposes the actual search phrases behind product visibility.
    # Request a bounded top-30 per item for the same seven-day window.
    nm_ids = []
    for item in items:
        try:
            nm_ids.append(int(item["nm_id"]))
        except (KeyError, TypeError, ValueError):
            continue
    if nm_ids:
        time.sleep(20)  # Analytics search-report endpoints share a tight quota.
        query_response = wb_post("https://seller-analytics-api.wildberries.ru/api/v2/search-report/product/search-texts", json={
            "currentPeriod": {"start": start.isoformat(), "end": end.isoformat()},
            "pastPeriod": {"start": past_start.isoformat(), "end": past_end.isoformat()},
            "nmIds": nm_ids[:50], "topOrderBy": "orders",
            "includeSubstitutedSKUs": True, "includeSearchTexts": True,
            "orderBy": {"field": "orders", "mode": "desc"}, "limit": 30,
        })
        if query_response.status_code == 200:
            query_payload = query_response.json().get("data", {})
            query_items = []
            for item in query_payload.get("items", []) or []:
                nm_id = item.get("nmId")
                search_text = str(item.get("text") or "").strip()
                if nm_id is None or not search_text:
                    continue
                query_items.append({
                    "nm_id": str(nm_id), "snapshot_date": end.isoformat(), "search_text": search_text,
                    "product_title": item.get("name"), "vendor_code": item.get("vendorCode"),
                    "frequency": _number_or_none((item.get("frequency") or {}).get("current")),
                    "frequency_dynamic": _number_or_none((item.get("frequency") or {}).get("dynamics")),
                    "week_frequency": _number_or_none(item.get("weekFrequency")),
                    "avg_position": _number_or_none((item.get("avgPosition") or {}).get("current")),
                    "avg_position_dynamic": _number_or_none((item.get("avgPosition") or {}).get("dynamics")),
                    "open_card": _number_or_none((item.get("openCard") or {}).get("current")),
                    "add_to_cart": _number_or_none((item.get("addToCart") or {}).get("current")),
                    "orders": _number_or_none((item.get("orders") or {}).get("current")),
                    "currency": query_payload.get("currency") or payload.get("currency") or "RUB",
                    "updated_at": now.isoformat(),
                })
            for offset in range(0, len(query_items), 500):
                client.table("wb_search_queries").upsert(query_items[offset:offset + 500], on_conflict="nm_id,snapshot_date,search_text").execute()
            print(f"✅ WB Search Report: сохранено {len(query_items)} поисковых фраз по {len(nm_ids[:50])} карточкам.")
        else:
            print(f"ℹ️ Поисковые фразы WB недоступны: {query_response.status_code} - {query_response.text[:180]}")
    _set_private_state(client, "search_report_last_sync", now.isoformat())
    _set_private_state(client, "search_report_last_denied", "")
    print(f"✅ WB Search Report: сохранены показатели рейтинга/видимости {len(items)} карточек, период {start} — {end}.")
    return True


def normalize_wb_item_rating(data, snapshot_date, updated_at):
    """Normalize the standalone WB item-rating report (does not require Jam)."""
    seller = data.get("sellerRating") or {}
    feedback = data.get("feedbackIncrease") or {}
    seller_row = {
        "snapshot_date": snapshot_date,
        "seller_rating": _number_or_none(seller.get("current")),
        "seller_rating_dynamic": _number_or_none(seller.get("dynamics")),
        "feedback_count_current": _number_or_none(feedback.get("current")),
        "feedback_count_total": _number_or_none(feedback.get("total")),
        "feedback_count_dynamic": _number_or_none(feedback.get("dynamics")),
        "feedback_stars": {key: feedback.get(key) for key in ("fiveStar", "fourStar", "threeStar", "twoStar", "oneStar") if isinstance(feedback.get(key), dict)},
        "updated_at": updated_at,
    }
    rows = []
    for item in data.get("items", []) or []:
        nm_id = item.get("nmId")
        if nm_id is None:
            continue
        feedback_rating = item.get("feedbackRating") or {}
        feedback_count = item.get("feedbackCount") or {}
        row = {
            "nm_id": str(nm_id), "snapshot_date": snapshot_date,
            "title": item.get("title"), "vendor_code": item.get("vendorCode"),
            "subject_name": item.get("subjectName"),
            "card_rating": _number_or_none(item.get("rating")),
            "feedback_rating": _number_or_none(feedback_rating.get("current")),
            "feedback_rating_dynamic": _number_or_none(feedback_rating.get("dynamics")),
            "feedback_rating_percentile": _number_or_none(feedback_rating.get("percentile")),
            "feedback_count": _number_or_none(feedback_count.get("current")),
            "feedback_count_dynamic": _number_or_none(feedback_count.get("dynamics")),
            "disqualified_count": _number_or_none(item.get("disqualified")),
            "is_shadowed": bool(item.get("isShadowed")),
            "updated_at": updated_at,
        }
        for stars, column in (("fiveStar", "five_star"), ("fourStar", "four_star"), ("threeStar", "three_star"), ("twoStar", "two_star"), ("oneStar", "one_star")):
            values = item.get(stars) or {}
            row[column + "_count"] = _number_or_none(values.get("current"))
            row[column + "_dynamic"] = _number_or_none(values.get("dynamics"))
        rows.append(row)
    return seller_row, rows


def fetch_wb_item_rating(client=None):
    """Fetch product/seller rating and review growth using the non-Jam Analytics API."""
    if not WB_TOKEN:
        raise RuntimeError("Не задан обязательный секрет WB_TOKEN")
    if client is None:
        if not SUPABASE_SERVICE_ROLE_KEY:
            print("🔒 Рейтинг товаров не сохранён: нужен SUPABASE_SERVICE_ROLE_KEY.")
            return False
        client = create_client(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

    fingerprint = hashlib.sha256(WB_TOKEN.encode("utf-8")).hexdigest()
    if _private_state(client, "item_rating_token_fingerprint") != fingerprint:
        _set_private_state(client, "item_rating_token_fingerprint", fingerprint)
        _set_private_state(client, "item_rating_last_denied", "")
        _set_private_state(client, "item_rating_last_sync", "")
    now = now_moscow()
    last_sync = _statistics_datetime(_private_state(client, "item_rating_last_sync"))
    if last_sync and now - last_sync < timedelta(hours=1):
        print("ℹ️ Рейтинг товаров WB обновляется раз в час; пропуск.")
        return True
    last_denied = _statistics_datetime(_private_state(client, "item_rating_last_denied"))
    if last_denied and now - last_denied < timedelta(hours=24):
        print("ℹ️ WB Item Rating недоступен этому типу токена; повтор через 24 часа.")
        return False

    today = now.date()
    end = today - timedelta(days=1)
    start = end - timedelta(days=29)
    past_end = start - timedelta(days=1)
    past_start = past_end - timedelta(days=29)
    snapshot = today.isoformat()
    all_rows = []
    seller_row = None
    offset = 0
    limit = 1000
    while True:
        response = wb_post("https://seller-analytics-api.wildberries.ru/api/analytics/v2/item-rating", json={
            "currentPeriod": {"start": start.isoformat(), "end": end.isoformat()},
            "pastPeriod": {"start": past_start.isoformat(), "end": past_end.isoformat()},
            "nmIds": [], "subjectIds": [], "brandNames": [], "tagIds": [],
            "isNotIncludeNmsWithoutSales": False, "onlyShadowedNms": False,
            "orderBy": {"field": "feedbackCount", "mode": "desc"},
            "limit": limit, "offset": offset,
        })
        if response.status_code != 200:
            print(f"ℹ️ WB Item Rating недоступен: {response.status_code} - {response.text[:180]}")
            if response.status_code in (401, 403, 402):
                _set_private_state(client, "item_rating_last_denied", now.isoformat())
            return False
        data = response.json().get("data", {}) or {}
        seller_row, page_rows = normalize_wb_item_rating(data, snapshot, now.isoformat())
        all_rows.extend(page_rows)
        if len(page_rows) < limit:
            break
        offset += limit
        time.sleep(20)

    if seller_row:
        client.table("wb_seller_rating_snapshots").upsert(seller_row, on_conflict="snapshot_date").execute()
    for start_index in range(0, len(all_rows), 500):
        client.table("wb_item_rating_metrics").upsert(all_rows[start_index:start_index + 500], on_conflict="nm_id,snapshot_date").execute()
    _set_private_state(client, "item_rating_last_sync", now.isoformat())
    print(f"✅ WB Item Rating: сохранено товаров {len(all_rows)}; дата среза {snapshot}.")
    return True


FINANCE_FIELDS = [
    "rrdId", "reportId", "nmId", "vendorCode", "title", "subjectName", "docTypeName",
    "quantity", "retailAmount", "forPay", "acquiringFee", "deliveryService", "penalty",
    "additionalPayment", "paidStorage", "deduction", "paidAcceptance", "saleDt", "orderDt", "rrDate",
    "srid", "giId", "orderId", "reportType", "currency", "sellerOperName", "vw", "vwNds",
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
    cursor_key = "finance_supply_matching_backfill_next"
    history_start, history_end, next_cursor = _next_history_window(supabase, cursor_key)
    today = now_moscow().date()
    current_start = today - timedelta(days=30)
    list_url = "https://finance-api.wildberries.ru/api/finance/v1/sales-reports/list"
    url = "https://finance-api.wildberries.ru/api/finance/v1/sales-reports/detailed"
    periods = [(current_start, today, "актуальный период")]
    # Keep the dashboard current from the first run while the historical cursor
    # advances in bounded monthly slices from WB's earliest available date.
    backfill_end = min(history_end, current_start - timedelta(days=1))
    if history_start <= backfill_end:
        periods.append((history_start, backfill_end, "исторический период"))
    total_details = 0
    total_summaries = 0
    try:
        for period_index, (start_date, end_date, period_label) in enumerate(periods):
            if period_index:
                time.sleep(60)  # the reports-list endpoint is limited to one call per minute
            reports_response = wb_post(list_url, json={
                "dateFrom": start_date.isoformat(), "dateTo": end_date.isoformat(),
                "limit": 1000, "offset": 0, "period": "daily",
            })
            if reports_response.status_code not in (200, 204):
                print(f"⚠️ Сводка финансовых отчётов ({period_label}): {reports_response.status_code} - {reports_response.text[:200]}")
                return False
            summary_rows = []
            if reports_response.status_code == 200:
                reports = reports_response.json()
                if isinstance(reports, dict):
                    reports = reports.get("data", reports.get("reports", []))
                for report in reports or []:
                    # Keep general reports only to avoid double counting type 2.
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
            total_summaries += len(summary_rows)

            # Keep the one-minute spacing between the report list and detail
            # request already used by this collector for account-level safety.
            time.sleep(60)
            all_rows = []
            rrd_id = 0
            while True:
                response = wb_post(url, json={
                    "dateFrom": start_date.isoformat(), "dateTo": end_date.isoformat(),
                    "limit": 100000, "rrdId": rrd_id, "fields": FINANCE_FIELDS,
                })
                if response.status_code == 204:
                    break
                if response.status_code != 200:
                    print(f"⚠️ Финансовый отчёт ({period_label}): {response.status_code} - {response.text[:200]}")
                    return False
                page = response.json()
                if not isinstance(page, list) or not page:
                    break
                for item in page:
                    # Preserve supply identity and the existing hashed order key only.
                    raw_id = item.get("rrdId")
                    if raw_id is None:
                        continue
                    supply_id = str(item.get("giId") or "")
                    assembly_id = str(item.get("orderId") or "")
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
                        "wb_order_key": _wb_order_digest(item["srid"]) if item.get("srid") else None,
                        "wb_assembly_id": assembly_id if assembly_id.isascii() and assembly_id.isdecimal() and not assembly_id.startswith("0") and len(assembly_id) <= 19 else None,
                        "wb_gi_id": supply_id if supply_id.isascii() and supply_id.isdecimal() and not supply_id.startswith("0") and len(supply_id) <= 19 else None,
                        "wb_report_type": item.get("reportType"),
                        "wb_currency": item.get("currency"),
                        "wb_operation": item.get("sellerOperName"),
                        "wb_reward": _number_or_none(item.get("vw")),
                        "wb_reward_vat": _number_or_none(item.get("vwNds")),
                        "sale_date": (item.get("saleDt") or item.get("orderDt") or item.get("rrDate") or item.get("rrDt") or "")[:10] or None,
                    })
                last_id = page[-1].get("rrdId")
                if last_id is None or str(last_id) == str(rrd_id):
                    raise RuntimeError("WB вернул повторяющийся/пустой rrdId; останавливаю загрузку, чтобы не зациклиться")
                rrd_id = last_id
                # Short pages may be followed by more rows; continue until 204.
                time.sleep(60)
            for offset in range(0, len(all_rows), 500):
                supabase.table("wb_finance_details").upsert(all_rows[offset:offset + 500], on_conflict="rrd_id").execute()
            total_details += len(all_rows)
            print(f"✅ Финансы ({period_label}): строк {len(all_rows)}, сводок {len(summary_rows)} за {start_date} — {end_date}.")
        _set_private_state(supabase, cursor_key, next_cursor)
        print(f"✅ Финансовые строки: {total_details}; сводки: {total_summaries}; текущее окно {current_start} — {today}; следующий исторический период: {next_cursor}")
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
    if not SUPABASE_SERVICE_ROLE_KEY:
        raise SystemExit("Для записи данных WB требуется SUPABASE_SERVICE_ROLE_KEY целевого проекта.")

    if os.environ.get("WB_FBS_ONLY") == "1":
        if not SUPABASE_SERVICE_ROLE_KEY:
            raise SystemExit("Для импорта FBS нужен секрет SUPABASE_SERVICE_ROLE_KEY целевого проекта Rusich.")
        supabase = create_client(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
        if not sync_fbs_new_orders(supabase):
            raise SystemExit("Синхронизация новых FBS-заказов завершилась ошибкой.")
        raise SystemExit(0)

    # All collector writes require the server-side service role.
    supabase = create_client(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY or SUPABASE_KEY)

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

        funnel_ok = fetch_funnel(nm_ids)
        try:
            sync_order_feed()
        except Exception as e:
            print(f"⚠️ Лента WB не обновлена: {e}")
        fetch_promotions()
        fetch_prices()
        fetch_returns()
        try:
            fetch_wb_return_claims()
        except Exception as e:
            print(f"⚠️ Заявки покупателей на возврат недоступны: {e}")
        try:
            fetch_fbw_supplies()
        except Exception as e:
            print(f"⚠️ Поставки FBW недоступны: {e}")
        try:
            fetch_stock_history_csv()
        except Exception as e:
            print(f"⚠️ История остатков WB недоступна: {e}")
        fetch_ad_stats()
        try:
            fetch_promotion_financials()
        except Exception as e:
            print(f"⚠️ Финансы продвижения недоступны: {e}")
        try:
            fetch_customer_service_counts()
        except Exception as e:
            print(f"⚠️ Сводка отзывов и вопросов недоступна: {e}")
        try:
            fetch_statistics_reports()
        except Exception as e:
            print(f"⚠️ Основные отчёты статистики недоступны: {e}")
        try:
            fetch_search_product_metrics()
        except Exception as e:
            print(f"⚠️ Рейтинг и поисковые позиции WB недоступны: {e}")
        try:
            fetch_wb_item_rating()
        except Exception as e:
            print(f"⚠️ Отдельный рейтинг товаров WB недоступен: {e}")
        fetch_finance_reports()

        fbs_stocks = get_fbs_stocks(nm_ids)
        fbo_stocks = get_fbo_stocks(nm_ids)

        stocks_ok = save_to_supabase(nm_ids, fbs_stocks, fbo_stocks, cards_by_nm)
        failed = [name for name, ok in (("воронка", funnel_ok), ("остатки", stocks_ok)) if not ok]
        if failed:
            raise SystemExit("Синхронизация WB не завершена полностью. Проверьте разделы " + ", ".join(failed))

    print("✅ Программа завершена")
