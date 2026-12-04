# Staffly (EMS-Shekru-Web-App-Frontend) — QA Change Report

**Report Date:** December 4, 2026  
**Target Branch:** `rajan`  
**Baseline Commit:** `2d3139a` (December 3, 2026 — *"Update Chat, Attendance, Expenses, Notifications and UI Fixes"*)  
**Scope:** All source code changes implemented on December 4, 2026 (across 11 modified source files)

---

## Executive Summary

| Metric | Count / Status |
| :--- | :--- |
| **Total Modules Affected** | **6** (Hiring Management, Employee Profile, Notifications System, Expenses Management, Attendance & WFH, Settings & Security) |
| **Total Source Files Modified** | **11** |
| **Total Bug Fixes** | **10** *(Items 1.1, 1.2, 1.3, 1.4, 2.1, 2.2, 3.1, 4.1, 5.1, 6.1)* |
| **Total UI / Alignment Improvements** | **5** *(Items 1.2, 1.3, 2.2, 5.1, 6.2)* |
| **Total New Functional Enhancements** | **2** *(Editable "About Me" section; OTP-verified Credential Reset in "Change Password")* |
| **Production Build (`npm run build`)** | Passed (`vite build --mode production`, 3004 modules) |
| **TypeScript Validation (`npx tsc -p tsconfig.app.json --noEmit`)** | **0 errors** in today's changes; **7 pre-existing errors** remain in untouched code (see [Known Pending Issues & Limitations](#known-pending-issues--limitations)) |

### Modified Source Files Inventory
1. `src/pages/hiring/HiringManagement.tsx`
2. `src/lib/api.ts`
3. `src/pages/profile/Profile.tsx`
4. `src/types/index.ts`
5. `src/contexts/NotificationContext.tsx`
6. `src/components/notifications/NotificationBell.tsx`
7. `src/pages/expenses/EmployeeExpensesPage.tsx`
8. `src/pages/attendance/AttendanceWithToggle.tsx`
9. `src/pages/attendance/AttendancePage.tsx`
10. `src/pages/wfh/WFHRequests.tsx`
11. `src/pages/settings/SettingsPage.tsx`

---

## Module-Wise Change Details

---

### Module 1: Hiring Management
**Files Modified:** `src/pages/hiring/HiringManagement.tsx`, `src/lib/api.ts`

#### 1.1 Candidate Applications Table Overflow & Truncated "ACTIONS" Header *(Bug Fix)*
1. **Module Name:** Hiring Management → Candidates Tab
2. **Feature or Issue Name:** `Candidate Applications` table column sizing and horizontal overflow
3. **Previous Issue / Problem:** Fixed/wide `min-w` widths across `NAME`, `EMAIL`, `POSITION`, `DEPARTMENT`, and `STATUS` pushed the rightmost `ACTIONS` column past the container edge, clipping the header text to `"AC"` and forcing horizontal scrolling to view action buttons.
4. **Changes Implemented:**
   - Tightened cell padding (`px-2.5` / `px-2`), header font size (`13px`), and minimum column widths across Candidates, Vacancies, and Interviews tables in `src/pages/hiring/HiringManagement.tsx`.
   - Set explicit `w-[132px] min-w-[132px]` (Candidates) and `w-[124px] min-w-[124px]` (Vacancies / Interviews) centered action columns with compact `h-8 w-8` action icon buttons (`h-4 w-4`).
   - Reduced the Candidate status `<SelectTrigger>` width from `w-[140px]` to `w-[115px] h-8`.
5. **Expected Behaviour After Fix:** All columns including the full `ACTIONS` header and all four action icons (View, Edit, Resume, Delete) fit cleanly and remain readable without header clipping.
6. **What QA Tester Needs to Verify:**
   - Open **Hiring Management → Candidates**, **Vacancies**, and **Interviews** at standard desktop (`1280px` / `1366px` / `1440px`) and zoomed (`110%`) viewports.
   - Confirm `ACTIONS` is completely visible and action buttons are center-aligned under the header.
