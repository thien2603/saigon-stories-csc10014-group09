# FIT HCMUS / Qwen travel assistant

2026-12-10: added category/region replacement alternatives, duration/window editing, scoped day rebuild, fingerprinted choice selection and route/timeline previews. See [contracts and test guide](../../../../docs/Discovery_Completion.md). Existing single-action calls remain supported; new decisions still pass canonical planning validation and never write directly.

Real compatible Chat Completions integration using the existing `httpx` dependency. Defaults: model `Qwen-27B`, API base `https://api-fit.hcmus.edu.vn/v1`. No extra SDK installation is needed.

## Configuration

Use process variables `FITAI_API_KEY`, `FITAI_BASE_URL`, `FITAI_MODEL`. For this local demo, the provider also reads those three names from `backend/.env.local` (gitignored); process variables take precedence. The supplied key has been configured privately there. It is never placed in a Vite variable, client bundle, dataset, prompt or returned error body. This provider-specific reader does not load unrelated `.env` settings into the rest of the backend. Changes are read on the next call.

## API

- `GET /api/v1/travel/ai/status`: configured/model/provider only; no paid model call.
- `POST /api/v1/travel/ai/interpret`: `{message, current?}` returns typed form fields, explanation/questions and canonical required-place sources. Does not create/save a trip. The model cannot edit origin coordinates.
- `POST /api/v1/travel/ai/assistant`: `{message, trip, dayIndex, history?:[]}` returns answer/sources and optionally a validated proposal. Actions: answer/recommend, relax day, add/remove/replace stop, change mode, optimize order, regroup days. All model IDs/schema are checked. Backend computes routes/hours/prices/radius, protects locked/visited/required stops, preserves permitted modes and never increases budget/km caps. Only the user's Apply button saves through the existing private revision-protected library.

Mutating replies describe actual server-calculated deltas, not an unchecked model claim. Unknown hours/price remain unknown; missing planning data cannot be fabricated to add a cafe. Canonical source cards accompany answers; model-generated answer text should be checked against the linked snapshot facts and original sources.

POSTs use browser origin/client checks and 30 AI requests/hour/IP. One allowlisted model decision per call; no arbitrary code/tool execution loop or silent regex/demo fallback. Max 1,600 output tokens, provider HTTP timeout 90 s, form deadline 110 s, assistant end-to-end 210 s, client 220 s. Authentication/provider/schema failures preserve the current form/trip and return sanitized messages.

The model receives a compact 40-record source catalog, planning constraints, place/status/mode rows and last six chat messages. Account email/password/session/CSRF, display metrics, exact origin coordinates and GPS history are not forwarded. Chat is transient browser memory, cleared on trip/account change or reload; applied itineraries persist normally.

Optimization/regrouping still require an unstarted trip. Pending-stop removal/mode proposals can be validated on an active trip, but this is not replanning from the current clock/GPS position. Versioned undo, weather, live transit schedules and bookings remain future work.

## Test

`pytest tests/test_travel_ai.py` covers source IDs, schema, transport/lock/progress/cost guards, private context, canonical links, rate limits, JSON formatting, auth failures and config precedence. Playwright uses a dummy key and separate compatible fixture at port 8003, never the school key. Live Qwen + OSRM review files are under `docs/ui-review/ai`.

Live prompts: `Đi 2 ngày, 10 km mỗi ngày, 18 km toàn chuyến, ngân sách cả nhóm 1,2 triệu cho 2 người, thích văn hóa và ăn uống, đi bộ kết hợp taxi.`; `Gợi ý hai điểm chụp ảnh ở trung tâm trong dataset, nêu thông tin còn thiếu. Không chỉnh lịch.`; `Ngày nhẹ nhàng hơn, bớt một điểm chưa đi và giữ nguyên các điểm khóa.`; `Tối ưu thứ tự ghé điểm ngày này nhưng giữ các địa điểm và phương tiện.`

Verify form values separately; information-only answers must not change the itinerary. Edit proposals require Apply/Keep. Keep preserves storage; Apply persists the validated trip after reload (chat itself is not persisted).

Checks: 84 backend, 33 frontend unit, 17 E2E passed; build succeeded. Live calls verified form extraction, grounded answers and an OSRM-validated 4-to-3-stop proposal. Layout/storage QA replayed the captured real responses after a disk-full screenshot failure, explicitly marked usedCapturedLiveResponses in the review record; no additional live model calls were made just to regenerate screenshots.
