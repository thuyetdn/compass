# Hướng dẫn dùng Compass

Compass buộc AI chứng minh việc đã xong bằng lệnh chạy thật, thay vì tự báo "xong". AI viết spec,
code và test; Compass chạy test, đối chiếu, ghi bằng chứng có chữ ký, và chỉ nó được phán pass hay
fail.

Bài này dành cho dev trong team dùng thử và đánh giá. Đọc xong bạn cài được và chạy được một task
tới `done`.

## Cài đặt

Cần Node 20 trở lên và git. Compass không có dependency nào.

Trong Claude Code, cài plugin. AI sẽ có cả quy trình (skill `compass`) lẫn công cụ:

```
/plugin marketplace add thuyetdn/compass
/plugin install compass@compass
```

Repo công khai, giấy phép MIT — không cần quyền gì thêm.

Muốn gõ `compass` trong terminal thì cài thêm từ thư mục repo:

```bash
npm install -g .
```

Không cài thì gõ `node <thư mục repo>/cli.mjs <lệnh>`, kết quả như nhau.

Lệnh test của dự án khai trong `.compass/config.json`. `compass init` tạo file này với
`"test": "npm test"`; sửa lại nếu dự án chạy test bằng lệnh khác. Reporter phải in tên **từng
test**, vì Compass đối chiếu test ID theo tên:

| Runner | Lệnh test |
|---|---|
| `node --test` | chạy sẵn |
| Vitest | `vitest run --reporter=tap` |
| Jest | `jest --verbose` |
| Jest 30 trở lên, chạy dưới agent | `jest <đường dẫn test> --verbose --reporters=default` (đường dẫn đặt trước `--reporters`) |

## Task đầu tiên

Thử trên dự án mẫu trước khi đem vào dự án thật:

```bash
cd examples/todo
npm install
npx playwright install chromium     # gate ui và visual cần
node ../../cli.mjs check TD-001     # dừng ở gate review và sinh brief
# đưa .compass/TD-001/review-brief.md cho một phiên AI mới soi
node ../../cli.mjs check TD-001     # chạy lại sau khi có findings.json
node ../../cli.mjs done TD-001
```

`TD-001` là task `feature-s` đã viết sẵn spec, code và 13 test. Đọc
[spec của nó](../examples/todo/.compass/TD-001/spec.md) để thấy một spec đạt chuẩn trông thế nào.

Lần `check` đầu dừng ở gate `review`, vì từ `feature-s` mọi task phải có một người soi khác: Compass
sinh brief rồi chờ. Mở một phiên AI mới, không mang lịch sử chat, bảo nó đọc brief và làm theo; nó
ghi kết quả vào `.compass/TD-001/evidence/findings.json`. Chạy lại `check` thì gate đọc kết quả, và
`done` đóng được task khi mọi gate xanh.

Gate máy cũ vì code hay config đổi thì `done` tự chạy lại `check` một lần rồi mới phán. Nó không tự chạy
lại khi spec đổi, khi bản ghi bị sửa tay, hay khi task có review mà code đã đổi; `--no-rerun` để tắt hẳn.

Khi chỉ spec hay config đổi, `check` dùng lại kết quả `test` và `mutation` xanh của lần trước, và nói ra điều đó.
Không gì đổi mà gõ lại `check` thì nó chạy thật. Vừa sửa spec vừa đổi thứ Compass không thấy (database, file git bỏ
qua, một file sửa tay trong `node_modules`) thì gõ `compass check <id> --fresh`.

Spec được duyệt một lần. Đổi phần yêu cầu sau khi đã soi thì review không làm lại từ vòng 1: vòng sau là
vòng `spec-delta`, người soi chỉ xét câu vừa đổi trên code hiện tại và ghi `"specDelta"` (`wording` hay
`behaviour`) kèm lý do. Code cũng đổi thì cùng vòng đó soi luôn bản sửa, và cần hai agent soi độc lập chạy song
song, mỗi agent một file. Vì vậy hãy sửa xong cả spec lẫn code rồi mới chạy `review`.

Muốn chạy nhanh vài case lúc đang sửa thì khai `"testOnly"` trong config và gõ
`compass test <id> --only H1,V2`. Lần chạy đó không tính là kết quả gate, nhưng case nào đỏ thì được ghi lại.