7. **Testing Priority:** **High**

#### 1.2 Duplicate "Search" Label & Filter Bar Alignment *(Bug Fix & UI Improvement)*
1. **Module Name:** Hiring Management → Vacancies / Candidates / Interviews Filter Bars
2. **Feature or Issue Name:** Redundant field labels above search/filter controls
3. **Previous Issue / Problem:** The Search section displayed `"Search"` twice — once as a `<label>` above the input and again in the input placeholder (`"Search vacancies..."`), creating uneven vertical height compared to inline search bars on sibling tabs.
4. **Changes Implemented:**
   - Removed the redundant `<label>` elements above Search, Department, and Status filters on the Vacancies tab and added accessible `aria-label` attributes (`Search vacancies`, `Filter by department`, `Filter by status`, `Search candidates`, `Filter candidates by status`, `Search interviews`, `Filter interviews by status`).
   - Unified filter card padding (`p-4 sm:p-5`) and aligned header/tab spacing (`h-12 w-12 shrink-0` icon box, `items-stretch` on summary cards, `shrink-0` tab icons).
5. **Expected Behaviour After Fix:** Only the placeholder/icon is displayed cleanly inside the search input, and all filter controls sit on one aligned horizontal baseline.
6. **What QA Tester Needs to Verify:** Switch across **Vacancies**, **Candidates**, and **Interviews** tabs and confirm filter bar alignment, placeholder clarity, and search/department/status filtering functionality.
7. **Testing Priority:** **Medium**

#### 1.3 Vacancy Salary Range Currency Symbol & Modal Layout Alignment *(Bug Fix & UI Improvement)*
1. **Module Name:** Hiring Management → Create / Edit Vacancy Modal
2. **Feature or Issue Name:** Currency icon mismatch (`$` vs `₹`) and form field grid alignment
3. **Previous Issue / Problem:** The **Salary Range** field rendered a Dollar (`$`) icon prefix inside the input while its placeholder read `e.g., ₹5L - ₹10L`. Additionally, **Role Snapshot** had a 3-row staggered grid leaving two empty placeholder divs on the bottom row, and **Role Narrative** formatting toolbars wrapped inconsistently below labels.
4. **Changes Implemented:**
   - Replaced `DollarSign` icon import/usage with `IndianRupee` (`₹`) in `src/pages/hiring/HiringManagement.tsx`.
   - Unified **Role Snapshot** into a balanced 2-column grid (`grid gap-4 sm:grid-cols-2`) for the 6 fields (`Job Title`, `Department`, `Location`, `Employment Type`, `Salary Range`, `Status`).
   - Aligned **Role Narrative** labels and rich-text formatting toolbars (`flex flex-wrap items-center justify-between gap-2`) across `Job Description`, `Responsibilities`, `Requirements`, and `Nice-to-Have Skills`.
   - Filtered empty department values (`.filter(Boolean)`) in the Department dropdown to prevent invalid empty `<SelectItem>`.
5. **Expected Behaviour After Fix:** **Salary Range** shows the `₹` prefix matching the placeholder, and all 6 fields in **Role Snapshot** and all text areas in **Role Narrative** align cleanly.
6. **What QA Tester Needs to Verify:**
   - Open **+ New Vacancy** and **Edit Vacancy** modals.
   - Verify the `₹` icon appears inside the Salary Range field and check responsive grid alignment across desktop and tablet widths.
7. **Testing Priority:** **Medium**

