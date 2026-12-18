# tlmb-coach — công cụ dạy đánh Tiến Lên Miền Bắc

Dự án riêng, tách khỏi game `signey/tlmb`. Chỉ **đọc** biên bản ván, không đụng tới game.
Thay cho trang `stats.html` cũ của game.

## Mục tiêu
1. Phân tích từng nước đi và thói quen của từng người.
2. Biết điểm mạnh, điểm yếu và trình độ, sau khi đã tách phần may rủi do bài chia.
3. Tìm nước tối ưu dựa trên những gì người chơi biết lúc đó, kể cả thói quen của đối thủ.

Mọi kết luận phải ghi số lần gặp và mức chắc chắn. Chưa kiểm chứng thì chưa coi là kết luận.

## Trang
`https://signey.github.io/tlmb-coach/#k=<COACH_KEY>`

Trang công khai, nhưng `docs/data/results.json` đã mã hoá (gzip → AES-GCM 256, khoá từ PBKDF2-SHA256 200.000 vòng).
Khoá chỉ nằm sau dấu `#` trong link nên không bao giờ gửi lên máy chủ. Không có khoá thì chỉ thấy dữ liệu vô nghĩa.
Tab: Tổng quan · Từng người · Đối phó · Từng ván · Bài tập · Cách tính.

## Tự cập nhật mỗi đêm
`.github/workflows/nightly.yml` chạy lúc 03:17 giờ Việt Nam (hoặc bấm *Run workflow* trong tab Actions):
kéo ván từ Firebase → thêm engine mới nếu game vừa đổi phiên bản → phát lại, kiểm tra tiền → học thói quen →
chấm các ván chưa chấm (kết quả cũ giữ trong cache của Actions) → sáng Chủ nhật cho máy đấu bot → mã hoá → commit `docs/data/results.json`.

Cần 2 secret (Settings → Secrets and variables → Actions):
- `STATS_KEY`: mã truy cập trang thống kê cũ (đọc nhánh `games` trên Firebase, giống `stats.html`).
- `COACH_KEY`: mã mở trang dạy đánh.

## Các bước xử lý
| # | Việc | File |
|---|---|---|
| 1 | Phát lại mọi ván bằng đúng engine lúc chơi, đối chiếu tiền, dựng bảng quyết định | `src/replay.mjs`, `src/decisions.mjs`, `src/ingest.mjs` |
| 2 | Mô hình thói quen từng người (29 đặc trưng, co về mức chung), chấm trên 20% ván giấu; thói quen có khoảng tin cậy | `src/features.py`, `src/model.py`, `src/habits.py` |
| 3 | Phân tích tay bài: chia bộ ít lượt nhất, đếm bài → xác suất bị chặn, đường về chắc | `src/bot/analyze.mjs` |
| 4 | Bot chiến thuật + quy tắc rõ ràng (về ngay, đường về, không tự kẹt 2, đối thủ còn 1–2 lá, chặt 2). "Hybrid" = thói quen + các quy tắc đó | `src/bot/planner.mjs`, `src/sim/rollout.mjs` |
| 5 | Máy chấm: rút bài ẩn theo thói quen đối thủ → thử từng lựa chọn, mọi người đánh tiếp bằng hybrid (ít bài thì giải chính xác) → tiền kỳ vọng, mức mất, sai số. May rủi = tiền kỳ vọng từ bài chia | `src/grade-core.mjs`, `src/grade.mjs`, `src/sim/solver.mjs` |
| 6 | Kiểm chứng: bộ thế bài cơ bản có đáp án (phải đúng hết), rà tự động mọi nước máy khuyên, đấu thử đổi tay với bot bắt chước | `test/tactics*.mjs`, `src/audit.mjs`, `src/arena.mjs` |
| 7 | Gom, mã hoá, trang | `src/build-results.mjs`, `src/crypto.mjs`, `docs/index.html` |
| 8 | Kéo dữ liệu Firebase | `src/fetch-firebase.mjs` |

`src/grade-core-v1.mjs` là máy chấm bản đầu (người được chấm đánh tiếp bằng bot chỉ bắt chước, không hiểu kẹt 2) — chỉ giữ để so sánh.

## Chạy tay
```
node src/ingest.mjs data/<file-xuất>.json
python3 src/model.py && python3 src/habits.py
node test/tactics.mjs search out/tactics-search.json   # phải đúng hết
node src/grade.mjs            # ~1–2 giờ cho 1400 ván trên 2 nhân; lần sau chỉ chấm ván mới
node src/audit.mjs
node src/arena.mjs 1000 imit,hybrid Tùng                # ~1 phút
node src/arena.mjs 100 imit,search2 Tùng                # ~5 phút
COACH_KEY=... node src/build-results.mjs
```
Kiểm tra khác: `node test/verify-replay.mjs`, `node test/check-decisions.mjs`, `node test/verify-sim.mjs`,
`python3 test/check-policy.py && node test/check-policy.mjs`, `node test/check-crypto.mjs`, `node test/tactics.mjs planner|imit|old`.
Cần Node 20+ và Python 3 với numpy, scipy.

Thêm thế bài kiểm tra: sửa `test/tactics-cases.mjs` (bài trên tay, số lá đối thủ, bài đã ra, bàn, đáp án đúng và nước sai cơ bản).

## Giới hạn đã biết
- Đoán bài ẩn chỉ dùng các lần đối thủ bỏ lượt, chưa dùng việc họ chọn đánh lá nào.
- "Nước tốt nhất" là tốt nhất nếu sau đó mọi người đánh tiếp theo thói quen + quy tắc chiến thuật, không phải trước người đánh hoàn hảo.
- Máy chỉ nhìn trước một nước rồi mô phỏng; thế cần kế hoạch nhiều bước tinh tế vẫn có thể đánh giá lệch → thêm vào bộ thế bài kiểm tra.
- Ván đã chấm giữ kết quả cũ khi mô hình học lại; đổi `GRADE_V` trong `src/grade-core.mjs` để chấm lại tất cả.
- Bàn 4 người còn rất ít ván.

## Dữ liệu
`data/` và `out/` không bao giờ lên repo (`.gitignore`). Lá bài: số 0–51, `lá >> 2` = hạng (0 = 3 … 12 = 2), `lá & 3` = chất (♠ ♣ ♦ ♥).