Từ `bug` trở lên, gate test đòi bằng chứng đỏ-trước: mỗi case phải từng đỏ trong một lần chạy Compass ghi lại
rồi mới xanh. Viết test trước, chạy `compass test <id> --only H1` thấy đỏ, rồi mới viết code. Case xanh ngay từ
đầu vì kiểm tra tương thích ngược hay chặn hồi quy thì ghi vào spec `Xanh từ đầu: <ID> — <lý do>`; người soi code
chấm lý do đó. Task có bản ghi test từ bản Compass trước được miễn.

`done` băm lại code của task và so với bản ghi gate: sửa code sau khi gate xanh thì bằng chứng cũ. Gate máy cũ
thì `done` tự chạy lại `check` (xem dưới); còn lại thì
`done` đỏ và bảo chạy lại `check`. Mã băm chỉ phủ các repo trong `Phạm vi`, file không thuộc repo
nào, và script trong `.compass/` mà lệnh test của task chạy. Sửa ở repo khác thì bằng chứng vẫn đúng.
Hai task chung một repo thì chung mã băm, nên muốn làm song song thì tách worktree. Nâng cấp Compass
lên bản đổi cách băm thì mỗi task đang mở cần chạy thêm một lượt `compass check`.

Trên dự án thật, mỗi task đi qua bốn lệnh:

```bash
compass init T-12 --type=bug     # tạo khung spec ở .compass/T-12/spec.md
compass spec T-12                # spec hợp lệ chưa? — DỪNG, chờ người duyệt
compass check T-12               # chạy mọi gate của loại task này
compass done T-12                # cổng cuối, đọc lại toàn bộ bằng chứng
```

Bạn không phải gõ những lệnh này nếu làm việc qua Claude Code: skill hướng dẫn AI gõ, và AI dừng sau
`compass spec` để chờ bạn duyệt. Việc của bạn là đọc spec, nhất là hai mục **Rủi ro hồi quy** và
bảng **Test cases**, rồi nói "duyệt" hay chỉ chỗ cần sửa.

Loại task quyết định số test tối thiểu và gate nào chạy:

| Loại | Dùng khi | Test tối thiểu | Gate |
|---|---|---|---|
| `fix` | typo, 1–2 dòng, không đổi hành vi | 2 | spec, knowledge, secrets, test, convention |
| `bug` | sửa lỗi có nguyên nhân rõ | 6 | như `fix` |
| `feature-s` | tính năng nhỏ, 1 module | 13 | + ui, visual, review |
| `feature-m` | tính năng vừa, nhiều module | 21 | như `feature-s` |
| `feature-l` | tính năng lớn, nhiều repo | 30 | như `feature-s` |

Phân vân giữa hai loại thì chọn loại nặng hơn.

Mỗi test case trong spec có ID (`H1`, `V1`, `E1`, `EC1`, `S1`, `P1`) và tên test phải bắt đầu bằng ID
đó. Nhiều task dùng chung một test suite thì `H1` trùng nhau, nên đặt kèm task id:
`test('T-12-H1 lọc theo quốc gia', …)`. Đặt kèm cho mọi test của task, không chỉ test bị trùng:
task đã đặt tên kèm task id thì test tên trần không được tính, nên một test `S1 …` trần sẽ không
được đếm là S1 của T-12 và gate đỏ, bảo đổi tên thành `T-12-S1 …`.

Mỗi tên test chỉ mang đúng một ID của spec. Tên `T-12-H1 xử lý giống H2` nhắc tới hai ID, nên gate
không biết dòng đó là của case nào và không tính H1.

## Các gate

`check` chạy từ gate rẻ tới gate đắt và dừng ở gate đỏ đầu tiên.

**`spec`** đỏ khi spec thiếu mục, thiếu lớp test bắt buộc, hoặc kỳ vọng không đo được.

**`knowledge`** đỏ khi tài liệu máy sinh trong `.knowledge/derived/` cũ hơn code. Chạy
`compass knowledge --sync` để sinh lại. Prop nào máy không đọc chắc thì đánh dấu
`confident: false`; đừng tin phần đó.
Gate lấy danh sách file qua git, theo `.gitignore`, và so blob id của git chứ không đọc lại mọi file.
Ở workspace nhiều repo, repo ngoài `Phạm vi` của task không được kiểm tra: gate in một dòng `ℹ` nêu số repo
bỏ qua.