#### 1.4 Duplicate Backend Validation Toasts ("Value error..." ×4) on Vacancy Creation/Update *(Bug Fix)*
1. **Module Name:** Hiring Management & Core API Client (`ApiService.request`)
2. **Feature or Issue Name:** Empty optional fields triggering 4 duplicate backend validation errors on vacancy submit
3. **Previous Issue / Problem:** Submitting a new vacancy with required fields filled (`Job Title`, `Department`, `Location`, `Job Description`) while leaving optional fields blank (`Salary Range`, `Responsibilities`, `Requirements`, `Nice-to-Have Skills`) sent empty strings `""` to the backend. FastAPI rejected all 4 fields with `"Value error, Empty or whitespace-only values are not allowed."` joined 4 times in one toast, without naming the fields or skipping optional empty strings.
4. **Changes Implemented:**
   - Added `validateVacancyForm()` in `src/pages/hiring/HiringManagement.tsx` to check required fields (`title`, `department`, `location`, `description`) with clear field-specific messages.
   - Added `buildSanitizedVacancyPayload(isUpdate)` to trim strings and send `undefined` (omitted from JSON) on Create or `null` on Update when optional fields (`requirements`, `responsibilities`, `nice_to_have_skills`, `salary_range`) are empty.
   - Updated FastAPI `errorData.detail` array handling in `src/lib/api.ts` (`ApiService.request`) to strip redundant `"Value error, "` prefixes, prepend formatted field names from `item.loc` (e.g., `Requirements: ...`), and deduplicate identical error strings using `new Set(...)`.
5. **Expected Behaviour After Fix:** Creating a vacancy with only required fields succeeds cleanly without empty-string rejection errors; if backend returns multi-field errors, each appears cleanly formatted and deduplicated.
6. **What QA Tester Needs to Verify:**
   - Create a vacancy filling only **Job Title**, **Department**, **Location**, and **Job Description** (leaving Salary Range, Responsibilities, Requirements, and Nice-to-Have Skills blank). Confirm creation succeeds cleanly.
   - Also test editing a vacancy (clearing an optional field) and submitting invalid/whitespace-only inputs.
7. **Testing Priority:** **High**

---

### Module 2: Employee Profile
**Files Modified:** `src/pages/profile/Profile.tsx`, `src/types/index.ts`

#### 2.1 Editable "About Me" Section Across All Staffly Profiles *(New Feature / Bug Fix)*
1. **Module Name:** Employee Profile (`Personal Info` tab)
2. **Feature or Issue Name:** Editable **About Me** bio, skills, and experience field
3. **Previous Issue / Problem:** The **About Me** `<Textarea>` had `disabled` set and no save/discard controls, preventing employees, team leads, managers, HR, and admins from adding or updating their own information, skills, and experience.
4. **Changes Implemented:**
   - Added `aboutMe?: string` to `User` interface in `src/types/index.ts`.
   - Removed `disabled` from the **About Me** textarea in `src/pages/profile/Profile.tsx`, enforced a `1000`-character limit (`ABOUT_ME_MAX_LENGTH`), added a live `{aboutMe.length} / 1000 characters` counter, and added **Save About Me** and **Discard** buttons.
   - Added `handleSaveAboutMe()` persisting content per company and user in `localStorage` (`staffly_about_me_{slug}_{userId}`) and syncing React auth context (`updateUser`) + `editedUser`, plus hydrating from backend fields (`about_me` / `bio` / `about`) when present.
5. **Expected Behaviour After Fix:** All users across every Staffly role can edit, discard unsaved edits, and save their **About Me** text, with saved text persisting across reloads/logins in the same browser/workspace.
6. **What QA Tester Needs to Verify:**
   - Test as **Admin**, **HR**, **Manager**, **Team Lead**, and **Employee**.
   - Enter text in **About Me**, click **Save About Me**, reload the page, and confirm persistence; verify **Discard** reverts unsaved changes and character counter caps at 1000.
   - Verify all other profile fields remain non-editable.
7. **Testing Priority:** **High**

#### 2.2 Profile Hero Card Alignment, Role Normalization, Joining Date & Task Routing *(Bug Fix & UI Improvement)*
1. **Module Name:** Employee Profile (Header Banner, Metadata & Action Routing)
2. **Feature or Issue Name:** Hero card alignment, joining date parsing, and role-safe navigation
3. **Previous Issue / Problem:**
   - Clicking **+ Create Task** navigated to `/${user.role}/tasks`, which broke for non-canonical backend role strings (e.g. `TeamLead`, `SuperAdmin`, `Employee`).
   - `user.joiningDate` could fail to display in `YYYY-MM-DD` format if returned as `DD-MM-YYYY` or ISO timestamp.
   - Avatar overlap (`-mt-16`), badge wrapping, and **Personal Info / Professional** `TabsList` lacked consistent spacing/borders.
