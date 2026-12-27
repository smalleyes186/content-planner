# E-Rise 工作表

夥伴用邀請連結進來，自己取名字、設密碼，用月曆排每天要做的事，做完打勾。所有人共用一張課表，看得到誰排了什麼、有沒有完成。

## 上線設定（只做一次）

1. 到 [supabase.com](https://supabase.com) 建立免費帳號和一個新專案（Region 選離夥伴近的，例如 Tokyo 或 Singapore）。
2. 打開左邊的 SQL Editor，貼上 [`setup.sql`](setup.sql) 全部內容，按 Run。下方會出現「管理密碼」，請存好。
3. 在專案的 Connect 或 Settings → API Keys，找到 Project URL 和 publishable key，填進 [`config.js`](config.js)。
   不要填 secret 或 service_role 金鑰。
4. 用 GitHub Pages 發布 `main` 分支。

## 平常使用

- **管理人**：登入頁點「管理人入口」，輸入管理密碼。按「複製邀請連結」貼給夥伴。
- **夥伴**：第一次用邀請連結設定帳號和密碼，之後都用同一組登入。點日期新增事項，可以設成每天、平日或每週重複到月底。
- **夥伴忘記密碼**：管理人在當天明細點那個人的「設定」→ 重設密碼。
- **管理人忘記密碼**：再執行一次 `setup.sql`，會換一組新的，資料都會保留。

登入的人都看得到全部課表，但只能修改和勾選自己的事項。