**`secrets`** chạy cho mọi loại task. Nó đỏ khi file `.env` nằm trong diff hoặc đã bị git theo dõi,
khi thư mục có `.env` mà `.gitignore` chưa che, hoặc khi code mới đọc `.env` mà spec không khai dòng
`Dùng .env: <lý do>`. Gate không bao giờ mở file `.env`. `.env.example`, `.env.sample`,
`.env.template` và `.env.dist` là file mẫu, được miễn. Repo cố ý commit `.env` chứa cấu hình public
thì khai từng file vào `"secretsPublic"` trong `config.json` (đường dẫn chính xác, không ký tự đại
diện); gate không báo lý do 1 cho file đó nhưng in một dòng `ℹ` kể tên nó. Brief soi code kể lại
lời khai và đánh dấu dòng nào task vừa thêm, để người soi xét file đó có thật sự public không.
`config.json` không phải JSON hợp lệ thì gate đỏ mà không quét gì, vì nó không biết repo con nào
cần quét.

**`convention`** chạy các luật viết trong `.knowledge/decided/conventions.md`, mỗi luật là một khối
` ```rule ` với regex cấm. Chưa có file đó thì gate xanh và nói rõ là chưa có luật nào.
`compass convention --draft` soạn nháp file đó từ config của repo và từ chính code, kèm bằng chứng
cho từng convention, ở `.compass/conventions-draft.md`; người duyệt rồi tự chuyển vào
`.knowledge/decided/`. Bản nháp mang dấu nguồn, nên mọi `init`, mọi lần gate chạy và mọi brief soi
code tự báo khi convention đã cũ (config đổi, hay code đã trôi khỏi một convention từng đếm được).
Gate vẫn xanh trong trường hợp đó; agent soạn lại bản nháp và đưa người duyệt.

Dự án nhiều repo thì mỗi repo khai trong `repos` có file convention riêng ở
`.knowledge/decided/conventions/<repo>.md`, đặt ở gốc workspace. Brief soi code đưa người soi đúng file
của repo bị sửa. Repo chưa có file đó thì brief đưa thay bằng số đếm tên hàm trong thư mục (ví dụ
"`safeUp` 438/443 file") và hai file mẫu mới nhất theo commit. `compass status`, `compass done` và
`compass pr` in dòng nhắc, và **gate `convention` đỏ ở repo đó với mọi loại task**, kể cả `fix`. Gate
chạy luật của chính file `conventions/<repo>.md` trên repo đó. Luật ở `conventions.md` của gốc không
chạy trên repo con: gate chỉ quét các repo con trong `Phạm vi`, và brief vẫn đưa file của gốc cho người
soi khi task sửa file của gốc. Luật ở gốc mà khớp file của repo con làm gate đỏ, kèm lời bảo chuyển nó
sang file của repo.

Gặp gate đỏ vì thiếu convention thì agent dừng và hỏi bạn. Bạn đồng ý thì agent chạy
`compass convention --draft --repo=<repo>` (ra `.compass/conventions-draft/<repo>.md`), đọc các file mẫu
bản nháp liệt kê, và trả lời 12 tiêu chí (định dạng, đặt tên, cấu trúc thư mục, phụ thuộc giữa các lớp,
import và export, kiểu dữ liệu, lỗi và log, dữ liệu và API, theo framework, test, cấu hình và bí mật,
comment và tài liệu), mỗi ý kèm một file làm bằng chứng. Chỗ hai kiểu viết lẫn lộn thành dòng `- [ ]`
cho bạn quyết. Bạn xác nhận thì agent chạy `compass convention --approve --repo=<repo>`; lệnh từ chối
khi còn tiêu chí chưa trả lời, thiếu bằng chứng hay còn dòng `- [ ]`, và không bao giờ ghi đè file đã
duyệt. Gốc chưa có `conventions.md` thì chỉ được nhắc, không bị chặn, kể cả ở dự án một repo.

Repo khai trong `repos` mà chưa clone về máy và không nằm trong `Phạm vi` thì `status`, `check`,
`done` và `test` bỏ qua với một dòng `ℹ`; task có repo đó trong `Phạm vi` vẫn dừng.

**`preflight`** chạy cho mọi loại task, trước `test`. Nó chạy các lệnh bạn khai trong `"preflight"` của
config (lint, typecheck…; `{changed}` thành các file task thêm hay sửa, `{base}` thành SHA gốc soi), và
đỏ khi một file khớp `"migrations"` đã có ở gốc soi bị sửa, xoá hay đổi tên. Người duyệt cho phép sửa một
migration thì thêm `Ngoại lệ migration: <đường dẫn> — <lý do>` vào phần đầu spec. Preflight khai mà chưa
xanh thì `review` không sinh brief. Gate cũng in một dòng `ℹ` nói nhánh chậm bao nhiêu commit so với
upstream; dòng đó không làm gate đỏ. Trước khi đo, gate tự `git fetch` upstream (tối đa 20 giây, không bao
giờ pull; tắt bằng `"preflightFetch": false`), rồi liệt kê file vừa đổi trên upstream mà task cũng sửa.

Gate `test` đỏ vì lệnh test nêu đường dẫn sai thư mục thì nó nói lệnh chạy ở thư mục nào và đường dẫn
đúng từ đó. Tên test có tên `describe` đứng trước (`Login page T-1-H1 …`) vẫn được tính cho đúng task.

Preflight còn một bước luôn chạy, kể cả khi config không khai gì: **claim check**. Nó đọc inline code ở
dòng tài liệu (`.md`, `.mdx`) task thêm và ở spec (trừ bảng Test cases và khối rào). Đường dẫn có đoạn đầu
có thật ở gốc repo thì cả đường dẫn phải có thật; chuỗi 7–40 ký tự hex có cả số lẫn chữ phải là commit;
`tên()` phải xuất hiện như một từ trong file code. Sai thì gate đỏ, chỉ ra file, dòng và span. Tuyên bố
về một repo Compass không thấy thì người duyệt thêm `Tuyên bố ngoài repo: <span> — <lý do>` vào phần đầu spec.

Từ `feature-m`, spec cần mục `## Môi trường`: bảng `| Sự thật | Nguồn | Ngày |` (migration đã chạy ở
stage nào, cờ theo stage, PR của team khác), hay một dòng `Không áp dụng: <lý do>`. Brief đặt mục này,
cùng các file migration trong diff, ngay trên diff.