4. **Changes Implemented:**
   - Used `normalizeRole(user.role)` and `getRoleBasePath(user.role)` for role badge lookup, `canCreateTask` check, and **+ Create Task** navigation.
   - Added `toInputDate()` helper supporting `YYYY-MM-DD`, `DD-MM-YYYY`, and parseable date strings.
   - Refined hero banner height (`h-24 sm:h-28`), avatar/text spacing (`md:pt-16`), metadata icon alignment (`shrink-0`), fallback labels from `editedUser`, and bordered `TabsList`.
5. **Expected Behaviour After Fix:** Profile banner, avatar, role badge, joining date, tabs, and **+ Create Task** button align and route properly across every role.
6. **What QA Tester Needs to Verify:** Open Profile across all roles; inspect header alignment on desktop & mobile, verify **Joining Date** formatting, and click **+ Create Task** as Team Lead / Employee / HR / Admin.
7. **Testing Priority:** **Medium**

---

### Module 3: Notifications System (Expense Notifications)
**Files Modified:** `src/contexts/NotificationContext.tsx`, `src/components/notifications/NotificationBell.tsx`

#### 3.1 Missing Expense Notifications Across All Staffly Profiles *(Bug Fix)*
1. **Module Name:** Global Notification Bell & Notification Provider
2. **Feature or Issue Name:** Expense submission, approval, rejection, and reimbursement notification visibility and routing for all roles
3. **Previous Issue / Problem:**
   - `mapBackendExpenseNotification` only treated `admin`/`superadmin` as expense approvers and dropped notifications for non-admin roles whenever `user_id` did not strictly match `currentUserId` (even when `requester_id`/`employee_id` or `recipient_id` belonged to the user or backend set `user_id` to the actor).
   - `NotificationBell.tsx` only set `isSubmission = true` (`{ tab: 'approval' }`) for `admin`, not `hr`, and did not normalize alias roles cleanly with `normalizeRole`.
   - When the backend `/expenses/notifications` endpoint returned partial or empty notifications for an expense, no fallback notifications were generated from fetched expense records.
4. **Changes Implemented:**
   - Updated `NotificationContext.tsx` to normalize roles (`normalizeRole`) and use `canApproveOrRejectExpense(normRole)` (allowing both `admin` and `hr` approvers).
   - Expanded `BackendExpenseNotification` matching to inspect `recipient_id`, `target_user_id`, `receiver_id`, `requester_id`, `employee_id`, `requester_role`, and `role`.
   - Prevented pending submission prompts from appearing back to the requester themselves, and excluded HR/Admin pending expense submissions from HR's notifications.
   - Integrated `expensesService.getExpenses({ limit: 100 })` (with company-scoped `staffly_expenses_data` fallback when restricted) to synthesize deduplicated `expense-req-{id}` (approver) and `expense-status-{id}-{approved|rejected|paid}` (owner) notifications, with `localStorage` read-state persistence (`read_expense_notifications_{userId}`) and `staffly_expenses_updated` live refresh listener.
   - Updated `NotificationBell.tsx` to use `normalizeRole(user?.role)` and treat both `admin` and `hr` as expense approvers when routing to the Approval tab.
5. **Expected Behaviour After Fix:**
   - **Admin** receives notifications for new pending expense submissions (including HR/Manager/Team Lead/Employee submissions) and clicks route to **Expense Approval**.
   - **HR** receives approval-tab notifications for non-HR/non-Admin pending submissions, and receives own-expense status notifications (`Approved`, `Rejected`, `Paid`) routing to **My Expenses**.
   - **Manager / Team Lead / Employee** receive status notifications (`Approved`, `Rejected`, `Paid`) on their own expenses across all Staffly profiles.
