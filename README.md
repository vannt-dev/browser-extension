# ⚡ Universal File Converter (Chrome Extension Manifest V3)

Extension chuyển đổi file đa năng **100% Client-Side (Privacy-First)** dành cho Chrome, Edge & các trình duyệt Chromium.

![Manifest V3](https://img.shields.io/badge/Manifest-V3-blue)
![100% Client-Side](https://img.shields.io/badge/Privacy-100%25%20Offline-success)
[![Official vannt-dev build](https://vannt-dev.github.io/badges/official.svg)](https://vannt-dev.github.io/official.html)

🛒 **Chrome Web Store**: [Universal File Converter](https://chromewebstore.google.com/detail/universal-file-converter/bekbobpfdajniiiiadbpiedlbhccidnp) · 🔒 [Chính sách riêng tư](PRIVACY.md)

---

Các bản build chính thức được liệt kê tại [vannt-dev.github.io/official.html](https://vannt-dev.github.io/official.html);
bản nào không có ở đó thì không phải do vannt-dev phát hành.

```mermaid
flowchart LR
  subgraph input ["Đưa file vào"]
    direction TB
    popup["Popup<br/>kéo thả<br/>hoặc Ctrl+V"]
    dash["Dashboard<br/>(thẻ công cụ)"]
    menu["Chuột phải<br/>vào ảnh<br/>trên web"]
    dl["Ảnh WebP, JFIF<br/>vừa tải về<br/>(tùy chọn)"]
    popup ~~~ dash ~~~ menu ~~~ dl
  end
  subgraph local ["Xử lý 100% cục bộ trong trình duyệt"]
    direction TB
    img["Ảnh<br/>đổi định dạng,<br/>nén, cắt, lật"]
    doc["Tài liệu & PDF<br/>DOCX, MD, PDF,<br/>gộp, tách"]
    data["Dữ liệu<br/>JSON, CSV, XML,<br/>YAML, bảng tính"]
    ocr["OCR<br/>Tesseract.js<br/>đóng gói sẵn"]
  end
  out["File tải về<br/>từng file<br/>hoặc ZIP"]

  input --> local --> out
```

## 🌟 Tính Năng Nổi Bật

1. **📷 Chuyển Đổi Hình Ảnh**:
   - Hỗ trợ `PNG`, `JPG`, `WebP`, `BMP`, `ICO` (đọc và xuất); `SVG` chỉ đọc làm ảnh đầu vào, không xuất ra SVG.
   - Đọc được thêm `GIF`, `AVIF` và `HEIC/HEIF` (ảnh iPhone) làm ảnh đầu vào. AVIF do trình duyệt tự giải mã; HEIC được giải mã ngay trong extension bằng libheif (gói `heic-to`, khoảng 3 MB, chỉ nạp khi gặp file HEIC) và nhận diện theo nội dung file, nên ảnh HEIC bị đổi đuôi vẫn đọc được. HEIC cũng dùng được cho OCR và Ảnh ➔ PDF. Chưa xuất ra AVIF/HEIC: canvas của Chrome không mã hóa được hai định dạng này.
   - `BMP` xuất bằng encoder riêng (BITMAPV4HEADER 32-bit, giữ nguyên kênh alpha) và `ICO` xuất đa độ phân giải (16→256px), vì canvas của trình duyệt không mã hóa được 2 định dạng này.
   - Tùy chỉnh slider chất lượng nén, thay đổi kích thước (Resize), nén theo dung lượng mục tiêu (**Target Size KB/MB**).
   - Tự động xóa thông tin vị trí Exif GPS nhạy cảm khỏi ảnh.
   - **Base64 Code Snippet** (cửa sổ extension): chọn định dạng đích này để lưu ảnh thành file `<tên file kèm đuôi>_base64.txt` (vd. `photo.png_base64.txt`) chứa data URI (`data:image/...;base64,...`), dán thẳng vào HTML/CSS.
   - **Cắt & lật ảnh** (tab *Crop & Flip Images* trong Dashboard): kéo chuột trên ảnh để khoanh phần muốn giữ, hoặc nhập X, Y, chiều rộng, chiều cao (pixel); lật trái ↔ phải và/hoặc trên ↔ dưới. Ảnh `PNG`, `JPG`, `WebP`, `BMP` giữ nguyên định dạng (JPG có nền trắng chỗ trong suốt), ảnh khác (`GIF`, `HEIC`, `AVIF`…) lưu thành `PNG`; file lưu thành `<tên>_edited.<đuôi>`.

2. **📄 Tài Liệu & PDF**:
   - `DOCX ➔ HTML / PDF / TXT / Markdown`.
   - `PDF ➔ PNG Images (Từng trang)` hoặc trích xuất văn bản `TXT`.
   - `Markdown / TXT / HTML ➔ PDF`.
   - **Gộp PDF**: chọn nhiều file PDF rồi chọn định dạng đích "Gộp các file PDF thành một" — các file được nối theo thứ tự trong danh sách chờ, file không phải PDF bị bỏ qua.
   - **Ghép bản scan hai mặt** (trong Dashboard): tài liệu hai mặt scan bằng máy chỉ scan một mặt thường ra hai PDF — các mặt trước, rồi các mặt sau (lật cả xấp giấy lại nên mặt sau thường theo thứ tự ngược: mặt sau của tờ cuối đứng đầu). Chọn "Ghép bản scan hai mặt", thả PDF mặt trước vào danh sách chờ và chọn PDF mặt sau ở ô riêng, hoặc chọn *Cùng PDF này* nếu một PDF chứa hết mặt trước rồi đến mặt sau. Ô *Các mặt sau theo thứ tự ngược* bật sẵn; bỏ tích nếu máy scan mặt sau theo đúng thứ tự. File làm ra `<tên>_duplex.pdf` theo thứ tự đọc trước 1, sau 1, trước 2, sau 2... Số trang mặt trước và mặt sau phải bằng nhau (một PDF chứa cả hai mặt phải có số trang chẵn): nếu lệch, extension báo rõ số trang của mỗi bên và không làm file, vì khi mặt sau theo thứ tự ngược chỉ cần thiếu một mặt là mọi mặt sau ghép sai tờ — hãy thêm mặt thiếu thành trang trắng bằng *Chèn trang* rồi ghép lại. Trang được sao chép nguyên, không render lại; PDF có mật khẩu (cả PDF mặt sau) mở bằng ô *Mật khẩu PDF*.
   - **Đưa các trang về một khổ giấy** (trong Dashboard): chọn "Đưa các trang về một khổ giấy", rồi khổ A4, Letter, Legal, A3 hoặc A5 và chiều giấy: *Theo từng trang* (mặc định: trang ngang lên giấy ngang, trang dọc hoặc vuông lên giấy dọc), *Dọc* hoặc *Ngang* cho mọi trang. Mỗi trang được phóng to hoặc thu nhỏ cho vừa khổ giấy, giữ nguyên tỉ lệ, không bị cắt và nằm giữa trang; trang đã xoay (/Rotate) vẫn hiện đúng chiều như trước, và trang làm ra không còn xoay. Trang được nhúng nguyên, không render lại: chữ vẫn là chữ, bôi đen và tìm được. Liên kết, ghi chú và ô biểu mẫu không được giữ, vì chúng không còn nằm đúng chỗ (biểu mẫu đã điền thì lưu dạng làm phẳng trước); file làm ra là một PDF mới nên dấu trang (bookmark) và thông tin tài liệu cũng không được giữ. File làm ra `<tên>_<khổ>.pdf`, ví dụ `report_A4.pdf`, `report_Letter.pdf`; PDF có mật khẩu mở bằng ô *Mật khẩu PDF*.
   - **Tách PDF**: mỗi trang một file, hoặc (trong Dashboard) theo khoảng trang như `1-3, 5, 8-` — mỗi khoảng một file, nhiều file thì đóng gói ZIP. Gộp và tách sao chép nguyên trang (bằng bản `pdf-lib` còn được duy trì, `@cantoo/pdf-lib`), không render lại: chữ vẫn là chữ, không giảm chất lượng.
   - **PDF có mật khẩu**: trong Dashboard, nhập mật khẩu vào ô *Mật khẩu PDF* (hiện ra khi hàng đợi có PDF); mọi việc với PDF (gộp, tách, xoay, xoá, sắp trang, chèn trang, đưa về khổ giấy, nén, sang ảnh, OCR) đều mở được, và file làm ra không còn mật khẩu. PDF chỉ cấm in/chép mở được mà không cần mật khẩu. Popup không có ô mật khẩu: nó báo mở file trong Dashboard.
   - **Xoay, xóa, sắp xếp lại trang PDF** (trong Dashboard): xoay 90°/180°/270° mọi trang hoặc các trang chọn như `1-3, 5`; xóa các trang chọn; đặt thứ tự trang mới như `3, 1-2` (trang không ghi giữ thứ tự cũ, xếp phía sau). Cửa sổ extension có sẵn lệnh xoay mọi trang. Cũng không render lại trang.
   - **Chèn trang vào PDF** (trong Dashboard): chọn "Chèn trang vào PDF", rồi chèn *trang trắng* (bao nhiêu trang tùy chọn, mỗi trang cùng khổ và cùng chiều xoay với trang bên cạnh) hoặc *trang của một PDF khác* (chọn file ở ô riêng; mọi trang, hoặc các trang như `3, 1-2` theo đúng thứ tự ghi), đặt *trước một trang*, *sau một trang* hoặc *ở cuối*. Mọi PDF trong danh sách chờ được chèn cùng các trang đó; file lưu thành `<tên>_pages_inserted.pdf`. PDF có mật khẩu, kể cả PDF để lấy trang, mở bằng ô *Mật khẩu PDF*. Trang được sao chép nguyên, không render lại.
   - **Đánh số trang PDF** (trong Dashboard): số ở trên hoặc dưới, trái, giữa hoặc phải, kiểu `3` hay `3 / 12`; chọn số của trang đầu (0 để trang bìa không có số) và các trang cần đánh như `2-`. Số nằm đúng chỗ và đứng thẳng cả trên trang đã xoay. Phần còn lại của trang giữ nguyên.
   - **Đóng dấu PDF** (trong Dashboard): chữ như `APPROVED`, `CONFIDENTIAL`, `COPY` hay chữ tự gõ, thêm ngày hôm nay nếu muốn, và/hoặc một ảnh PNG/JPG (chữ ký, logo); đặt ở giữa, ở góc, giữa cạnh trên/dưới hoặc vị trí tự chọn theo %; chỉnh độ rộng (theo % bề ngang trang), độ đậm, độ nghiêng và màu chữ; chọn trang `all`, `first`, `last` hoặc như `1-3, 5`. Dấu nằm đúng chỗ cả trên trang đã xoay hoặc đã cắt lề. Chữ trên dấu dùng font Noto Sans Bold đi kèm extension (bản rút gọn chỉ gồm chữ Latin và tiếng Việt có dấu, giấy phép SIL Open Font License 1.1, xem `assets/fonts/OFL.txt`; gói build có `THIRD_PARTY_NOTICES.txt` và `licenses/NotoSans-OFL-1.1.txt`), nên `ĐÃ DUYỆT`, `Đã thanh toán` vẽ được; chữ font không có (Trung, Nhật, Ả Rập...) bị từ chối kèm thông báo nêu rõ ký tự nào, không vẽ ra chữ lỗi — với các chữ đó thì đóng dấu bằng ảnh.
   - **Ký PDF** (tab *Sign a PDF* trong Dashboard): mở một PDF, vẽ chữ ký bằng chuột, màn hình cảm ứng hoặc bút (mực đen hoặc xanh, chỉnh độ dày nét, có hoàn tác và xoá) hoặc chọn ảnh chữ ký PNG/JPG (ảnh chụp/scan trên giấy trắng được bỏ phần giấy, PNG nền trong suốt dùng nguyên); bấm vào trang để đặt chữ ký, kéo để di chuyển, kéo góc để phóng to/thu nhỏ, chuyển trang để ký nhiều trang hoặc bấm *Cùng chỗ trên mọi trang*; file lưu thành `<tên>_signed.pdf`. Chữ ký được cắt sát nét mực và nhúng thành ảnh PNG trong suốt, nằm đúng chỗ và đứng thẳng cả trên trang đã xoay hoặc đã cắt lề; PDF có mật khẩu mở bằng ô mật khẩu của tab. Tích *Nhớ chữ ký này trên máy tính này* để lần sau dùng lại (lưu trong bộ nhớ của trình duyệt, không gửi đi đâu), nút *Quên chữ ký đã lưu* xoá nó. Chưa có kiểu gõ tên thành chữ ký vì extension chưa kèm font chữ viết tay.
   - **Điền biểu mẫu PDF** (tab *Fill a PDF form* trong Dashboard): mở một PDF có ô biểu mẫu, extension liệt kê các ô theo thứ tự trang (tên ô lấy theo chú thích mà người làm biểu mẫu ghi, kèm số trang): ô chữ (một dòng hoặc nhiều dòng, giới hạn số ký tự như biểu mẫu đặt), ô tích, nhóm lựa chọn, danh sách thả xuống (cả loại cho gõ giá trị riêng) và danh sách chọn nhiều. Điền xong bấm *Lưu PDF đã điền*, file lưu thành `<tên>_filled.pdf`, vẫn điền tiếp được; tích *Làm phẳng* để câu trả lời thành một phần của trang và không ô nào còn sửa được. Ô chỉ đọc giữ nguyên; nút bấm và ô chữ ký không điền ở đây (ký bằng tab *Sign a PDF*). Chữ tiếng Việt được viết bằng font Noto Sans kèm trong extension; chữ khác chữ Latin (Trung, Ả Rập...) bị báo rõ ký tự nào không viết được. PDF có mật khẩu mở bằng ô mật khẩu của tab và lưu ra không còn mật khẩu.
   - **So sánh hai PDF** (tab *Compare two PDFs* trong Dashboard): chọn PDF A (bản trước) và PDF B (bản sau), bấm *So sánh*. Chữ của từng trang được so theo từng từ (thuật toán Myers viết sẵn trong extension, không thêm thư viện): chữ bị bỏ khỏi A tô đỏ gạch ngang, chữ B thêm vào tô xanh, hai cột đặt cạnh nhau; dòng tóm tắt ghi số trang có chữ khác và số từ thêm/bỏ, nút *Chỗ khác trước/tiếp* nhảy giữa các chỗ thay đổi qua mọi trang. Tiếng Việt có dấu được so đúng cả khi PDF lưu dấu tách rời; chữ Nhật/Trung (không có dấu cách) được so từng chữ. Hai PDF khác số trang vẫn so được: trang giống hệt nhau được ghép đúng cặp kể cả khi có trang chèn vào giữa, trang thừa được báo *chỉ có ở A* hoặc *chỉ có ở B*. Chế độ *Hình các trang* vẽ trang đang xem của cả hai bản cùng một tỉ lệ và tô đỏ các điểm ảnh khác nhau (chuyển qua lại giữa PDF A, PDF B và *Chỗ khác nhau*); hai trang khác khổ được canh theo góc trên bên trái và có ghi chú. Nút *Lưu báo cáo (HTML)* lưu danh sách các thay đổi thành `<A>_vs_<B>_changes.html`. PDF có mật khẩu mở bằng ô mật khẩu riêng của từng file. Chữ của mọi trang được đọc và so trước, từng trang một, có báo tiến độ; trang quá khác nhau (hơn 2000 chỗ sửa) được coi là thay toàn bộ để máy không bị treo; hình chỉ vẽ cho trang đang xem. Trang scan không có lớp chữ thì chỉ so được bằng hình.
   - **Đặt mật khẩu cho PDF** (trong Dashboard): chọn "Đặt mật khẩu bảo vệ PDF", nhập mật khẩu hai lần (có nút hiện mật khẩu) — file `<tên>_protected.pdf` làm ra được mã hoá AES-256 và chỉ mở được bằng mật khẩu đó trong Acrobat, Chrome, Edge, Firefox... Việc mã hoá chạy ngay trong trình duyệt; mật khẩu không được lưu hay gửi đi đâu, và quên thì không khôi phục được. PDF đã có mật khẩu (hoặc đã cấm in/chép) được giữ nguyên và báo rõ.
   - **Nén PDF** (trong Dashboard): chọn "Nén PDF (thu nhỏ ảnh)" và mức chất lượng ảnh *Thấp* (file nhỏ nhất, 96 dpi), *Vừa* (xem trên màn hình, 150 dpi) hoặc *Cao* (để in, 220 dpi). Các ảnh trong PDF được thu nhỏ theo khổ trang và lưu lại thành JPEG ngay trong trình duyệt (`pdf-lib` + canvas); trang không bị render lại nên chữ vẫn là chữ, bôi đen và tìm được, hình vẽ vector và font giữ nguyên. Ảnh nào nén ra lớn hơn thì giữ ảnh cũ; ảnh làm mask, ảnh CMYK, ảnh màu chỉ mục và các kiểu ảnh khác mà JPEG sẽ làm sai màu cũng được giữ nguyên. Dòng trạng thái ghi dung lượng trước và sau (vd. `2.3 MB → 259 KB (−89%)`) và file lưu thành `<tên>_compressed.pdf`; PDF không nhỏ đi được (vd. chỉ có chữ) thì báo "Đã gọn: giữ nguyên" và không lưu file mới. PDF có mật khẩu mở bằng ô *Mật khẩu PDF*.

3. **📊 Dữ Liệu Cấu Trúc**:
   - `JSON ↔ CSV ↔ XML ↔ YAML`.
   - `JSON / CSV / XML / YAML ➔ TypeScript (.ts) / Go struct (.go)` (cửa sổ extension): sinh kiểu dữ liệu từ nội dung file.
   - **Developer Tools** (tab *💻 Developer Tools* trong Dashboard): dán JSON để sinh ngay TypeScript interface, Go struct, SQL `CREATE TABLE`, Python dataclass hoặc YAML, rồi bấm nút sao chép code.
   - **Bảng tính** `XLSX / XLS / ODS ➔ CSV / JSON / XML / YAML`, và `CSV / JSON / XML / YAML ➔ XLSX / ODS`; đổi giữa các bảng tính: `XLSX ↔ ODS` và `XLS ➔ XLSX / ODS` (không xuất ra XLS). File nhiều sheet ra mỗi sheet một CSV (đóng gói ZIP), hoặc một JSON dạng `{ "tên sheet": [các dòng] }` — JSON dạng này chuyển ngược lại thành đủ các sheet. Dùng SheetJS Community Edition (Apache-2.0) đóng gói sẵn, khoảng 480 KB, chỉ nạp khi gặp bảng tính.

4. **🤖 Xử Lý Ảnh Nâng Cao & Bảo Mật Offline**:
   - **Offline OCR**: Đọc trích xuất chữ từ ảnh/PDF scan (Tiếng Việt & Anh) bằng `Tesseract.js`. Toàn bộ WASM core và traineddata được đóng gói sẵn trong extension — không tải gì từ CDN.
   - **PDF tìm kiếm được (OCR)**: biến PDF scan hoặc ảnh thành PDF giữ nguyên hình trang, có lớp chữ vô hình đặt đúng chỗ các từ nhận dạng được, nên bôi đen, sao chép và tìm (`Ctrl+F`) được, kể cả tiếng Việt có dấu. Trang PDF giữ kích thước gốc. Có trong Dashboard (thẻ OCR và Batch File Converter) và cửa sổ extension. Lớp chữ do bộ PDF của Tesseract (đã có trong gói) tạo, không cần thêm font hay tải gì về.
   - **Xóa nền đơn sắc**: Dò màu nền từ viền ảnh, loang vùng đồng màu và làm mượt biên alpha, xuất PNG trong suốt. Đây là thuật toán so màu xác định (không phải mô hình AI): hiệu quả với ảnh chụp trên nền một màu, không tách sạch được ảnh nền phức tạp.
   - **Watermarking**: Bật trong tab *Watermark & Security* để đóng dấu một dòng chữ bản quyền (góc dưới bên phải) lên các ảnh chuyển đổi bằng Batch File Converter. Mặc định tắt.

5. **⚡ Tiện Ích Trải Nghiệm (UX Super-pack)**:
   - **Auto-Convert Chrome Downloads** (tùy chọn, mặc định tắt): khi bạn tải một ảnh `.webp / .jfif` trên Web, extension lưu thêm một bản `.png` hoặc `.jpg` (chọn trong Settings) cùng tên bên cạnh file gốc. Khi bật, trình duyệt hỏi quyền đọc mọi trang, vì ảnh có thể đến từ bất kỳ trang nào.
   - **Context Menu**: Nhấp chuột phải vào ảnh bất kỳ trên trang web ➔ Chuyển đổi nhanh sang WebP, PNG hoặc JPG; file giữ tên của ảnh. Với ảnh nằm trên một trang khác trang đang mở, trình duyệt hỏi quyền đọc trang đó một lần.
   - Nếu một lần chuyển đổi không thực hiện được, biểu tượng extension hiện dấu `!` và cửa sổ extension cho biết lý do.
   - **Hai ngôn ngữ (English / Tiếng Việt)**: giao diện và menu chuột phải theo ngôn ngữ của trình duyệt, đổi được ngay trong cửa sổ extension hoặc trong Dashboard ➔ Settings. Chuỗi hiển thị nằm trong `_locales/`.
   - **Clipboard (`Ctrl+V`)**: Dán trực tiếp từ bộ nhớ tạm vào Extension để convert ngay.
   - **Chuyển đổi hàng loạt**: Tải toàn bộ sản phẩm đã convert về dưới dạng file `.ZIP`.

---

## 📦 Hướng Dẫn Cài Đặt Vào Trình Duyệt (Chrome / Edge)

1. Tải hoặc Clone repository này về máy.
2. Mở trình duyệt Chrome / Edge và truy cập đường dẫn: `chrome://extensions/`
3. Bật công tắc **Chế độ dành cho nhà phát triển (Developer mode)** ở góc trên bên phải.
4. Nhấn nút **Tải tiện ích đã giải nén (Load unpacked)**.
5. Chọn thư mục `dist` trong thư mục dự án này.
6. Hoàn tất! Biểu tượng **Universal Converter** sẽ xuất hiện trên thanh công cụ của trình duyệt.

---

## 🛠️ Hướng Dẫn Dành Cho Lập Trình Viên (Development & Build)

```bash
# 1. Cài đặt các thư viện phụ thuộc
npm install

# 2. Sinh các biểu tượng icon PNG
node scripts/generate-icons.js

# 3. Biên dịch dự án thành thư mục dist chuẩn Manifest V3
npm run build

# 4. Chế độ Watch tự động build khi thay đổi code
npm run dev

# 5. Chạy bộ test đơn vị
npm test
```

> Thư mục `dist/` là sản phẩm build và **không** được commit vào git — hãy chạy `npm run build` sau khi clone.
> Bước build sẽ copy runtime Tesseract (WASM core + traineddata `eng`/`vie`, ~11.8 MB) vào `dist/vendor/tesseract/`.

### 🧪 Bộ test trình duyệt offline (chạy trước mỗi lần upload Store)

`npm test` chỉ chạy unit test trong jsdom. Trước khi upload lên Chrome Web Store, hãy chạy bộ test
offline trên **đúng gói sẽ upload**: nó mở Chromium thật với extension đã build, trong trạng thái
không phân giải được tên miền nào (`--host-resolver-rules=MAP * ~NOTFOUND`), rồi chạy các tính năng
và báo `PASS`/`FAIL` từng mục (mã thoát khác 0 nếu có mục lỗi):

```bash
npm run build
npm run test:offline                     # kiểm tra thư mục dist/
npm run zip
npm run test:offline -- dist/zips/universal-file-converter-v1.11.1.zip   # kiểm tra file ZIP (số phiên bản theo package.json)
npm run test:offline -- --only=png,ocr   # chỉ chạy một số nhóm: convert, png, text, password, numbers, stamp, protect, crop, ocr, background, compress, insert, sign, compare, duplex, form, scale
```

- Các mục được kiểm tra: ảnh → PDF và DOCX → PDF (jsPDF, mammoth); PDF → PNG với PDF có font nhúng,
  bản scan CCITT G4, JBIG2, JPEG 2000 (pdf.js + WebAssembly), kiểm tra ảnh xuất ra có nội dung;
  PDF → text trong popup; đánh số trang và đóng dấu PDF (chữ, ngày, ảnh chữ ký, cả trên trang đã xoay),
  đọc lại bằng pdf.js để kiểm tra vị trí, cả chữ tiếng Việt có dấu; chữ font không có bị từ chối kèm lý do; đặt mật khẩu cho PDF (ô trống hoặc hai mật khẩu khác nhau bị báo lỗi, file xuất ra chỉ mở được bằng đúng mật khẩu); cắt & lật ảnh PNG/JPG bằng cách kéo chuột và nhập số, kiểm tra kích thước
  và màu từng góc của file lưu ra; OCR ảnh (vie+eng) và OCR bản scan ra PDF tìm kiếm được (tesseract.js);
  OCR và PDF → PNG khi dashboard nằm ở tab nền (Chrome dừng animation frame ở tab nền);
  nén PDF (file nhỏ đi, chữ vẫn đọc được bằng pdf.js, ảnh JPEG mới đúng màu, đúng chiều và đúng cỡ; PDF chỉ có chữ được giữ nguyên);
  chèn trang trắng và trang của một PDF có mật khẩu (đọc lại bằng pdf.js: đúng thứ tự, đúng khổ, file lưu ra không còn mật khẩu);
  ký PDF: vẽ chữ ký bằng chuột thật, bấm/kéo/kéo góc trên trang thường và trang đã xoay, nhớ rồi quên chữ ký, ảnh chữ ký trên giấy trắng được cắt sát nét mực, *Cùng chỗ trên mọi trang*, đọc lại bằng pdf.js (chữ ký đúng trang, đúng chỗ và đúng cỡ như trên màn hình, nền trong suốt);
  so sánh hai PDF (bản sau có mật khẩu, một từ đổi ở trang 2): hỏi mật khẩu, tóm tắt đúng 1 trang và 1 từ thêm/1 từ bỏ, đúng chữ được tô ở A và B, nút chỗ khác tiếp/trước, hình trang 2 chỉ đỏ ở dòng có từ đổi, trang 1 không khác, trang khác khổ được canh góc trên trái, báo cáo HTML;
  ghép bản scan hai mặt (PDF mặt sau có mật khẩu và theo thứ tự ngược, một PDF chứa cả hai mặt; đọc lại bằng pdf.js đúng thứ tự trước 1, sau 1...; thiếu PDF mặt sau hoặc số trang lệch bị báo lỗi, không làm file);
  điền biểu mẫu PDF (biểu mẫu có mật khẩu): hỏi mật khẩu, liệt kê đúng 4 ô theo trang với tên lấy từ chú thích, điền tên tiếng Việt, ô tích, lựa chọn và danh sách thả xuống rồi lưu (đọc lại bằng pdf-lib: đủ câu trả lời, không còn mật khẩu), làm phẳng (không còn ô nào, pdf.js đọc được chữ tiếng Việt trên đúng trang), PDF không có biểu mẫu thì báo và không cho lưu;
  đưa các trang về một khổ giấy (PDF có mật khẩu: trang dọc, trang xoay 1/4 vòng và trang ngang nhỏ lên A4 theo từng trang; đọc lại bằng pdf.js đúng khổ dọc/ngang, không còn xoay, chữ còn đọc được và đứng thẳng, không còn mật khẩu; Letter ngang cho mọi trang);
  cuối cùng là **không có request nào ra khỏi gói extension**.
- Trình duyệt: biến môi trường `CHROME=<đường dẫn chrome>`, nếu không có thì tự tìm Chromium của
  Playwright (`npx playwright install chromium`). Google Chrome bản thường từ 137 bỏ qua
  `--load-extension`, nên phải dùng Chromium hoặc Chrome for Testing.
- Trình duyệt chạy có cửa sổ (headless đặt tên file tải về theo GUID); trên Linux không có màn hình
  thì chạy qua `xvfb-run -a npm run test:offline`. Workflow **Offline browser kit** trên GitHub
  Actions (chạy tay) làm đúng việc này với file ZIP build từ nhánh được chọn.
- Bộ test không nằm trong `npm test`. File test lấy từ pdf.js nằm ở `tests/offline/fixtures/`
  (Apache-2.0, xem `NOTICE.md` ở đó); các file còn lại được tạo lúc chạy.

---

## 🔒 Cam Kết Bảo Mật (Privacy Guarantee)
Tất cả các thao tác xử lý dữ liệu và nhận dạng chữ (OCR) đều được thực hiện **100% cục bộ (Local)** trong trình duyệt của bạn. **Không có bất kỳ dữ liệu hay tập tin nào bị tải lên Server bên ngoài**.

---

## 📄 Giấy phép

Mã nguồn được công khai theo giấy phép [PolyForm Shield License 1.0.0](LICENSE). Bạn được dùng extension miễn phí, kể cả trong công việc, và được đọc, sửa, chia sẻ mã nguồn theo các điều khoản của giấy phép. Không được dùng mã nguồn để cung cấp một sản phẩm cạnh tranh với extension này, kể cả sản phẩm miễn phí: không được đổi tên rồi đăng bản sao lên cửa hàng extension.

Đoạn trên chỉ là tóm tắt; nội dung có hiệu lực là tệp [LICENSE](LICENSE). Các phiên bản đến hết 1.11.0 được phát hành theo giấy phép MIT và vẫn giữ giấy phép đó. Các thư viện đi kèm giữ giấy phép riêng của chúng.

Gói extension có kèm thư viện giải mã HEIC (`heic-to`, dựa trên libheif) theo giấy phép LGPL-3.0 và SheetJS Community Edition (`xlsx`) theo giấy phép Apache-2.0; nội dung giấy phép và ghi chú đi kèm nằm trong `licenses/` và `THIRD_PARTY_NOTICES.txt` của gói.