Mẫu spec có thêm bốn thứ, gate `spec` kiểm tra cả bốn (CP-127). Dòng `Lệnh test:` phải là lệnh thật hay bị
xoá; gate xanh thì in lệnh test sẽ chạy và thư mục chạy. Mục `## Bẫy đã gặp` cần một dòng
`- <tiêu đề> — đã xử lý: <cách>` (hay `không áp dụng: <lý do>`) cho mỗi bẫy trong `.knowledge/decided/pitfalls.md`
có đường dẫn ở vùng ảnh hưởng chồng `Phạm vi`; gate in sẵn các dòng còn thiếu. Mục `## Tình huống thật`,
từ `feature-m`, đi qua tám tình huống review chéo hay bắt, mỗi cái trỏ tới ID case hay ghi không áp dụng kèm
lý do. Task có ảnh thiết kế thì khai `Ảnh thiết kế:` và `Hệ số scale: <số> — <cách đo>`: số đo trên ảnh chụp
ở màn đang scale không phải px CSS. Hệ số lấy từ `compass design-scale <px thật>:<px đo> …`: đo trên ảnh vài chi
tiết đã biết kích thước thật, lệnh tính tỉ lệ trung bình, đòi các chi tiết lệch nhau không quá 5 %, rồi in dòng
`Hệ số scale:` để dán vào spec. `--to-css=<số đo>,…` đổi số đo trên ảnh ra px CSS. Lệnh không sửa spec.

Dự án khai lens `design` trong `reviewLenses` thì người soi lens đó so trang thật với ảnh thiết kế: brief có mục
`## Lens design` ghi ảnh, hệ số và `devUrl`, cùng cách làm (trang thật chứ không phải harness, chờ font, đăng nhập và
mở đúng trạng thái ảnh vẽ, chụp ở đúng hệ số, đo màu, bóng, độ đậm, cỡ chữ, khoảng cách). Ảnh so sánh lưu ở
`.compass/<id>/evidence/design/`. Spec không có ảnh thiết kế dùng được thì lens tự bỏ, kèm một dòng `ℹ`. Spec có ảnh
mà thư mục đó chưa có ảnh so sánh nào thì `compass ui` và `compass done` in một dòng `⚠`; không gate nào đổi exit code.