6. **What QA Tester Needs to Verify:**
   - Submit expenses as **Employee**, **Team Lead**, **Manager**, **HR**, and **Admin**.
   - Log in as **Admin**, **HR**, and the **Requester**; verify notification bell badge count, message content, read/mark-all-read/dismiss behavior across reloads, and click navigation target tab.
7. **Testing Priority:** **High**

---

### Module 4: Expenses Management
**Files Modified:** `src/pages/expenses/EmployeeExpensesPage.tsx`

#### 4.1 HR Self-Approval & HR Expense Exclusion from HR Approval Queue *(Bug Fix)*
1. **Module Name:** Expenses Management (`Expense Approval` tab for HR role)
2. **Feature or Issue Name:** Routing HR-created expenses strictly to Admin and blocking HR self-approval/rejection
3. **Previous Issue / Problem:** When an HR user created an expense request, it appeared in HR's own **Expense Approval Requests** tab with active **Approve** and **Reject** buttons, allowing HR to approve or reject their own expense requests instead of routing them exclusively to Admin.
4. **Changes Implemented:**
   - Added `isRestrictedFromHrApproval(item, currentUser)` helper in `src/pages/expenses/EmployeeExpensesPage.tsx` returning `true` if `isExpenseOwnedByUser(item, currentUser)` OR the requester's normalized role (`role` / `employee_role` / `submittedBy.role`) is `'hr'` or `'admin'`.
   - Applied `isRestrictedFromHrApproval` filter to both `pendingApprovalRequests` and `historyApprovalRequests`.
   - Added defensive guards in `handleApproveExpense` and `handleRejectExpense` displaying an `"Action Not Permitted"` destructive toast if invoked on a restricted expense.
   - Redirected HR deep-links (`?tab=approval&expenseId=...`) on restricted expenses to the `'my'` tab.
   - Dispatched `window.dispatchEvent(new Event('staffly_expenses_updated'))` after approval/rejection to keep notification badges updated.
5. **Expected Behaviour After Fix:** Expenses submitted by HR (or Admin) never appear in HR's **Expense Approval** pending/history lists, cannot be approved/rejected by HR, and appear exclusively in Admin's **Expense Approval** workflow.
6. **What QA Tester Needs to Verify:**
   - Log in as **HR**, create an expense request, and verify it appears under **My Expenses** (`Pending`) and is **completely absent** from HR's **Expense Approval** tab (count and list).
   - Confirm non-HR expenses (Employee / Team Lead / Manager) still appear in HR's **Expense Approval** tab and approve/reject updates Admin/requester notifications.
   - Log in as **Admin** and confirm HR's expense request appears in Admin's **Expense Approval** queue and can be approved/rejected.
7. **Testing Priority:** **High**

---

### Module 5: Attendance & Work From Home (WFH)
**Files Modified:** `src/pages/attendance/AttendanceWithToggle.tsx`, `src/pages/attendance/AttendancePage.tsx`, `src/pages/wfh/WFHRequests.tsx`

#### 5.1 WFH Reason 10–500 Character Validation & Helper Text Across All Profiles *(Bug Fix & UI Improvement)*
1. **Module Name:** Attendance / WFH (`Apply for Work From Home` & `Edit WFH Request`)
2. **Feature or Issue Name:** Upfront display and enforcement of the 10–500 character limit on **Reason for WFH Request**
3. **Previous Issue / Problem:** The WFH request form only stated `"Characters must be more than 10 (Current: ...)"` and did not inform the user or restrict input at the 500-character backend ceiling, causing requests with >500 characters to fail only after clicking **Submit WFH Request** (`"String should have at most 500 characters"`).
4. **Changes Implemented:**
   - Updated all WFH submission and edit dialogs across `AttendanceWithToggle.tsx`, `AttendancePage.tsx`, and `WFHRequests.tsx`:
     - Updated placeholder to indicate `(10–500 characters)` and helper message to `"Characters must be between 10 and 500"` with an explicit `{length} / 500` tabular counter (`AttendanceWithToggle.tsx` Request Guidelines bullet also updated).
     - Enforced `maxLength={500}` and `.slice(0, 500)` on input change.
     - Added client-side upper-bound validation (`> 500` check) in `validateWfhForm` (`AttendanceWithToggle.tsx`), `handleSubmitWfh` / `handleUpdateWfh` (`AttendancePage.tsx`), and `handleCreate` (`WFHRequests.tsx`).
   - Aligned `End Date` DatePicker trigger styling in `AttendanceWithToggle.tsx` (`w-full`, `h-11`, `border-orange-200`, `rounded-xl`) to match `Start Date`.
