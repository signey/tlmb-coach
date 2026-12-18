# tlmb-coach — công cụ dạy đánh Tiến Lên Miền Bắc

Dự án riêng, tách khỏi game `signey/tlmb`. Chỉ **đọc** biên bản ván, không đụng tới game.

## Mục tiêu
1. Phân tích từng nước đi và thói quen của từng người.
2. Biết điểm mạnh, điểm yếu và trình độ, sau khi đã tách phần may rủi do bài chia.
3. Tìm nước tối ưu dựa trên những gì người chơi biết lúc đó, kể cả thói quen của đối thủ.

Mọi kết luận phải ghi số lần gặp và mức chắc chắn. Chưa kiểm chứng thì chưa coi là kết luận.

## Giai đoạn
| # | Việc | Trạng thái |
|---|---|---|
| 1 | Kho dữ liệu: phát lại mọi ván bằng đúng engine lúc chơi, đối chiếu tiền, dựng bảng quyết định | **xong** |
| 2 | Mô hình từng người (giữ 2, tách bộ, mở bài, thời gian nghĩ), kiểm tra trên ván giấu đi | **bước đầu xong** |
| 3 | Máy tìm nước: giải chính xác cuối ván, ISMCTS cho đầu và giữa ván, tính theo tiền kỳ vọng; cho đấu với bot bắt chước | |
| 4 | Trang dạy (chỉ chủ repo xem bằng link có khoá), thay `stats.html` | |
| 5 | GitHub Actions: mỗi đêm kéo ván mới từ Firebase, chấm, ghi kết quả vào nhánh có khoá | |

## Cấu trúc
```
engines/<APP_V>/engine.mjs   engine của từng phiên bản game (lấy từ lịch sử repo tlmb)
src/replay.mjs               phát lại một ván bằng đúng engine
src/decisions.mjs            biến một ván thành các dòng quyết định
src/ingest.mjs               file xuất → out/games.jsonl.gz, out/decisions.jsonl.gz, out/ingest-report.json
src/features.py              đặc trưng cho từng lựa chọn của một quyết định
src/model.py                 mô hình lựa chọn chung + riêng từng người, chấm trên 20% ván giấu → out/model.json
src/habits.py                thói quen trong tình huống khó + thời gian nghĩ, khoảng tin cậy 90% → out/habits.json
src/report.py                gom thành bảng nhỏ cho trang xem → out/report/*.json
test/verify-replay.mjs       mọi ván phải khớp tiền
test/check-decisions.mjs     kiểm tra tính nhất quán của bảng quyết định
data/, out/                  dữ liệu ván — KHÔNG đưa lên repo (xem .gitignore)
```

## Chạy
```
node test/verify-replay.mjs data/<file-xuất>.json
node src/ingest.mjs data/<file-xuất>.json
node test/check-decisions.mjs
python3 src/model.py      # ~5 phút trên 2 nhân
python3 src/habits.py
python3 src/report.py
```
Cần Node 20 trở lên; Python 3 với numpy và scipy.

Khi game ra phiên bản engine mới: thêm `engines/<APP_V mới>/engine.mjs`. Ván có phiên bản không có trong `engines/` sẽ dùng bản gần nhất trước nó, và `verify-replay` sẽ báo nếu tiền lệch.

## Một dòng quyết định
| Trường | Ý nghĩa |
|---|---|
| `g`, `k`, `s`, `p` | ván, thứ tự nước, ghế, tên người |
| `np`, `r`, `lead` | số người chơi, vòng thứ mấy, có phải mở vòng |
| `tbl` | bộ đang trên bàn (`ty` loại, `c` lá, `by` ghế) hoặc `null` |
| `h`, `pub` | bài trên tay, bài đã ra từ đầu ván |
| `opp` | đối thủ theo thứ tự đi sau: ghế, số lá, đã bỏ vòng này chưa |
| `legal`, `canPass`, `ch` | các nước hợp lệ, có được bỏ lượt, nước đã chọn (`-1` = bỏ lượt) |
| `forced` | chỉ có một lựa chọn, không tính vào chấm |
| `think`, `why` | thời gian nghĩ (ms), `manual` / `timeout` / `offline` / `auto` |
| `hidden` | bài thật của đối thủ. Chỉ dùng để chấm, người chơi không biết |
| `res`, `win` | tiền cuối ván của người này, có thắng không |

Lá bài: số 0–51, `lá >> 2` = hạng (0 = 3 … 12 = 2), `lá & 3` = chất (♠ ♣ ♦ ♥).