Từ `feature-m`, spec có mục `## Yêu cầu gốc` chép nguyên văn AC của ticket, mỗi AC một dòng `AC-<n>: <nội dung>`,
và mỗi case ghi AC nó phủ bằng tag trong mô tả, ví dụ `[AC-1]` (CP-128). AC không case nào trỏ tới thì gate đỏ.
Trước khi xin duyệt, `compass spec` chạy soi spec hai bước. Bước 1: brief `evidence/spec-brief.md` chỉ có AC và
checklist; một agent mới tự viết case vào `evidence/spec-cases.json`, không đọc spec. Bước 2: một agent mới
khác ghép các case đó với bảng case, `## Tình huống thật` và ảnh thiết kế, rồi ghi `evidence/spec-findings.json`.
Finding `fix` làm gate đỏ tới khi spec sửa xong; `kept` chỉ cần lý do, và gate in nó ra cho người duyệt. Đổi AC
thì soi lại cả hai bước, đổi bảng case thì soi lại bước 2. Mọi brief review code, vòng nào cũng vậy, đặt `## Yêu cầu gốc` trên spec.

**`mutation`** chạy từ `feature-s`, sau `test`, khi config khai `"mutation": { "test": "<lệnh>" }` (thêm
`"setup"`, `"max"` mặc định 40, `"timeout"` mặc định 1200 giây nếu cần). Mỗi dòng code task thêm hay sửa
(không tính file test, tài liệu, dòng trống hay comment) nhận nhiều nhất một mutant: toán tử đầu tiên trong
một danh sách cố định (`===`→`!==`, `&&`→`||`, `>`→`>=`, `true`→`false`…) nằm ngoài chuỗi. Compass chụp code
hiện tại, dựng một worktree tạm, chạy `setup` một lần, chạy lệnh test trên code chưa đổi (baseline, phải
xanh), rồi từng mutant một. Lệnh đỏ là mutant bị giết; lệnh xanh là mutant sống. Mutant sống không làm
gate đỏ: nó vào brief vòng 1, và người soi trả lời từng cái. Danh sách nằm ở `evidence/mutants.json`.
Dùng một lệnh test nhanh, chỉ phủ phần code đổi: chạy cả suite cho 40 mutant là chạy suite 41 lần.

**`test`** chạy lệnh test rồi đối chiếu: mọi ID trong spec phải xuất hiện trên một dòng **pass**.
Thấy ID trên dòng fail hay skip, hay một ID khớp hai test khác nhau, đều là đỏ, và gate nói rõ trường
hợp nào để bạn biết phải làm gì.

**`ui`** mở trang bằng Playwright, đọc `getComputedStyle` rồi so với số thiết kế khai trong
`.compass/<id>/design-contract.json`, có dung sai (padding ±2px, màu khớp tuyệt đối).

**`visual`** chụp màn hình và so pixel với baseline. Lần đầu nó chỉ tạo baseline và nói rõ là chưa
so gì; xem ảnh, thấy đúng thì commit.