5. **Expected Behaviour After Fix:** Users see `"Characters must be between 10 and 500"` and a `{length} / 500` counter before typing/submitting; input caps at 500 characters and client-side validation enforces `10–500` trimmed characters across all roles.
6. **What QA Tester Needs to Verify:**
   - Open WFH Apply & Edit forms as **Employee**, **Team Lead**, **Manager**, **HR**, and **Admin** (across Attendance toggle view, Attendance page, and WFH Requests modal).
   - Confirm helper text reads `"Characters must be between 10 and 500"` with live `X / 500` counter.
   - Try typing/pasting >500 characters and submitting `<10` characters; confirm proper blocking and clean submission between `10` and `500` characters.
   - Verify End Date picker height/border matches Start Date picker.
7. **Testing Priority:** **High**

---

### Module 6: Settings & Security (Theme Settings)
**Files Modified:** `src/pages/settings/SettingsPage.tsx`, `src/lib/api.ts`

#### 6.1 Non-Functional "Change Password" Button Under Security *(New Feature / Bug Fix)*
1. **Module Name:** Settings (`Theme Settings` → `Security` → `Password`)
2. **Feature or Issue Name:** Interactive **Change Password & Login Security** workflow
3. **Previous Issue / Problem:** Clicking **Change Password** under **Security → Password** (accessed via top-right user menu → **Theme Settings**) did nothing because the button had no click handler or dialog. Additionally, **Change Security PIN** only disabled submit on `new_pin` / `confirm_pin` length without checking `current_pin.length !== 4` or clearing fields on modal close.
4. **Changes Implemented:**
   - Connected **Change Password** to open a new **Change Password & Login Security** dialog across all Staffly profiles (`SettingsPage` serves `/settings`, `/:companySlug/settings`, and all role-prefixed `*/settings` routes).
   - Clearly explains Staffly's passwordless authentication (Email OTP + 4-digit Security PIN) and provides a full interactive **Email OTP PIN Reset** workflow:
     - Pre-filled `Account Email` from authenticated user + **Send OTP** button (with 60s countdown timer calling `POST /auth/send-otp`).
     - `Email Verification OTP` input (`maxLength={6}`), `New 4-digit Security PIN`, and `Confirm New 4-digit PIN` with show/hide eye toggle calling `POST /auth/reset-pin`.
     - Secondary shortcut **"update using your current PIN"** that seamlessly switches to the **Change Security PIN** modal (`POST /auth/change-pin`).
   - Hardened the **Change Security PIN** dialog to clear inputs on close and require `current_pin.length === 4`.
5. **Expected Behaviour After Fix:** Clicking **Change Password** opens a working modal for any logged-in role allowing credential reset via Email OTP or immediate switch to current-PIN update.
6. **What QA Tester Needs to Verify:**
   - Open **Avatar Menu → Theme Settings** as **Admin**, **HR**, **Manager**, **Team Lead**, and **Employee**.
   - Click **Change Password**, verify the dialog opens with the user's email pre-filled, test **Send OTP** + **Reset Security PIN** flow (with valid & invalid OTP / mismatched PIN checks), and test the **"update using your current PIN"** link.
   - Test **Change PIN** validation (`current_pin`, `new_pin`, `confirm_pin` 4-digit check) and verify inputs reset when closing modals.
