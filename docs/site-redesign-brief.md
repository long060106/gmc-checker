# Brief thiết kế lại fixlog.me (prompt đã cải tiến)

Prompt gốc (16/12/2026): "thiết kế lại trang web fixlog.me … tham khảo các nguồn thiết kế một giao diện hoàn chỉnh và bố cục dễ dùng".

Prompt gốc nói *muốn gì* nhưng thiếu năm thứ mà người thiết kế cần biết:

1. Ai dùng và họ đang ở hoàn cảnh nào.
2. Trang nào nằm trong phạm vi, trang nào không.
3. "Đẹp" và "dễ dùng" đo bằng gì.
4. Những gì không được làm: hứa hẹn, thêm tính năng, thêm dependency.
5. Phải thiết kế những trạng thái nào và thế nào là xong.

Bản dưới đây bổ sung đủ năm điểm đó. Nó dùng lại được cho người khác hoặc cho AI khác.

---

## Prompt

**Vai trò.** Bạn là product designer kiêm front-end engineer. Bạn thiết kế lại và code luôn phần web công khai của Fixlog trong repo này. Stack là React Router 7 (Shopify app template), TypeScript và CSS Modules.

**Sản phẩm.** Fixlog – Merchant Center Prep. Phần web công khai fixlog.me gồm:

- `/scan`: trang chủ. Đây là công cụ quét miễn phí, đối chiếu storefront với 19 check lấy từ trang help của Google Merchant Center.
- `/guides/gmc-misrepresentation-shopify`: bài hướng dẫn.
- `/privacy`: chính sách quyền riêng tư.
- `/outcome/:token` và `/unsubscribe/:token`: hai trang tiện ích mở từ email.

App nhúng trong Shopify admin (route `/app*`, dùng Polaris) **không** nằm trong phạm vi.

**Người dùng.** Chủ shop Shopify nhỏ (1–10 người, ở US/UK/AU/CA). Họ vừa bị Google Merchant Center suspend hoặc cảnh báo "Misrepresentation" hay "Website needs improvement". Họ đang lo và không rành kỹ thuật. Họ đến từ Google search hoặc từ link trên diễn đàn, và chưa từng nghe tên Fixlog.

**Mục tiêu, theo thứ tự ưu tiên:**

1. Trong 10 giây đầu, người lạ hiểu Fixlog làm gì và tin đủ để nhập địa chỉ store.
2. Report dễ hành động: biết sửa gì trước, sửa ở đâu trong Shopify, và quy định của Google nằm ở trang nào.
3. Sau khi quét, người dùng đi tiếp sang waitlist của app. Sau này bước đó sẽ là nút cài app trên App Store.

Đo bằng `npm run stats`: số lượt quét, số lượt quét thành công, số người vào waitlist trên số lượt quét.

**Ràng buộc cứng:**

- **Trung thực.**
  - Không dùng các cụm "get reinstated", "fix your suspension", "guaranteed", "approval chance".
  - Không nói Fixlog dự đoán, ngăn chặn hay đảm bảo kết quả review.
  - Mỗi câu mô tả phải đúng với code. Ví dụ: Fixlog đọc trang chủ, các trang policy, trang contact và about, cùng tối đa 3 trang sản phẩm.
- **Không thêm tính năng.** Đây là luật dừng ngày 30/11. Chỉ được đổi giao diện, bố cục và câu chữ hiển thị. Giữ nguyên logic scan, waitlist, hai câu hỏi tuỳ chọn, rate limit, meta SEO và JSON-LD.
- **Giữ nguyên văn** các câu trích Google trong guide (đã đối chiếu ngày 23/11) và toàn bộ nội dung privacy policy.
- **Không thêm dependency, không thêm request ra bên thứ ba.** Giữ font Inter đang tải từ `cdn.shopify.com`. Không dùng Google Fonts, analytics, GSAP hay thư viện icon.
- **Accessibility theo WCAG 2.2 AA:**
  - Chữ đạt contrast 4.5:1. Viền input và icon mang nghĩa đạt 3:1.
  - Focus luôn nhìn thấy được, và header dính không được che phần đang focus.
  - Có skip link.
  - Không dùng màu làm tín hiệu duy nhất.
  - Vùng bấm tối thiểu 24px, nút chính 44px.
  - Tôn trọng `prefers-reduced-motion`.
- **Vẫn dùng được khi tắt JavaScript**, vì form là POST thường.
- **Không cuộn ngang ở 375px.**