**`review`** sinh một brief gồm spec, diff và phần ngữ cảnh máy dò từ repo (convention đã khai,
nơi gọi code vừa đổi, tài liệu nhắc tới nó), đưa cho một agent **khác** soi. Agent đó xét mười tiêu
chí và ghi `findings.json` với một kết luận cho **từng** tiêu chí; thiếu một tiêu chí là gate đỏ.
Mỗi finding có `id` và quyết định `fix` hay `kept` theo rubric trong brief; gate đỏ khi còn finding
`fix`, hay khi một `Critical`/`Major` bị giữ mà spec chưa có dòng `Chấp nhận <id>#<vân tay>:` của người duyệt (gate in sẵn dòng đó).
Sửa code sau khi soi thì vòng sau chỉ kiểm tra bản sửa: brief mới gồm diff của bản sửa và các finding
đang chờ, không soi lại toàn bộ. Mỗi bản sửa thêm hay đổi code cần một test, và người soi ghi tên test đó vào `redTest` của closure; Compass tìm tên đó trên dòng pass của log gate `test`; gỡ cơ chế (`revert`) không cần test, còn bản sửa không có test để nêu thì ghi `redTest: null` kèm `note`. `rerunBy` (không bắt buộc) ghi lens đã chạy lại trên diff của bản sửa. Vòng 4 cần dòng `Vòng soi tối đa:` trong spec. Compass ghi mọi vòng
vào `evidence/review-ledger.json` có ký. Muốn nhiều góc soi song song thì khai `"reviewLenses"` theo loại
task trong config: mỗi lens một agent, ghi `evidence/findings/<lens>.json`, Compass gộp lại và đòi đủ file ở
vòng 1. Vòng verify chỉ đòi file của lens còn finding chờ sửa. Gợi ý: `feature-s` dùng `matrix`, `hostile`,
`mutation`; `feature-m` thêm `deploy`; `feature-l` dùng sáu lens.
File chưa
commit nằm sau một symlink hay junction không vào brief, và `review` in một dòng `ℹ` nêu thư mục link đó.

**`compass pr <số PR | nhánh>`** không phải gate mà là lệnh soi PR của người khác theo cùng mười
tiêu chí. Nó lấy PR bằng `git fetch`, đọc code ở worktree tạm, soi theo ticket (`--spec`) hoặc commit
message, và ghi `.git/compass/pr/<key>/report.md` để dán vào PR. Branch và thay đổi chưa commit của bạn
giữ nguyên. `--run-tests` chạy test của PR, tức là chạy code của người khác trên máy bạn; lệnh
test lấy từ config đã commit ở nhánh gốc, và `"prSetup": "npm ci"` trong config đó chạy trước nếu
cần cài. `--preflight` chạy lệnh `"preflight"` của config nhánh gốc trên code của PR trước khi sinh brief,
sau `prSetup` nếu có khai (một lần cho cả preflight lẫn test, cùng hạn `prTestTimeout`); đỏ thì không có
brief, và báo cáo nêu lệnh đỏ. `--since=<sha>` chỉ soi thay đổi từ `<sha>` tới đầu PR, kèm
findings của báo cáo lần trước trong brief.

Brief vòng 1 của gate `review` và brief của `compass pr` có mục `## Tình huống thật cần dò`: tám tình huống review chéo hay bắt mà spec bỏ sót (đăng nhập thật bằng từng vai trò, router không phân biệt hoa thường, redirect sau khi đăng nhập, đổi tài khoản không reload, modal hay drawer đang mở sẵn, dữ liệu từng môi trường, runbook và thứ tự deploy, codegen và quy ước import). Người soi xét từng mục với diff và báo lỗi theo một trong mười tiêu chí; không có tiêu chí riêng. Vòng kiểm tra bản sửa và vòng spec-delta không có mục này.

**PR của chính bạn:** `compass pr <số PR | nhánh> --task=<id>` chạy vòng 1 của gate `review` cho task `<id>` trên PR, bằng đúng brief mà `compass review <id>` sẽ dựng (spec, AC, rubric, lens, mutant sống, tình huống thật), cộng mục `## Pull request` nêu đầu PR, điểm rẽ và commit message. Đầu PR phải là `HEAD`, và file của task không được có thay đổi chưa commit. Người soi nộp xong thì chạy lại đúng lệnh đó: kết quả thành vòng 1 trong sổ cái của task, rồi `compass review <id>`, `check` và `done` đi tiếp từ đó (code đổi thì sang vòng kiểm tra bản sửa). Brief PR chưa được chấm thì `compass review <id>` không ghi đè nó mà in lệnh chấm. `--task` không đi cùng `--spec`, `--since`, `--run-tests` hay `--preflight`, chỉ thay vòng 1, và chưa hỗ trợ task có repo con mang git riêng.