7. **Testing Priority:** **High**

#### 6.2 Settings Page Sections Visual Alignment & Theme Consistency *(UI Improvement)*
1. **Module Name:** Settings (`Theme & Workspace Settings` — Header, Notifications, Security)
2. **Feature or Issue Name:** Consistent card styling, icon alignment, button widths, and dark/custom-theme compatibility
3. **Previous Issue / Problem:** **Notifications** and **Security** cards used hardcoded light borders (`border-slate-200`) and mismatched typography (`text-2xl` / `text-base`) compared to **Display Mode** and **Color Themes** (`border-border`, `text-xl font-bold`), lacked row icons on Email/Push Notifications, Security PIN, and Password, had an asymmetric `<Separator />`, and had mismatched button widths + light-only hover styles (`hover:bg-slate-100`) on **Change PIN** vs **Change Password**.
4. **Changes Implemented:**
   - Matched **Notifications** and **Security** cards to **Display Mode** / **Color Themes** (`border-border shadow-lg overflow-hidden bg-card text-card-foreground`, gradient top bar, `bg-muted/30` header, `text-xl font-bold` title).
   - Aligned every row inside **Notifications** (`Mail`, `Bell`) and **Security** (`Shield`, `KeyRound`, `Lock`) using uniform `h-10 w-10` leading icon badges, `gap-4` spacing, `shrink-0` switches, and equal `w-full sm:w-[156px]` buttons with theme-aware `border-border bg-background hover:bg-accent`.
5. **Expected Behaviour After Fix:** All 4 cards and all internal rows align cleanly across light mode, dark mode, and all 15 custom themes.
6. **What QA Tester Needs to Verify:** Inspect all sections of `/settings` under **Light**, **Dark**, and a custom color theme on both desktop and mobile viewports.
7. **Testing Priority:** **Medium**

---

## Known Pending Issues & Limitations

1. **Pre-existing TypeScript Errors in Untouched Code (`npx tsc -p tsconfig.app.json --noEmit`):**
   - `npx tsc --noEmit` (root `tsconfig.json` has `"files": []` project references) reports 0 errors, while running the full app project config `npx tsc -p tsconfig.app.json --noEmit` reports **7 pre-existing errors** that existed prior to December 4, 2026:
     - `src/contexts/NotificationContext.tsx(449,41)`: `Argument of type 'Notification' is not assignable to parameter of type 'RawNotificationRecord'` (pre-existing `isWFHNotificationLike(n)` call).
     - `src/contexts/NotificationContext.tsx(706,9)`: `msgId` does not exist on `Notification['metadata']`.
     - `src/pages/attendance/chat/Chat.tsx(105,21)` & `(127,21)`: `Expected 0 arguments, but got 1`.
     - `src/pages/attendance/chat/ChatBox.tsx(620,83)` & `(649,33)`: `Property 'isOnline' does not exist on type 'Chat'`.
     - `src/pages/inbox/Inbox.tsx(84,47)`: `Property 'senderId' does not exist on Notification['metadata']`.
   - Zero TypeScript errors were introduced by any of today's modifications.
2. **Profile "About Me" Storage Scope:** Because the backend API does not currently expose an endpoint to persist `about_me` edits on `/users/profile` or `/employees/{id}`, **About Me** edits are stored per company & user in `localStorage` (`staffly_about_me_{slug}_{userId}`) and hydrated cleanly if the backend later returns `about_me` / `bio` / `about`.
3. **Supplemented Expense Notifications Read State:** Client-synthesized expense notifications (`expense-req-*`, `expense-status-*`, used when the backend notification list omits entries) track read/dismiss state per user in `localStorage`.
4. **Passwordless Architecture:** Staffly's backend provides Email OTP + 4-digit Security PIN authentication (`/auth/change-pin`, `/auth/send-otp`, `/auth/reset-pin`) and does not implement a text-password endpoint (`/auth/change-password`). Accordingly, the **Change Password** action operates on the account's Security PIN via Email OTP or current PIN.
