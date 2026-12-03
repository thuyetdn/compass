# {{taskId}}: <tiêu đề ngắn>
Loại: {{type}}
Phạm vi: <file/module sẽ đụng>
Lệnh test: <lệnh test riêng của task, chạy ở gốc dự án (nhiều repo: trong thư mục từng repo); xoá dòng này để dùng "test" trong config>
Ảnh thiết kế: <đường dẫn trong dự án hay URL của ảnh thiết kế, cách nhau bằng dấu phẩy; không có ảnh thì xoá dòng này và dòng dưới>
Hệ số scale: <số, ví dụ 1.25> — <cách đo: chi tiết đã biết kích thước, ví dụ thanh menu thật 60px đo trên ảnh được 75px>

{{requirements}}## Mục tiêu
<1-3 câu. Xong nghĩa là gì.>

{{environment}}## Ràng buộc
<không đổi API / backward compatible / theo ADR-002... — ghi "Không có" nếu thật sự không có>

## Rủi ro hồi quy
<tính năng cũ nào có thể vỡ — BẮT BUỘC, không được để trống>

## Bẫy đã gặp
<compass spec liệt kê các bẫy trong .knowledge/decided/pitfalls.md khớp Phạm vi, kèm dòng để chép vào đây; không có bẫy nào khớp thì ghi "Không có">

{{realWorld}}
## Test cases
<Loại "{{type}}" cần tối thiểu {{minTests}} test cases, đủ các lớp: {{layers}}>

| ID | Lớp | Mô tả | Kỳ vọng | Ưu tiên |
|----|-----|-------|---------|---------|
| H1 |  | {{acTag}} |  | P0 |
