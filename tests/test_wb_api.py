import unittest
import io
import zipfile
from types import SimpleNamespace
from unittest.mock import patch

import wb_api


class FakeResponse:
    def __init__(self, payload, status_code=200):
        self.payload = payload
        self.status_code = status_code
        self.text = ""
        self.headers = {}

    def json(self):
        return self.payload

    def raise_for_status(self):
        if self.status_code >= 400:
            raise RuntimeError(f"HTTP {self.status_code}")


class FakeTable:
    def __init__(self):
        self.rows = []
        self.filters = {}

    def upsert(self, rows, **kwargs):
        self.rows.extend(rows if isinstance(rows, list) else [rows])
        return self

    def select(self, *_args):
        return self

    def eq(self, key, value):
        self.filters[key] = value
        return self

    def limit(self, _value):
        return self

    def execute(self):
        if self.filters:
            rows = [row for row in self.rows if all(row.get(k) == v for k, v in self.filters.items())]
            self.filters = {}
            return SimpleNamespace(data=rows)
        return SimpleNamespace(data=self.rows)


class FakeSupabase:
    def __init__(self):
        self.tables = {}

    def table(self, name):
        return self.tables.setdefault(name, FakeTable())


class WildberriesSyncTests(unittest.TestCase):
    def test_buyout_cost_requires_exact_order_key(self):
        client = FakeSupabase()
        key = wb_api._wb_order_digest('rid-1')
        orders = [{'srid': 'rid-1', 'status': 'buyout', 'nm_id': '123', 'seller_price': 500,
                   'created_at': '2026-12-01'}]
        cards = [{'nm_id': '123', 'vendor_code': 'A', 'title': 'Кольцо'}]
        outbound = [{'id': 1, 'productName': 'Кольцо', 'wbNmId': '123', 'cost': 99},
                    {'id': 2, 'wbOrderKey': key, 'cost': 120}]
        with patch.object(wb_api, '_rows_in_pages', side_effect=[cards, [], outbound, []]):
            wb_api._sync_wb_order_archive(client, orders, wb_api.now_moscow())
        self.assertEqual(client.tables['wb_order_archive_operations'].rows[0]['cost'], 120)
        client = FakeSupabase()
        with patch.object(wb_api, '_rows_in_pages', side_effect=[cards, [], outbound[:1], []]):
            wb_api._sync_wb_order_archive(client, orders, wb_api.now_moscow())
        self.assertIsNone(client.tables['wb_order_archive_operations'].rows[0]['cost'])

    def test_return_claim_normalizer_keeps_archive_state_and_redacts_contact_data(self):
        rows = wb_api.normalize_wb_return_claims([{
            "id": "fe3e9337-e9f9-423c-8930-946a8ebef80", "_is_archive": False,
            "status": 2, "status_ex": 8, "nm_id": 1234,
            "user_comment": "Позвоните +7 (999) 123-45-67, чек 123456789012",
            "origin_id_info": "IMEI 123456789012345", "srid": "private-srid",
            "photos": ["private-photo"], "price": 1500,
        }])
        self.assertEqual(len(rows), 1)
        self.assertFalse(rows[0]["is_archive"])
        self.assertEqual(rows[0]["nm_id"], 1234)
        self.assertIn("[телефон скрыт]", rows[0]["buyer_comment"])
        self.assertIn("[длинный номер скрыт]", rows[0]["buyer_comment"])
        self.assertNotIn("IMEI", str(rows))
        self.assertNotIn("private-srid", str(rows))
        self.assertNotIn("private-photo", str(rows))

    def test_fbw_normalizer_keeps_supply_and_item_reconciliation_fields(self):
        row = wb_api.normalize_fbw_supply({
            "supplyID": 345, "preorderID": 44, "statusID": 5,
            "createDate": "2026-12-10T10:00:00Z", "quantity": 8,
            "acceptedQuantity": 7, "discrepancies": 1,
            "phone": "+79990000000", "supplierName": "PII",
        })
        self.assertEqual(row["supply_ref"], "supply:345")
        self.assertEqual(row["accepted_quantity"], 7)
        self.assertNotIn("phone", row)
        self.assertNotIn("supplierName", row)
        preorder = wb_api.normalize_fbw_supply({"supplyID": None, "preorderID": 99})
        self.assertEqual(preorder["supply_ref"], "preorder:99")
        self.assertTrue(preorder["is_preorder"])

    def test_stock_history_zip_parser_whitelists_and_normalizes_csv(self):
        archive_bytes = io.BytesIO()
        with zipfile.ZipFile(archive_bytes, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("stock.csv", "date;nmID;vendorCode;warehouseName;techSize;barcode;quantity;inWayToClient;buyerPhone\n2026-12-10;1234;K-15;Коледино;18;46000001;4;1;+79990000000\n")
        rows = wb_api._normalize_stock_history_csv(archive_bytes.getvalue())
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["nm_id"], 1234)
        self.assertEqual(rows[0]["snapshot_date"], "2026-12-10")
        self.assertEqual(rows[0]["quantity"], 4)
        self.assertNotIn("buyerPhone", rows[0])

    def test_wb_token_account_type_reads_claim_without_logging_or_persisting_token(self):
        token = "header." + wb_api.base64.urlsafe_b64encode(b'{"acc":3}').decode().rstrip("=") + ".signature"
        with patch.object(wb_api, "WB_TOKEN", token):
            self.assertEqual(wb_api._wb_token_account_type(), 3)
        with patch.object(wb_api, "WB_TOKEN", "not-a-jwt"):
            self.assertIsNone(wb_api._wb_token_account_type())

    def test_stock_history_csv_create_is_resumable_and_uses_daily_history_schema(self):
        client = FakeSupabase()
        token = "header." + wb_api.base64.urlsafe_b64encode(b'{"acc":3}').decode().rstrip("=") + ".signature"
        with patch.object(wb_api, "WB_TOKEN", token), \
             patch.object(wb_api, "SUPABASE_SERVICE_ROLE_KEY", "private"), \
             patch.object(wb_api, "create_client", return_value=client), \
             patch.object(wb_api, "wb_get", return_value=FakeResponse({"data": []})), \
             patch.object(wb_api, "wb_post", return_value=FakeResponse({"data": "started"})) as post:
            self.assertTrue(wb_api.fetch_stock_history_csv())
            self.assertTrue(wb_api.fetch_stock_history_csv())
        self.assertEqual(post.call_count, 1)
        body = post.call_args.kwargs["json"]
        self.assertEqual(body["reportType"], "STOCK_HISTORY_DAILY_CSV")
        self.assertIn("currentPeriod", body["params"])
        self.assertIn(body["params"]["stockType"], ("wb", "mp"))

    def test_item_rating_normalizer_keeps_seller_and_product_rating_aggregates(self):
        seller, rows = wb_api.normalize_wb_item_rating({
            "sellerRating": {"current": 4.7, "dynamics": 0.1},
            "feedbackIncrease": {"current": 12, "total": 400, "dynamics": 3,
                                 "fiveStar": {"current": 10, "dynamics": 2},
                                 "oneStar": {"current": 1, "dynamics": 0}},
            "items": [{
                "nmId": 123456, "title": "Крест", "vendorCode": "K-15", "rating": 9.8,
                "feedbackRating": {"current": 4.6, "dynamics": 0.2, "percentile": 2.1},
                "feedbackCount": {"current": 50, "dynamics": 4}, "fiveStar": {"current": 45, "dynamics": 3},
                "oneStar": {"current": 2, "dynamics": 1}, "disqualified": 1, "isShadowed": False,
                "userName": "must-not-be-saved", "phone": "+79990000000",
            }],
        }, "2026-12-14", "2026-12-14T10:00:00+03:00")

        self.assertEqual(seller["seller_rating"], 4.7)
        self.assertEqual(seller["feedback_stars"]["fiveStar"]["current"], 10)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["nm_id"], "123456")
        self.assertEqual(rows[0]["feedback_rating"], 4.6)
        self.assertEqual(rows[0]["five_star_count"], 45)
        self.assertNotIn("must-not-be-saved", str(rows))
        self.assertNotIn("+79990000000", str(rows))

    def test_item_rating_sync_saves_latest_non_jam_metrics(self):
        supabase = FakeSupabase()
        response = FakeResponse({"data": {
            "sellerRating": {"current": 4.7, "dynamics": 0.1},
            "feedbackIncrease": {"current": 12, "total": 400, "dynamics": 3},
            "items": [{"nmId": 123456, "title": "Крест", "vendorCode": "K-15",
                       "rating": 9.8, "feedbackRating": {"current": 4.6}, "feedbackCount": {"current": 50}}],
        }})
        with patch.object(wb_api, "WB_TOKEN", "test-token"), \
             patch.object(wb_api, "SUPABASE_SERVICE_ROLE_KEY", "private"), \
             patch.object(wb_api, "create_client", return_value=supabase), \
             patch.object(wb_api, "wb_post", return_value=response) as post, \
             patch.object(wb_api, "now_moscow", return_value=wb_api.datetime(2026, 12, 14, tzinfo=wb_api.MOSCOW_TZ)):
            self.assertTrue(wb_api.fetch_wb_item_rating())
        self.assertEqual(supabase.tables["wb_item_rating_metrics"].rows[0]["feedback_rating"], 4.6)
        self.assertEqual(supabase.tables["wb_seller_rating_snapshots"].rows[0]["seller_rating"], 4.7)
        self.assertEqual(post.call_args.kwargs["json"]["onlyShadowedNms"], False)

    def test_customer_service_records_keep_private_text_without_raw_buyer_identifiers(self):
        rows = wb_api.normalize_customer_service_records([{
            "id": "question-secret-id", "createdDate": "2026-12-10T12:00:00Z",
            "text": "Подойдёт ли размер?", "answer": {"text": "Да"},
            "productDetails": {"nmId": 12345, "supplierArticle": "K-15", "productName": "Крест"},
            "userName": "Buyer Name", "phone": "+79990000000", "orderId": "order-secret",
        }], "question")

        self.assertEqual(len(rows), 1)
        row = rows[0]
        self.assertEqual(row["record_type"], "question")
        self.assertEqual(row["body"], "Подойдёт ли размер?")
        self.assertEqual(row["seller_answer"], "Да")
        self.assertEqual(row["nm_id"], 12345)
        self.assertNotIn("question-secret-id", str(row))
        self.assertNotIn("Buyer Name", str(row))
        self.assertNotIn("+79990000000", str(row))
        self.assertNotIn("order-secret", str(row))

    def test_customer_text_redacts_phone_email_and_long_numbers(self):
        text = wb_api.redact_customer_text("Напишите a@b.ru или +7 (999) 123-45-67; заказ 123456789012", 1000)
        self.assertIn("[email скрыт]", text)
        self.assertIn("[телефон скрыт]", text)
        self.assertIn("[длинный номер скрыт]", text)
        self.assertNotIn("123456789012", text)

    def test_buyer_chat_event_hashes_event_and_chat_and_keeps_read_only_message(self):
        row = wb_api.normalize_buyer_chat_message_event({
            "eventType": "message", "eventID": "raw-event-id", "chatID": "raw-chat-id",
            "sender": "client", "addTimestamp": 1796904000000,
            "message": {"text": "В какой размер доступно?"},
        }, "2026-12-10")

        self.assertEqual(row["sender"], "client")
        self.assertEqual(row["message_text"], "В какой размер доступно?")
        self.assertNotIn("raw-event-id", str(row))
        self.assertNotIn("raw-chat-id", str(row))
        self.assertEqual(len(row["chat_hash"]), 20)
        self.assertIsNone(wb_api.normalize_buyer_chat_message_event({
            "eventType": "read", "sender": "client", "eventID": "ignored",
        }, "2026-12-10"))

    def test_funnel_reads_all_products_in_api_sized_batches(self):
        supabase = FakeSupabase()
        requests = []

        def fake_post(_url, json):
            requests.append(json)
            products = [{
                "product": {"nmId": nm_id},
                "statistic": {"selected": {"orderCount": 1, "orderSum": 100}},
            } for nm_id in json["nmIds"]]
            return FakeResponse({"data": {"products": products}})

        fixed_now = wb_api.datetime(2026, 12, 3, tzinfo=wb_api.MOSCOW_TZ)
        with patch.object(wb_api, "now_moscow", return_value=fixed_now), \
             patch.object(wb_api, "create_client", return_value=supabase), \
             patch.object(wb_api, "wb_post", side_effect=fake_post), \
             patch.object(wb_api.time, "sleep"):
            self.assertTrue(wb_api.fetch_funnel(list(range(1, 1002))))

        self.assertEqual([len(request["nmIds"]) for request in requests], [1000, 1] * 7)
        self.assertTrue(all(request["limit"] == 1000 for request in requests))
        self.assertEqual(len(supabase.tables["wb_funnel"].rows), 1001 * 7)
        self.assertTrue(all(row["updated_at"] == fixed_now.isoformat() for row in supabase.tables["wb_funnel"].rows))

    def test_missing_wb_results_are_not_successful_empty_imports(self):
        client = FakeSupabase()
        with patch.object(wb_api, "create_client", return_value=client), \
             patch.object(wb_api, "WB_TOKEN", "test"), \
             patch.object(wb_api, "wb_post", return_value=FakeResponse({"data": {}})), \
             patch.object(wb_api, "wb_get", return_value=FakeResponse({})), \
             patch.object(wb_api.time, "sleep"):
            self.assertFalse(wb_api.fetch_funnel([1]))
            self.assertFalse(wb_api.sync_fbs_new_orders(client))
            self.assertFalse(client.tables)

    def test_inventory_snapshot_is_skipped_when_source_failed(self):
        with patch.object(wb_api, "create_client") as create_client:
            self.assertFalse(wb_api.save_to_supabase([123], None, {"123": {"qty": 4}}))
        create_client.assert_not_called()

    def test_catalog_sync_walks_all_cursor_pages(self):
        supabase = FakeSupabase()
        first = FakeResponse({
            "cards": [{"nmID": 10, "vendorCode": "A", "title": "Кольцо"}],
            "cursor": {"total": 100, "updatedAt": "2026-12-01T10:00:00Z", "nmID": 10},
        })
        second = FakeResponse({
            "cards": [{"nmID": 20, "vendorCode": "B", "title": "Серьги"}],
            "cursor": {"total": 100, "updatedAt": "2026-12-02T10:00:00Z", "nmID": 20},
        })
        final = FakeResponse({"cards": [], "cursor": {"total": 0}})
        with patch.object(wb_api, "wb_post", side_effect=[first, second, final]), patch.object(wb_api.time, "sleep"):
            self.assertTrue(wb_api.sync_cards(supabase))
        self.assertEqual([row["nm_id"] for row in supabase.tables["wb_cards"].rows], ["10", "20"])

    def test_returns_use_the_documented_report_shape_and_stable_ids(self):
        payload = {
            "count": 1,
            "report": [{
                "nmId": 123,
                "orderDt": "2026-11-29",
                "completedDt": "2026-12-01 10:11:12",
                "returnType": "Возврат товара",
                "srid": "srid-1",
                "shkId": 456,
            }],
        }
        supabase = FakeSupabase()
        with patch.object(wb_api, "wb_get", side_effect=[FakeResponse(payload), FakeResponse({}, 204)]) as get, patch.object(wb_api, "create_client", return_value=supabase), patch.object(wb_api.time, "sleep"):
            first = wb_api.fetch_returns()
        with patch.object(wb_api, "wb_get", side_effect=[FakeResponse(payload), FakeResponse({}, 204)]), patch.object(wb_api, "create_client", return_value=supabase), patch.object(wb_api.time, "sleep"):
            second = wb_api.fetch_returns()
        self.assertEqual(first, second)
        self.assertEqual(first[0]["nm_id"], 123)
        self.assertEqual(first[0]["return_date"], "2026-12-01")
        self.assertEqual(first[0]["quantity"], 1)
        self.assertIsInstance(first[0]["id"], int)
        self.assertNotIn("amount", first[0])
        self.assertEqual(len(supabase.tables["wb_returns"].rows), 2)
        self.assertEqual([call.kwargs["params"]["status"] for call in get.call_args_list], ["archive", "active"])

    def test_return_history_paginates_before_advancing_to_next_status(self):
        first_page = [{
            "nmId": index + 1,
            "orderDt": "2026-11-29",
            "completedDt": "2026-12-01 10:11:12",
            "returnType": "Возврат",
            "srid": f"srid-{index}",
            "shkId": index + 1,
        } for index in range(1000)]
        next_page = [{
            "nmId": 1001,
            "orderDt": "2026-11-29",
            "completedDt": "2026-12-01 10:11:12",
            "returnType": "Возврат",
            "srid": "srid-1000",
            "shkId": 1001,
        }]
        supabase = FakeSupabase()
        responses = [
            FakeResponse({"count": 1001, "report": first_page}),
            FakeResponse({"count": 1001, "report": next_page}),
            FakeResponse({}, 204),
        ]
        offsets = []
        def fake_get(_url, params):
            offsets.append(params["offset"])
            return responses.pop(0)
        with patch.object(wb_api, "wb_get", side_effect=fake_get), patch.object(wb_api, "create_client", return_value=supabase), patch.object(wb_api.time, "sleep"):
            rows = wb_api.fetch_returns()

        self.assertEqual(len(rows), 1001)
        self.assertEqual(offsets, [0, 1000, 0])

    def test_advertising_metrics_store_gross_attributed_drr(self):
        supabase = FakeSupabase()
        count = FakeResponse({"adverts": [{"status": 9, "advert_list": [{"advertId": 123}]}]})
        stats = FakeResponse({"rows": [{
            "advertId": 123, "nmId": 987654321, "date": "2026-12-03", "placement": "search",
            "conversionType": "direct", "currency": "RUB", "views": 100, "clicks": 5,
            "ctr": 5, "cpc": 2, "sum": 10, "atbs": 2, "orders": 1,
            "cr": 20, "shks": 1, "sumPrice": 1000, "canceled": 0,
        }]})
        with patch.object(wb_api, "SUPABASE_SERVICE_ROLE_KEY", "private"), \
             patch.object(wb_api, "create_client", return_value=supabase), \
             patch.object(wb_api, "wb_get", side_effect=[count, stats, stats]), \
             patch.object(wb_api, "now_moscow", return_value=wb_api.datetime(2026, 12, 3, tzinfo=wb_api.MOSCOW_TZ)), \
             patch.object(wb_api.time, "sleep"):
            self.assertTrue(wb_api.fetch_ad_stats())
        row = supabase.tables["wb_advertising_metrics"].rows[0]
        self.assertEqual(row["advert_id"], 123)
        self.assertEqual(row["drr_percent"], 1.0)
        self.assertEqual(row["attributed_sales"], 1000)

    def test_finance_sync_uses_general_summary_and_allowlisted_detail_fields(self):
        supabase = FakeSupabase()
        reports = FakeResponse([
            {"reportId": 101, "reportType": 1, "dateFrom": "2024-01-29", "dateTo": "2024-01-29", "bankPaymentSum": "12.50", "penaltySum": "2"},
            {"reportId": 102, "reportType": 2, "bankPaymentSum": "12.50"},
        ])
        detail = FakeResponse([{
            "rrdId": 9007199254740993, "reportId": 101, "nmId": 123456789, "vendorCode": "K-15",
            "title": "Кольцо", "docTypeName": "Продажа", "quantity": 1,
            "retailAmount": "100", "forPay": "80", "penalty": "2", "rrDate": "2024-01-29",
            "vw": "15.442", "vwNds": "3.09", "reportType": 2, "currency": "RUB",
            "sellerOperName": "Продажа", "giId": 501, "orderId": 8567,
            "srid": "must-not-be-saved", "tin": "must-not-be-saved",
        }])
        with patch.object(wb_api, "SUPABASE_SERVICE_ROLE_KEY", "private"), \
             patch.object(wb_api, "create_client", return_value=supabase), \
             patch.object(wb_api, "now_moscow", return_value=wb_api.datetime(2024, 1, 29, tzinfo=wb_api.MOSCOW_TZ)), \
             patch.object(wb_api, "wb_post", side_effect=[reports, detail, FakeResponse({}, 204)]) as post, \
             patch.object(wb_api.time, "sleep"):
            self.assertTrue(wb_api.fetch_finance_reports())
        summary_rows = supabase.tables["wb_finance_reports"].rows
        self.assertEqual(len(summary_rows), 1)
        self.assertEqual(summary_rows[0]["bank_payment_sum"], 12.5)
        saved = supabase.tables["wb_finance_details"].rows[0]
        self.assertEqual(saved["rrd_id"], "9007199254740993")
        self.assertNotIn("srid", saved)
        self.assertEqual(saved["wb_order_key"], wb_api._wb_order_digest("must-not-be-saved"))
        self.assertEqual(saved["wb_gi_id"], "501")
        self.assertEqual(saved["wb_report_type"], 2)
        self.assertEqual(saved["wb_assembly_id"], "8567")
        self.assertEqual(saved["wb_reward"], 15.442)
        self.assertNotIn("tin", saved)
        self.assertEqual(saved["sale_date"], "2024-01-29")
        self.assertNotIn("rrDt", post.call_args_list[1].kwargs["json"]["fields"])
        self.assertEqual(post.call_args_list[1].kwargs["json"]["rrdId"], 0)
        self.assertEqual(post.call_args_list[2].kwargs["json"]["rrdId"], 9007199254740993)

    def test_statistics_rows_are_deduplicated_by_source_and_srid(self):
        first = {"source": "orders", "srid_hash": "same", "last_change_at": "2026-12-01T10:00:00+03:00", "value": 1}
        newer = {"source": "orders", "srid_hash": "same", "last_change_at": "2026-12-01T11:00:00+03:00", "value": 2}
        different_source = {"source": "sales", "srid_hash": "same", "last_change_at": "2026-12-01T09:00:00+03:00", "value": 3}
        rows = wb_api._dedupe_statistics_rows([first, newer, different_source])
        self.assertEqual(len(rows), 2)
        self.assertIn(newer, rows)
        self.assertIn(different_source, rows)


if __name__ == "__main__":
    unittest.main()