**Hướng thiết kế:**

- **Style.** Swiss minimal, nền sáng (light-only, `color-scheme: light`). Lý do:
  - Merchant quen tông sáng của Shopify admin.
  - Chỉ có một bản thì dễ giữ contrast đúng.
  - Report in ra giấy đẹp.

  Trang cũ tự chuyển sang nền tối khi máy để dark mode. Đó là lý do nó trông "xấu" và giống công cụ dev.
- **Màu:**
  - Primary là xanh `#1D4ED8`: gợi sự tin cậy và không trùng với màu trạng thái.
  - Trạng thái: Fix đỏ `#B42318`, Check hổ phách `#B54708`, Pass xanh lá `#067647`, Not checked xám `#475467`.
  - Mỗi trạng thái luôn đi kèm icon và chữ.
  - Không dùng cam cho CTA. Skill đề xuất cam, nhưng cam trùng nghĩa với "Check".
- **Chữ.**
  - Font Inter. Scale 13/14/16/18/20/24/32 và display dùng clamp tới 52px.
  - Body 16px, line-height 1.6. Số liệu dùng chữ số tabular.
  - Đoạn văn tối đa 70 ký tự mỗi dòng.
- **Lưới và hình khối.**
  - Spacing theo bậc 4/8.
  - Bo góc 8/12/16. Ba mức shadow.
  - Container 1120px. Breakpoint 640 / 960 / 1040.
- **Icon.** SVG inline, stroke 2px, một bộ duy nhất, không emoji.
- **Chuyển động.** Chỉ dùng transition 150–200ms cho hover/focus và thanh chạy khi đang quét. Tắt hết khi người dùng bật reduced-motion.

**Bố cục:**

1. **Khung chung.**
   - Skip link.
   - Header: logo; nav gồm How it works, What we check, Shopify app, Guide; nút "Scan my store". Header dính ở desktop.
   - Footer: một câu mô tả, link, disclaimer "not affiliated with Google", "Built by Long Nguyen".
2. **`/scan`, theo mẫu "hero có ô nhập": thử ngay là cách giải thích tốt nhất.**
   - Hero hai cột.
     - Trái: eyebrow, H1, lede, form quét. Form có store address (có hint), business name (ghi rõ optional và "không lưu"), một nút chính, và dòng nhỏ "Free, no sign-up · Up to 30 seconds · Public pages only".
     - Phải: "Example report", ghi nhãn ví dụ rõ ràng.
   - Dải tin cậy: 19 check lấy từ trang help của Google · đọc HTML trước khi JavaScript chạy · không cần đăng ký hay cài đặt · độc lập, không liên quan đến Google hay Shopify.
   - How it works: 3 bước.
   - What we check: 6 nhóm xếp dạng lưới. Mỗi check có link tới trang Google.
   - App và giá: Free so với Review Pass $29 trả một lần, dùng 60 ngày. Kèm nhãn "Coming soon to the Shopify App Store".
   - FAQ dạng accordion (`details`/`summary`).
   - CTA ở cuối trang.
3. **Report, theo mẫu Lighthouse: lỗi trước, phần đã pass thì thu gọn.**
   - Đầu report: tên host và câu tóm tắt dùng chung `checkSummary` với app.
   - Bốn ô tổng: To fix / To check / Passed / Not checked. Bấm vào ô thì nhảy tới nhóm tương ứng.
   - "To fix" và "To check" mở sẵn. "Passed" và "Not checked" thu gọn, riêng trường hợp không còn gì để sửa thì "Passed" mở sẵn.
   - Mỗi thẻ finding gồm: icon và nhãn trạng thái, tên check, nhóm, mã check, "What we saw", "Where to fix" (hiện đường dẫn Shopify dạng breadcrumb), "Google's rule ↗".
   - Cuối report: callout "Before you request a review" dùng `REVIEW_TIME` và `COOLDOWN`, rồi thẻ "Next step" là waitlist.
4. **Trạng thái phải có:**
   - Chưa quét.
   - Đang quét: thanh chạy, câu mô tả đang đọc những trang nào, và đồng hồ đếm giây thật. Không hiển thị phần trăm giả, vì lượt quét không cho biết tiến độ thật. Đây là hướng dẫn của NN/g cho các lần chờ trên 10 giây.
   - Lỗi: thông báo nằm sát ô nhập, có `role="alert"`, và giữ nguyên chữ đã gõ.
   - Bị rate limit.
   - Mọi check đều pass: hiện `ALL_PASS_NOTE`.
   - Vào waitlist thành công hoặc thất bại.
   - Report vẫn còn khi người dùng bấm link nhảy trong trang.
