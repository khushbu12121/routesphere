# RouteSphere incident runbook

Each scenario lists **symptom → where to look → likely root cause → fix → regression guard**.
All API logs are structured JSON with `requestId`; every HTTP response carries `x-request-id`.
Useful endpoints: `GET /ready` (DB + optimizer), `GET /metrics` (GPS accepted/duplicate/out-of-order counters, 5xx count).

## 1. Incorrect GPS position (vehicle shown in the wrong place)
- **Look:** `SELECT event_id, lat, lng, recorded_at, received_at, out_of_order, anomaly FROM gps_events WHERE shipment_id = $1 ORDER BY recorded_at DESC LIMIT 50;` compare with `shipments.current_lat/lng, last_location_at`.
- **Likely causes:** a device sending a glitch fix (flagged `anomaly = implausible_jump:*`); device clock skew (fixes flagged `out_of_order`, or rejected as "in the future"); lat/lng swapped by an integration (fails range checks or shows a jump).
- **Fix:** latest position is only ever moved by in-order, plausible fixes, so a bad fix cannot overwrite a good one. To repair a wrong projection: `UPDATE shipments SET (current_lat, current_lng, last_location_at) = (SELECT lat, lng, recorded_at FROM gps_events WHERE shipment_id=$1 AND NOT out_of_order AND anomaly IS NULL ORDER BY recorded_at DESC LIMIT 1) WHERE id=$1;`
- **Guard:** tests `flags physically impossible jumps`, `stores out-of-order events but never moves the latest position backwards` (api/tests/tracking.test.ts), `test_projection_skips_impossible_jump` (optimizer).

## 2. Delayed tracking (positions stop updating)
- **Look:** `/metrics` `gpsAccepted` not increasing; logs `gps_event_flagged` with `out_of_order` spikes (device buffering then flushing); `SELECT max(received_at) - max(recorded_at) FROM gps_events` for ingestion lag; 409 `SHIPMENT_NOT_TRACKABLE` (status not trackable).
- **Fix:** late events are still stored, so history self-heals once the device reconnects; the dashboard "Last ping" shows staleness.
- **Guard:** batch test with mixed outcomes; consider alerting when `now() - last_location_at > 15 min` for in-transit shipments.

## 3. Route calculation failure
- **Look:** API returns `503 ROUTE_SERVICE_UNAVAILABLE` (optimizer down/timeout) or `422 ROUTE_INPUT_INVALID` (bad stop data); logs `optimizer_call_failed` with attempt number; `GET /ready` shows `optimizer: down`.
- **Behaviour:** route optimization fails safely (no partial plan is written: plan + stop sequence are saved in one transaction). ETA keeps working via the local fallback (`source: "fallback"`).
- **Fix:** restart the optimizer; for 422 inspect stop windows (window_start > window_end) or duplicate ids.
- **Guard:** `returns 503 with a safe message when the route service is unavailable`, `ETA falls back…` tests; pytest validation tests.

## 4. Queue / job backlog (delay detection lagging)
- **Look:** logs `delay_job_failed`; shipments past `promised_by` still not `delayed`.
- **Behaviour:** the job is idempotent and uses `FOR UPDATE SKIP LOCKED`, so overlapping runs never double-process; it can be triggered manually via `POST /tracking/detect-delays`.
- **Guard:** `delay detection flags overdue shipments once (idempotent) and notifies`.

## 5. Notification outage
- **Look:** notifications with `channel_status = 'failed'` (dashboard alert "External notification delivery failed"); logs `notification_delivery_failed` with attempts.
- **Behaviour:** in-app notifications are persisted first and are never lost; external delivery retries 3× with exponential backoff; failures are recorded.
- **Recovery:** `POST /notifications/:id/retry` (ops) re-delivers; for a bulk outage: loop over `SELECT id FROM notifications WHERE channel_status='failed'`.
- **Guard:** `retries a flaky provider…`, `marks delivery failed after max attempts…` tests.

## RCA template
1. Timeline (first symptom, detection, mitigation, resolution) with request ids.
2. Impact (shipments/customers affected; query used).
3. Root cause (one sentence) and contributing factors.
4. Fix + regression test added (file/test name).
5. Prevention (alert, constraint, validation, or runbook change).