**Task sửa PR:** người soi chéo chạy `compass pr` trên PR của bạn rồi gửi bạn file `reported.json` (nằm trong `<git-common-dir>/compass/pr/<khóa>/` trên máy họ). Đứng ở đầu PR, trước khi sửa gì, chạy `compass init <id mới> --type=<loại> --from=<id gốc> --findings=<reported.json>`. Lệnh kiểm tra file theo rubric vòng 1, tạo spec có sẵn `Từ task:`, `Gốc soi:` (đầu PR) và `Phạm vi` của task gốc, ghi một bản findings có chữ ký vào `evidence/cross-review.json`, và in id brief của file để bạn đối chiếu với báo cáo của người soi. Gate `review` của task sửa lấy review chéo làm vòng 1 đã chấm: vòng soi đầu tiên là vòng 2, chỉ soi diff sửa và đòi đóng từng finding `fix`, không bao giờ làm lại vòng 1 đầy đủ. Lens của vòng đó theo `reviewLenses` của loại task sửa; nên khai `matrix` và `mutation` cho loại đó. Sổ cái của task gốc giữ nguyên. `reported.json` không có chữ ký, nên Compass không biết nó đến từ PR nào hay có bị sửa trước khi nhập. Chưa có vòng nào được chấm thì chạy lại lệnh `init` đó để nhập lại file mới; spec giữ nguyên. Sửa xong, người soi chéo xác nhận bằng `compass pr <PR> --since=<Gốc soi>`, chỉ soi phần sửa.

Hai gate `ui` và `visual` cần `dev` và `devUrl` trong config. Repo không khai `devUrl` (backend
chẳng hạn) thì `check` ghi bản ghi bỏ qua thay vì chạy.

Chi tiết từng gate, kể cả cách khai `Gốc soi:` để thu hẹp phạm vi review, nằm trong
[SKILL.md](../skills/compass/SKILL.md).

## Giới hạn

- **Quét bằng regex, không phân tích cú pháp.** `knowledge`, `convention` và `secrets` đọc text theo
  dòng. Chúng bắt trường hợp thường gặp, và gọi tên thứ không phân loại được thay vì đoán, nhưng
  không phải lưới kín. Ví dụ: một đường dẫn `.env` ghép động trong biến thì `secrets` không thấy.
- **`visual` đỏ vì font.** Chữ render khác nhau giữa các máy và CI làm lệch vài pixel. Ngưỡng
  `visualThreshold` (mặc định 0.1%) giảm bớt, không chữa được.
- **Nhiều repo.** `convention`, `ui`, `visual` đo từng repo và ghi bằng chứng riêng cho từng repo;
  `test` gộp mọi repo vào một bản ghi. Dựng config bằng `compass init --multi`, rồi chạy
  `compass status` để kiểm tra Compass đọc ra gì. Repo con có `.git` riêng thì `review` soi git của
  từng repo trong `Phạm vi`, `secrets` quét git của mọi repo trừ repo nằm ngoài gốc Compass bị bỏ qua, và `compass pr` chạy trong thư mục repo
  đó (`cd be && compass pr 123`). Gốc soi của repo con khai bằng `Gốc soi (be): <sha>` trong spec,
  hay `repos.be.reviewBase` trong config.
- **Worktree mồ côi bị quét như code thường.** Worktree của agent (`.claude/worktrees/` hay chỗ khác,
  miễn tạo bằng `git worktree add`) được nhận ra và bỏ qua, không cần xoá trước khi chạy gate. Nhưng
  xoá thư mục quản trị trong `.git/worktrees/` mà để lại thư mục worktree thì Compass, như git, coi
  nó là file bình thường và quét hết. Dọn bằng `git worktree remove`, đừng xoá tay.
- **`review` cần một agent khác.** Compass sinh brief nhưng không tự gọi agent; bạn hoặc AI chính phải
  giao brief cho một agent mới, không mang theo lịch sử chat.
- **`review` từ chối diff quá 2MB.** Không ai đọc hết chừng đó. Chia task nhỏ ra.

## Góp ý

Bạn dùng thử thì ghi lại ba thứ, mỗi thứ kèm task id và output của lệnh:

- Gate đỏ mà bạn thấy oan, hay xanh mà bạn thấy lẽ ra phải đỏ.
- Chỗ phải đoán vì thông báo của Compass không nói rõ phải làm gì.
- Bước nào làm chậm bạn mà không bắt được lỗi nào.

Gửi qua issue trên repo `thuyetdn/compass`. Output dán nguyên văn, đừng tóm tắt: đọc thông báo sai
chỗ nào, Compass sửa đúng chỗ đó.