5. **Guide.**
   - Breadcrumb, H1, dòng ngày đối chiếu, lede.
   - Mục lục dính bên trái ở desktop.
   - 7 mục dạng thẻ có đánh số. Mỗi mục có khối "In Shopify" hiện đường dẫn admin.
   - Callout "Before you click Request review".
   - CTA quét ở cuối bài.
6. **Privacy, outcome, unsubscribe.** Dùng chung khung. Privacy dùng kiểu chữ văn bản (prose). Outcome và unsubscribe là một thẻ ở giữa trang với đúng một hành động.

**Nghiệm thu:**

- Chụp màn hình từng trang và từng trạng thái ở desktop 1440px và mobile 375px.
- `npm run typecheck`, `npm test` và `npm run lint` đều không lỗi.
- Không có màu viết thẳng mã hex ngoài phần token.
- Đã kiểm contrast các cặp màu chính.
- Chạy một lượt quét thật trên máy local, ghi vào SQLite local, không đụng Turso production.

---

## Nguồn tham khảo đã dùng

- NN/g: [Trustworthy design](https://nngroup.com/articles/trustworthy-design/). Bốn tín hiệu tin cậy: chất lượng thiết kế, nói rõ ngay từ đầu, nội dung đầy đủ và mới, liên kết ra phần còn lại của web. → dải tin cậy, link tới Google ở từng check, có tên người làm.
- NN/g: [B2B usability](https://www.nngroup.com/articles/b2b-usability/) và [B2B trust from B2C](https://www.nngroup.com/articles/b2b-trust-from-b2c/). Giá là thông tin người ta cần nhất. → mục giá hiện rõ, không giấu.
- NN/g: [Progress indicators](https://nngroup.com/articles/progress-indicators). Chờ trên 10 giây thì phải nói người dùng đang chờ gì và mất bao lâu. → trạng thái đang quét.
- NN/g eyetracking, dẫn lại trong [bài này](https://www.krishaweb.com/blog/saas-homepage-conversion-best-practices/): khoảng 57% thời gian xem nằm ở màn hình đầu tiên, và trang chỉ có một CTA chuyển đổi tốt hơn. → form nằm ngay trong hero, chỉ một CTA chính.
- SaaSFrame: [Hero with input](https://www.saasframe.io/patterns/hero-input). Nói rõ chuyện gì xảy ra sau khi bấm, placeholder thật, chỉ một ô nhập và một nút.
- GOV.UK Design System: [Error message](https://design-system.service.gov.uk/components/error-message), [Validation](https://design-system.service.gov.uk/patterns/validation), [Question pages](https://design-system.service.gov.uk/patterns/question-pages). Lỗi nằm sát ô nhập, nói lỗi gì và sửa thế nào, không dựa vào màu.
- Shopify Polaris: [Color tokens](https://polaris.shopify.com/design/colors/color-tokens), [Palettes and roles](https://polaris-react.shopify.com/design/colors/palettes-and-roles). Token đặt tên theo vai trò, dùng Inter như Shopify admin.
- IBM Carbon: [Status indicator pattern](https://www.carbondesignsystem.com/patterns/status-indicator-pattern). Trạng thái dùng cả hình dạng lẫn màu, và chỉ dùng khi người dùng cần hành động.
- Atlassian: [Design principles](https://atlassian.design/resources/atlassian-design-principles). Accessibility là một phần của chất lượng, không phải việc làm thêm sau.
- Lighthouse: [scoring](https://github.com/GoogleChrome/lighthouse/blob/d2ec9ffbb21de9ad1a0f86ed24575eda32c796f0/docs/scoring.md). Report xếp audit trượt lên trước, audit đã pass thu gọn.
- Baymard: [Site seals and trust](https://baymard.com/blog/site-seal-trust). Huy hiệu "trust seal" tạo cảm giác tin cậy mà không chứng minh gì. → Fixlog không dùng huy hiệu giả, chỉ dùng tín hiệu thật: nguồn Google, nói rõ không liên quan đến Google, tên người làm.
- Skill `ui-ux-pro-max`. Giữ: Swiss minimal, primary xanh, bộ checklist trước khi giao. Bỏ: CTA cam, font Plus Jakarta Sans (thêm request ra Google), GSAP (thêm dependency).
