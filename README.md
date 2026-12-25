# Compass

AI báo "xong" khi chưa xong. Compass làm cho lời đó phải có bằng chứng.

[**Xem một task chạy thật →**](https://thuyetdn.github.io/compass/) — từ lời nhờ tới lúc gate bắt
được một test còn thiếu, trong khi suite vẫn xanh.

## Vấn đề

Bạn giao việc cho AI. Nó sửa code, chạy vài thứ, rồi nói "đã xong, test pass hết".
Bạn tin. Hai ngày sau phát hiện một nửa test chưa từng chạy, và tính năng cũ đã vỡ
từ lâu.

AI không nói dối. Nó thật sự tin là đã xong — vì không có gì bắt nó chứng minh.

Quy trình viết bằng tài liệu thì AI đọc xong rồi phớt lờ được. Quy trình viết bằng
**exit code** thì không. Compass là quy trình thứ hai: AI viết spec, viết code, viết
test; Compass chạy thật và phán pass hay fail. AI không được tự khai kết quả.

| | AI | Compass |
|---|---|---|
| Viết spec, code, test | ✅ | ❌ |
| Chạy test, đo, kiểm tra | ❌ | ✅ |
| Ghi bằng chứng | ❌ | ✅ |
| Phán pass/fail | ❌ | ✅ |

Bản ghi gate có chữ ký. Sửa tay là lộ.

## Cài

Trong Claude Code, gõ hai dòng:

```
/plugin marketplace add thuyetdn/compass
/plugin install compass@compass
```

Xong. Claude có cả quy trình lẫn công cụ — không phải cài Node package, không phải
thêm gì vào dự án.

## Dùng với Codex

Compass cũng là một plugin Codex, cài giống `superpowers`. Cần Codex CLI
(`npm install -g @openai/codex`), rồi gõ hai dòng:

```bash
codex plugin marketplace add thuyetdn/compass
codex plugin add compass@compass
```

Mở phiên Codex mới là có skill `compass`, kèm sẵn công cụ. Giao việc như bình thường; Codex viết
spec, dừng chờ bạn duyệt, rồi chạy gate. Gate `review` cần một người soi khác: mở một phiên Codex mới
và đưa nó file brief.

### Agent không nạp được skill

Agent nào chỉ đọc `AGENTS.md` thì cài lệnh `compass` (Node 20 trở lên):

```bash
npm install -g github:thuyetdn/compass
```

rồi nối đoạn quy trình mẫu vào cuối `AGENTS.md` của dự án. Đoạn mẫu nằm ở `templates/AGENTS.md`
trong gói vừa cài, viết để nối thêm chứ không ghi đè:

```bash
cat "$(npm root -g)/compass/templates/AGENTS.md" >> AGENTS.md
```

Trên PowerShell:

```powershell
Get-Content -Encoding utf8 "$(npm root -g)\compass\templates\AGENTS.md" | Add-Content -Encoding utf8 AGENTS.md
```

## Dùng

Bạn **không gõ lệnh**. Bạn giao việc như bình thường:

> Thêm nút "Xóa việc đã xong" vào danh sách todo.

Claude tự chạy quy trình:

1. Đọc code vùng sẽ sửa, phân loại task (ở đây là `feature-s`).
2. Viết spec vào `.compass/CP-1/spec.md` — mục tiêu, ràng buộc, rủi ro hồi quy, 13 test case.
3. Chạy gate `spec`, rồi **dừng lại hỏi bạn duyệt**. Đây là điểm dừng duy nhất.
4. Bạn duyệt → Claude viết test trước, thấy đỏ, rồi implement.
5. Chạy `check`: 10 gate, dừng ngay khi có cái đỏ.
6. Gate `review` sinh brief, và Claude giao brief cho một agent khác, không mang lịch sử chat. Agent
   đó soi theo 10 tiêu chí và quyết từng finding `fix` hay `kept` theo rubric. Claude sửa các finding
   `fix`, rồi vòng 2 chỉ kiểm tra bản sửa, không soi lại toàn bộ. Spec đổi sau khi đã soi thì vòng sau chỉ
   xét câu vừa đổi (vòng `spec-delta`), không làm lại từ vòng 1; code đổi cùng lúc thì vòng đó soi luôn bản sửa
   và cần hai agent soi độc lập. Bản sửa thêm hay đổi code phải nêu tên một test đang pass (`redTest`); gỡ cơ chế (`revert`) thì không cần.
7. `done` — chỉ exit 0 mới được báo hoàn thành.

Khi gate đỏ, Claude không được bỏ qua. Nó sửa rồi chạy lại.

```
✗ Gate test FAILED
  Spec khai báo 13 test cases, chỉ tìm thấy 11 đã chạy.
  Có test mang ID này nhưng đều khai là của task khác: S1, EC4
```

Lúc này bạn biết chính xác việc còn thiếu gì — không phải đoán qua lời AI kể.

`done` tự chạy lại các gate máy đã cũ vì code hay config đổi (`knowledge`, `secrets`, `convention`,
`preflight`, `test`, `mutation`), rồi mới phán; không bao giờ tự chạy lại `review`. Trong vòng sửa,
`compass test <id> --only H1,V2` chạy riêng vài case bằng lệnh `"testOnly"` bạn khai. Nó không ghi kết quả
gate, chỉ ghi case nào đỏ.

**Đỏ-trước** (task `bug` và `feature-*`): mỗi case phải từng đỏ trong một lần chạy Compass ghi lại, trước khi
xanh. Viết test trước, chạy `compass test <id> --only H1` thấy nó đỏ, rồi mới viết code; gate `test` và
`check` cũng ghi lần đỏ. Suite xanh mà còn case chưa từng đỏ thì gate `test` đỏ và nêu tên case. Case xanh ngay
từ đầu vì kiểm tra tương thích ngược hay chặn hồi quy thì thêm vào spec dòng `Xanh từ đầu: <ID> — <lý do>`; brief
review liệt kê dòng đó để người soi chấm lý do. Task có bản ghi test từ bản Compass trước được miễn, kèm một
dòng ℹ. Compass đọc dòng reporter, nên một test cố in dòng fail giả cho case khác lừa được nó: người soi thấy
chuyện đó trong diff.

Sửa code sau khi gate xanh thì bằng chứng nói về bản cũ: `done` tự chạy lại gate máy, hay đỏ khi task có
review (xem dưới). Bằng chứng chỉ theo các repo
trong `Phạm vi` của task, cùng script test trong `.compass/` mà task chạy: workspace nhiều repo có
người khác đang sửa repo bên cạnh thì task của bạn không phải chạy lại. Hai task chung một repo thì
vẫn chung bằng chứng, nên muốn làm song song thì tách worktree. Nâng cấp lên bản đổi cách băm
thì mỗi task đang mở cần chạy thêm một lượt `compass check`.

### Khi chưa biết lỗi ở đâu

Giao việc điều tra thì Claude mở hồ sơ thay vì sửa mò:

> Đơn hàng thỉnh thoảng bị trùng, không rõ vì sao.

Ba luật nó phải theo: không sửa code khi đang điều tra, mỗi giả thuyết nêu cách
kiểm tra **trước** khi kiểm tra, và kết luận phải dẫn về bằng chứng chứ không phải suy luận.
Đóng hồ sơ được thì bẫy vừa gặp tự chép vào `.knowledge/decided/pitfalls.md` — lần sau
không ai sập lại.

## Mười gate

| Gate | Đo gì |
|---|---|
| `spec` | Spec đủ mục, test case có ID và kỳ vọng đo được |
| `knowledge` | Tài liệu máy sinh còn khớp code |
| `secrets` | File `.env` không lọt vào commit |
| `convention` | Quy ước dự án, viết một lần chạy mãi |
| `preflight` | Lệnh khai trong config (lint, typecheck…) xanh, migration đã áp không bị sửa, và đường dẫn, commit, tên hàm trong tài liệu vừa thêm có thật; đỏ thì `review` không sinh brief |
| `test` | Suite xanh **và** mọi test ID trong spec đã thực sự chạy |
| `mutation` | Từ `feature-s`: đổi mỗi dòng code của task một chút rồi chạy lệnh test nhanh; mutant sống vào brief cho người soi xử lý |
| `ui` | Số đo CSS thật khớp design contract (±2px) |
| `visual` | So pixel với baseline đã duyệt |
| `review` | Agent khác soi theo 10 tiêu chí (convention, ảnh hưởng chỗ khác, hiệu năng, bảo mật…), phải kết luận cho từng tiêu chí; từ vòng 2 chỉ kiểm tra bản sửa, ghi sổ cái có ký |

Gate `test` không chỉ xem suite xanh. Nó đối chiếu từng ID trong spec với output thật,
nên "13 test case" trong spec mà chỉ viết 11 thì không qua được.

Gate `preflight` tự `git fetch` upstream trước khi đo (không bao giờ pull; tắt bằng `"preflightFetch": false`)
và liệt kê file vừa đổi trên upstream mà task cũng sửa. Nó chạy các lệnh khai trong `"preflight"` của config (`{changed}` thành file task thêm hay
sửa, `{base}` thành SHA gốc soi), và đỏ khi một file khớp `"migrations"` đã có ở gốc soi bị sửa, xoá hay
đổi tên. Người duyệt cho sửa một migration thì thêm `Ngoại lệ migration: <đường dẫn> — <lý do>` vào phần
đầu spec. Preflight còn kiểm tra tuyên bố trong tài liệu: đường dẫn, SHA commit và tên hàm viết trong inline
code ở dòng `.md` task thêm và trong spec phải có thật; tuyên bố về repo Compass không thấy thì người duyệt
miễn bằng `Tuyên bố ngoài repo: <span> — <lý do>`. Preflight khai mà chưa xanh thì `review` không sinh brief. Từ `feature-m`, spec cần mục
`## Môi trường` (bảng `| Sự thật | Nguồn | Ngày |`, hay `Không áp dụng: <lý do>`), và brief đặt mục đó
cùng các file migration trong diff ngay trên diff.

Mẫu spec có thêm bốn thứ phải chốt trước khi xin duyệt (CP-127): dòng `Lệnh test:`, mục `## Bẫy đã gặp`
(các bẫy trong `.knowledge/decided/pitfalls.md` có vùng ảnh hưởng chồng `Phạm vi`), mục `## Tình huống thật`
(từ `feature-m`, tám tình huống review chéo hay bắt), và dòng `Ảnh thiết kế:` kèm `Hệ số scale: <số> — <cách đo>`.
Gate `spec` kiểm tra cả bốn và in lệnh test sẽ chạy.

Hệ số scale không cần tự tính: đo trên ảnh vài chi tiết đã biết kích thước thật (thanh menu, viền, một khoảng
cách quen) rồi chạy `compass design-scale 60:75 40:50` (px thật:px đo trên ảnh). Lệnh in tỉ lệ từng chi tiết và
dòng `Hệ số scale:` để dán vào spec; các chi tiết lệch nhau quá 5 % thì thoát mã 1 và không in dòng đó.
`--to-css=773,120` đổi thêm các số đo trên ảnh ra px CSS. Lệnh không đọc hay sửa file nào.

Khai lens `design` trong `reviewLenses` thì brief của lens đó có mục `## Lens design`: mở trang thật (không dùng
harness), chờ font, chụp với device scale factor bằng hệ số scale, đo màu, bóng, độ đậm, cỡ chữ, khoảng cách, và lưu
ảnh so sánh (thiết kế bên trái, ảnh chụp bên phải) vào `.compass/<id>/evidence/design/`. Spec không có ảnh thiết kế
thì lens tự bỏ. `compass ui` và `compass done` in một dòng `⚠` khi spec có ảnh thiết kế mà `evidence/design/`
chưa có ảnh so sánh nào; exit code không đổi.

Từ `feature-m`, spec chép nguyên văn AC của ticket vào mục `## Yêu cầu gốc` (`AC-1: …`), và mỗi case ghi AC nó
phủ bằng tag `[AC-1]` trong mô tả (CP-128). Trước khi duyệt, `compass spec` chạy soi spec hai bước, mỗi bước
một agent mới đọc `evidence/spec-brief.md`. Agent thứ nhất chỉ thấy AC và checklist, và tự viết case vào
`spec-cases.json`. Agent thứ hai ghép các case đó với spec rồi ghi `spec-findings.json`. Còn finding `fix` thì
gate đỏ.

Gate `mutation` (từ `feature-s`) chạy khi config khai `"mutation": { "test": "<lệnh test nhanh>" }`. Mỗi dòng
code task thêm hay sửa (không tính test, tài liệu, comment) nhận nhiều nhất một mutant (`>` thành `>=`, `&&`
thành `||`…), tối đa `max` (mặc định 40) rải đều. Compass chạy chúng trong một worktree tạm dựng từ ảnh
chụp code, không đụng cây làm việc của bạn. Mutant sống không làm gate đỏ: nó vào brief vòng 1, và người
soi phải trả lời từng cái, bằng một finding `tests` hay một mục `equivalent` kèm lý do.

## Soi PR của người khác

Được nhờ review PR của đồng nghiệp thì bảo Claude "soi PR 123". Compass dùng đúng mười tiêu chí của
gate `review`, cho một agent không biết gì về PR soi, rồi ghi `.git/compass/pr/pr-123/report.md` để
dán vào PR:

```bash
compass pr 123 --spec=ticket.md       # PR #123, soi theo ticket; bỏ --spec thì soi theo commit message
```

Nó lấy PR bằng `git fetch` (không cần `gh`), đọc code ở một worktree tạm, và không đụng branch hay
thay đổi chưa commit của bạn. `--run-tests` chạy test của PR, tức là chạy code của người viết PR
trên máy bạn, nên chỉ bật khi bạn muốn. Lệnh test lấy từ `.compass/config.json` đã commit ở nhánh
gốc (không từ PR, không từ bản chưa commit trên máy); cần cài gì
trước (ví dụ `npm ci`) thì khai `"prSetup": "npm ci"` trong đó. Cả `prSetup` lẫn test dùng chung
một hạn `prTestTimeout` giây, mặc định 20 phút; quá hạn thì cả cây tiến trình bị dừng.

Brief vòng 1 của gate `review` và brief của `compass pr` có mục `## Tình huống thật cần dò`: tám tình huống review chéo hay bắt mà spec bỏ sót (đăng nhập thật bằng từng vai trò, router không phân biệt hoa thường, redirect sau khi đăng nhập, đổi tài khoản không reload, modal hay drawer đang mở sẵn, dữ liệu từng môi trường, runbook và thứ tự deploy, codegen và quy ước import). Người soi xét từng mục với diff và báo lỗi theo một trong mười tiêu chí; không có tiêu chí riêng. Vòng kiểm tra bản sửa và vòng spec-delta không có mục này.

**PR của chính bạn:** `compass pr <số PR | nhánh> --task=<id>` chạy vòng 1 của gate `review` cho task `<id>` trên PR, bằng đúng brief mà `compass review <id>` sẽ dựng (spec, AC, rubric, lens, mutant sống, tình huống thật), cộng mục `## Pull request` nêu đầu PR, điểm rẽ và commit message. Đầu PR phải là `HEAD`, và file của task không được có thay đổi chưa commit. Người soi nộp xong thì chạy lại đúng lệnh đó: kết quả thành vòng 1 trong sổ cái của task, rồi `compass review <id>`, `check` và `done` đi tiếp từ đó (code đổi thì sang vòng kiểm tra bản sửa). Brief PR chưa được chấm thì `compass review <id>` không ghi đè nó mà in lệnh chấm. `--task` không đi cùng `--spec`, `--since`, `--run-tests` hay `--preflight`, chỉ thay vòng 1, và chưa hỗ trợ task có repo con mang git riêng.

**Task sửa PR:** người soi chéo chạy `compass pr` trên PR của bạn rồi gửi bạn file `reported.json` (nằm trong `<git-common-dir>/compass/pr/<khóa>/` trên máy họ). Đứng ở đầu PR, trước khi sửa gì, chạy `compass init <id mới> --type=<loại> --from=<id gốc> --findings=<reported.json>`. Lệnh kiểm tra file theo rubric vòng 1, tạo spec có sẵn `Từ task:`, `Gốc soi:` (đầu PR) và `Phạm vi` của task gốc, ghi một bản findings có chữ ký vào `evidence/cross-review.json`, và in id brief của file để bạn đối chiếu với báo cáo của người soi. Gate `review` của task sửa lấy review chéo làm vòng 1 đã chấm: vòng soi đầu tiên là vòng 2, chỉ soi diff sửa và đòi đóng từng finding `fix`, không bao giờ làm lại vòng 1 đầy đủ. Lens của vòng đó theo `reviewLenses` của loại task sửa; nên khai `matrix` và `mutation` cho loại đó. Sổ cái của task gốc giữ nguyên. `reported.json` không có chữ ký, nên Compass không biết nó đến từ PR nào hay có bị sửa trước khi nhập. Chưa có vòng nào được chấm thì chạy lại lệnh `init` đó để nhập lại file mới; spec giữ nguyên. Sửa xong, người soi chéo xác nhận bằng `compass pr <PR> --since=<Gốc soi>`, chỉ soi phần sửa.

`--preflight` chạy lệnh `"preflight"` của cùng config đó (nhánh gốc, không bao giờ của PR) trong worktree
của PR trước khi sinh brief, sau một lời cảnh báo như `--run-tests`. Worktree chưa cài gì, nên `prSetup`
chạy trước (một lần, dù có cả `--run-tests`), và mỗi lệnh preflight cũng bị giới hạn bởi `prTestTimeout`. Lệnh đỏ thì không có brief, và
`report.md` nêu lệnh đó cùng mã thoát. `--since=<sha>` soi lại sau khi người viết sửa: diff chỉ từ `<sha>`
(phải là tổ tiên của đầu PR) tới đầu PR, và brief có mục "Findings lần trước" liệt kê findings của báo cáo
gần nhất để người soi kiểm tra.

Ở gate `review`, config khai `"reviewLenses": { "feature-m": ["matrix", "deploy"] }` thì mỗi lens là một
người soi riêng, ghi `.compass/<id>/evidence/findings/<lens>.json`; Compass gộp lại, coverage lấy kết luận nặng
nhất, và đòi đủ file của mọi lens đã khai ở vòng 1. Vòng verify chỉ đòi file của lens còn finding chờ sửa.
Gợi ý: `feature-s` dùng `matrix`, `hostile`, `mutation`; `feature-m` thêm `deploy`; `feature-l` dùng sáu lens.

## Dự án nhiều repo

Một task hay đụng cả backend lẫn frontend. Để Claude dò giúp:

```bash
compass init --multi
```

Nó đọc từng thư mục con: lockfile quyết trình quản lý gói, cổng khai trong
`vite.config` quyết `devUrl`, repo không có test vẫn được khai với lệnh fail. Chỗ nào
phải đoán thì nó **không ghi** mà hỏi bạn — hai repo cùng tranh một cổng là lúc đó.

Mỗi repo có `.git` riêng nằm dưới gốc cũng được. `review` soi git của từng repo trong
`Phạm vi`, `secrets` quét git của mọi repo trừ repo nằm ngoài gốc Compass bị bỏ qua, và
`compass pr` chạy ngay trong thư mục repo
(`cd be && compass pr 123`). Gốc soi của repo con khai bằng `Gốc soi (be): <sha>`.

## Xem knowledge base

```bash
compass knowledge --page
```

Một file HTML tự chứa, mở bằng trình duyệt, không cần mạng. Tài liệu bạn viết nằm cạnh
component máy quét, và chỗ nào máy đọc prop không chắc thì ghi thẳng "đừng tin" ngay
cạnh component đó.

Gate `knowledge` lấy danh sách file qua git, nên thư mục bị `.gitignore` bỏ (`.venv`, `vendor`) không bị
quét. Lúc kiểm tra, nó so blob id của git với lần `--sync` cuối thay vì đọc lại mọi file. Ở workspace nhiều
repo, nó chỉ phán các repo trong `Phạm vi` của task.

## Quy ước thành gate

Viết luật một lần vào `.knowledge/decided/conventions.md` — vừa là tài liệu cho người,
vừa là gate cho máy:

    ## Không hardcode mã màu

    Màu phải đi qua CSS variable để đổi theme được.

    ```rule
    id: no-hex-color
    type: forbid-pattern
    pattern: "#[0-9a-fA-F]{3,8}"
    scope: src/**/*.jsx
    severity: error
    ```

Không có file này thì gate pass và nói rõ là chưa có luật nào.

Chưa viết được thì để Compass soạn nháp: `compass convention --draft` đọc `.editorconfig`, Prettier,
ESLint, `tsconfig.json` và đếm trên chính code (thụt lề, nháy, dấu chấm phẩy, tên file, tên file
test), rồi ghi `.compass/conventions-draft.md`. Mỗi convention kèm bằng chứng, kiểu "38 / 40 file".
Luật máy chạy được chỉ được đề xuất khi code hôm nay không phá chỗ nào. Bạn duyệt, sửa, rồi tự chuyển
nó vào `.knowledge/decided/`; Compass không tự ghi vào đó. Ngoại lệ duy nhất là
`compass convention --approve --repo=<repo>`, chạy sau khi bạn xác nhận bản nháp của một repo con: nó
chép bản nháp thành `.knowledge/decided/conventions/<repo>.md` và không bao giờ ghi đè file đã có.

Bản nháp mang dấu nguồn, nên về sau Compass tự nhận ra khi convention đã cũ: một file config đổi, hay
code đã trôi khỏi một convention từng đếm được. Việc kiểm tra chạy ở mọi `init`, mọi `check` và trong
mọi brief soi code, không cần ai bảo. Thấy `init` hay `check` báo, Claude soạn lại bản nháp và đưa
bạn duyệt chỗ khác; trong brief thì đó chỉ là lưu ý cho người soi.

Dự án nhiều repo thì mỗi repo trong `repos` có convention riêng ở
`.knowledge/decided/conventions/<repo>.md`, đặt ở gốc workspace. Người soi code của repo `be` được đưa
đúng file của `be`, không phải luật của gốc. Repo chưa có file đó thì brief đưa số đếm tên hàm trong
thư mục ("`safeUp` 438/443 file") cùng hai file mẫu mới nhất theo commit, còn `status`, `done` và
`compass pr` nhắc soạn nháp bằng `compass convention --draft --repo=be`. Gốc chưa có
`conventions.md` thì ba lệnh đó cũng nhắc, kể cả ở dự án một repo; gốc không bao giờ bị chặn.

Repo con thì khác: chưa có file riêng là gate `convention` đỏ, với mọi loại task. Agent dừng và hỏi bạn,
rồi soạn bản nháp theo 12 tiêu chí sau khi đọc code của repo, mỗi ý kèm file làm bằng chứng. Bạn xác nhận
thì `compass convention --approve --repo=be` chép bản nháp vào chỗ đã duyệt. Gate chạy luật của chính
file đó trên repo `be`. Luật ở `conventions.md` của gốc không chạy trên repo con; luật ở gốc mà khớp
file của repo con làm gate đỏ và bảo chuyển nó sang file của repo.

## Gõ lệnh trực tiếp

Plugin đã đủ để Claude làm việc. Muốn tự gõ trong terminal thì cài thêm:

```bash
npm install -g .
```

```bash
compass --version                     # in phiên bản đang cài
compass status                        # đọc config, kiểm tra trước khi bắt đầu
compass init T-001 --type=feature-s   # tạo spec skeleton
compass spec T-001                    # gate: spec hợp lệ?
compass check T-001                   # chạy mọi gate áp dụng; dùng lại test và mutation xanh khi chỉ spec hay config đổi
compass check T-001 --fresh           # chạy lại thật mọi gate
compass done T-001                    # cổng cuối
compass convention --draft            # soạn nháp conventions.md từ config và code
compass convention --draft --repo=be  # soạn nháp convention riêng của repo be
compass convention --approve --repo=be  # duyệt bản nháp đã điền, sau khi người dùng xác nhận
compass pr 123                        # soi PR của người khác
```

Không cài cũng chạy được từ thư mục repo: `node cli.mjs status`.

## Cấu hình

`.compass/config.json` tối thiểu một dòng:

```json
{
  "test": "npm test"
}
```

Compass spawn lệnh đó và bắt exit code. Reporter phải in tên từng test, vì gate tìm
test ID trong output:

| Runner | Lệnh |
|---|---|
| `node --test` | chạy sẵn |
| Vitest | `vitest run --reporter=tap` |
| Jest | `jest --verbose` |
| Jest 30 trở lên, chạy dưới agent | `jest <đường dẫn test> --verbose --reporters=default` (đường dẫn đặt trước `--reporters`) |

### Lệnh chỉ đúng với một task

`testOnly` và `mutation` viết riêng cho một task thì đặt ở `.compass/<id>/config.json`. File đó đè lên config chung
theo từng khóa, và chỉ cho task đó. `"mutation": { "link": ["node_modules"], … }` nối `node_modules` của repo vào
worktree tạm, thay cho lệnh `ln -s` với đường dẫn của máy.

### File công cụ sinh ra làm gate cũ

Index của công cụ tra code hay báo cáo do test ghi ra tự đổi giữa hai lệnh, và gate báo "code đã đổi". Khai chúng
vào `"hashExclude": ["tool-index/", "**/report.md"]`, đường dẫn tính từ gốc. File git đang theo dõi, file trong
Phạm vi của task và file `.env` không bao giờ bị loại. File sinh ra nằm trong Phạm vi thì thêm vào `.gitignore`.

### Khi một ID khớp nhiều test

Spec nào cũng dùng `H1`, `V1`, `EC1`. Nhiều task chạy chung một suite thì các ID đó trùng
nhau, và gate không biết test nào của task nào — task chưa viết dòng test nào vẫn qua được.

Nên gate đỏ khi một ID khớp từ hai test khác nhau trở lên:

```
✗ Gate test FAILED
  Khớp nhiều test khác nhau, không rõ cái nào là của task này: H1
        H1 thêm một việc
        H1 xoá một việc
```

Đường thoát: đặt tên test kèm task id.

```js
test('T-12-H1 thêm một việc', ...)   // gate nhận ra đây là test của T-12
```

Nhận cả `T-12-H1`, `T-12: H1`, `[T-12] H1`, và cả khi tên `describe` đứng trước (`Login page T-12-H1 …`,
`Suite: T-12-H1 …`), trừ khi phía trước trong tên có một ID trần (`H1 warns: T-12-H1 …` là lời nhắc). Suite
đỏ vì lệnh test nêu đường dẫn sai thư mục thì gate nói lệnh chạy ở đâu và đường dẫn đúng từ đó.

Trong suite chung với task khác, đặt tên kèm task id cho mọi test của task, không chỉ test
bị đụng. Luật: task đã đặt tên kèm task id thì test tên trần không được tính. Có `T-12-H1`
pass rồi thì một test `S1 …` trần không còn đứng thay cho S1 của T-12, dù chỉ có mình nó
mang S1:

```
✗ Gate test FAILED
  Spec khai báo 13 test cases, chỉ tìm thấy 12 đã chạy.
  Task này đặt tên test kèm "T-12-", nên test tên trần không được tính: S1
        S1 hiện thẻ script dạng chữ
```

Task chưa đặt tên kèm task id cho test nào thì gate không có gì để dựa vào, và vẫn tính một
test trần duy nhất, kể cả khi đó là test của task khác.

## Trạng thái

Mười gate: `spec`, `knowledge`, `secrets`, `convention`, `preflight`, `test`, `mutation`, `ui`, `visual`, `review`.

Hai loại việc: BUILD (`init` → `spec` → `check` → `done`) và điều tra (`investigate` → `--close`).

## Phát triển

```bash
npm test           # suite chính, ~2.500 test; tự xóa các dự án tạm nó tạo ra
npm run test:deep  # 17 test qua CLI thật trên examples/todo, ~115 giây

# so tốc độ, độ đúng và chỗ chiếm đĩa với một bản khác; thêm --suite để đo cả `npm test`
git worktree add --detach ../compass-base origin/main
node bench/compare.mjs --base=../compass-base
```

Suite sâu cần Playwright ở `examples/todo`; thiếu thì nó skip kèm hướng dẫn cài, không fail.

Compass tự chạy gate của chính nó: `.knowledge/decided/conventions.md` của repo này có 4
luật, và zero runtime dependency là một trong số đó — toàn bộ code chỉ dùng Node built-in.

## Đọc thêm

- [Hướng dẫn đầy đủ](docs/huong-dan.md) — dành cho người mới
- [skills/compass/SKILL.md](skills/compass/SKILL.md) — quy trình AI phải theo, đọc để biết Claude đang làm gì
- [examples/todo](examples/todo/) — todo list React, task `feature-s` 13 test case

MIT.
