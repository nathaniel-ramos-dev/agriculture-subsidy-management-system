# Testing Guide — Agriculture Subsidy Management System

This guide checks **every flow in the system, for every role**, from the first page to the
final report. You do not need to read code to use it. If you can use a web browser, fill in a
form and read a table, you can run nearly every test here.

A few tests are marked **technical check**. Those need the browser's built-in tools, or a
developer sitting beside you. Skip them if nobody technical is available; everything else can
be done by anyone.

How to use it:

1. Work through the sections in order on a fresh setup. The first run is the most valuable.
2. Each table row is **one test**. Fill the last column with `Pass`, `Fail` or `Blocked`.
3. Tests marked `★` are critical — those are the ones to repeat on defense day.
4. If something fails, take a screenshot and write it up with the template in section 7.
5. Tests are independent unless the **Requires** note above the table says otherwise.

---

## 1. What you need before you start

### 1.1 Starting the system

| Item | What to do |
| --- | --- |
| Start the system | Open a terminal in the project folder, type `pnpm run dev`, press Enter, and leave that window open |
| Open the system | In a browser, go to `http://localhost:3000` |
| Check it is alive | Open `http://localhost:3000/api/health`. The page should say `"status":"ok"` |
| Internet | Required. All records are stored in a cloud database, not on the laptop |

Things worth knowing:

- If a page looks broken or half-styled, reload it once. If that does not help, restart the
  system: press Ctrl+C in the terminal, then run `pnpm run dev` again.
- Passwords must be at least 10 characters long.
- The system allows **20 sign-in attempts per 15 minutes from one computer**. After that it
  stops accepting attempts for a while. Restarting the system clears this.

### 1.2 Practice accounts

These two accounts are created for demonstrations. If a password is changed by accident, this
command puts them back:

```bash
pnpm run seed:demo
```

| Role | Email | Password |
| --- | --- | --- |
| Officer | `officer.demo@asms.gov.ph` | `OfficerDemo2026` |
| Farmer (Maria Santos) | `farmer.demo@asms.gov.ph` | `FarmerDemo2026` |

Maria Santos is a complete farmer record: barangay `Centro Poblacion, City of Ilagan,
Isabela`, 2.5 hectares, crops Rice and Corn.

For tests that change an email or a password, create a **throwaway account** instead of using
these two, so the practice logins keep working.

The demo farmer is a legacy account and is treated as already verified. For registration and
verification tests, prepare:

- A sample government-issued ID image (JPEG or PNG) or PDF, **5 MB or smaller**, with a
  readable ID number.
- A unique ID number for each throwaway account. Reusing a number is expected to fail the
  duplicate check.
- A few seconds for OCR after registration; the officer can still review the image while OCR
  is processing.

### 1.3 Two browser windows

| Window | Signed in as | Used for |
| --- | --- | --- |
| Normal window | Officer | All officer work |
| Private window (also called incognito) | Farmer | All farmer work |

A browser can only be signed in as one account at a time. If you sign in as the farmer in the
same window as the officer, the officer is signed out. Set up the two windows before you
start, or you will chase problems that are not real.

### 1.4 Between test runs

| Situation | What to do |
| --- | --- |
| Running the whole guide again | Run `pnpm run seed:demo`, then create new items and programs with today's date in the name, e.g. `T Urea fertilizer 11-06` |
| A program has run out of slots | Create a fresh program instead of reusing an exhausted one |
| Old test programs clutter the list | Click **Archive program** on the ones you have finished with |
| A practice password was changed | Run `pnpm run seed:demo` again |
| Starting completely clean | See Appendix A — ask the developer |

Data from earlier runs does not break the tests as long as you use **new names** and **new
programs**. Report totals, however, include earlier releases, so compare before-and-after
values instead of expecting exact absolute numbers.

### 1.5 Words used in this guide

| Word | What it means here |
| --- | --- |
| **Page address** | The part after the site name, for example `/officer/reports`. Type it in the address bar. |
| **Sign in** | Enter an email and password to start using the system. |
| **Session** | The system remembering you after you sign in. It lasts until you sign out, or up to 8 hours. |
| **Private window** | A separate browser window with its own login. Called incognito in some browsers. |
| **Form** | A set of fields with a button that saves or sends them. |
| **Green message / red message** | The banner at the top of the page after saving. Green means it worked. Red means something was refused. |
| **Pop-up (confirmation box)** | The small window that appears before an important action, such as applying, approving or deleting. It always has a Yes and a Cancel button. |
| **Record** | One saved entry, for example one farmer or one application. |
| **Database** | Where all records live. It is in the cloud, which is why internet is needed. |
| **Restart the system** | Press Ctrl+C in the terminal window, then run `pnpm run dev` again. |
| **Browser tools** | The panel that opens when you press F12. Only the tests marked **technical check** need it. |

---

## 2. What this guide covers

| Part of the system | Where you see it | Tests |
| --- | --- | --- |
| Public pages | Home, sign in, register | 4.1, 4.2, 4.9 |
| Barangay suggestions | Register, farmer profile, programs | 4.1 |
| Accounts and sign-in | Register, sign in, account security | 4.2, 4.9 |
| Farmer directory | Officer → Farmers | 4.4 |
| Subsidy programs | Officer → Programs | 4.6 |
| Applications | Farmer dashboard, Officer → Applications | 4.3, 4.7 |
| Farmer profile | Farmer → My profile | 4.3, 4.11 |
| Messages and pop-ups | Every page | 4.11 |
| Stock and inventory | Officer → Inventory | 4.5 |
| Distribution reports | Officer → Reports | 4.8 |
| Inventory report | Officer → Inventory | 4.8 |
| User accounts | Officer → Users | 4.12 |
| Whole story end to end | All of the above | 4.10 |

---

## 3. Test data to create first

Create these in the order listed. They are used throughout the guide.

| Code | Type | Settings | Used for |
| --- | --- | --- | --- |
| **D1** | Stock item | Name `T Urea fertilizer`, unit `bags`, opening quantity `500`, low-stock alert `50` | Inventory, programs, applications, reports |
| **D2** | Stock item | Name `T Rice seed`, unit `kg`, opening quantity `0`, low-stock alert `10` | Low-stock check |
| **P1** | Program | `T Rice Assistance`, item D1, quantity `2`, slots `2`, deadline 30 days from today, covered barangays `Centro Poblacion, City of Ilagan, Isabela`, crops `Rice`, farm size `0`–`5` | Farmer flow, approvals, reports, end-to-end |
| **P2** | Program | `T Corn Support`, item D1, quantity `1`, slots `5`, deadline 30 days from today, no barangay limit, crops `Corn` only | Crop mismatch check |
| **P3** | Program | `T Other Barangay`, item D1, quantity `1`, slots `5`, deadline 30 days from today, covered barangay `Aggasian, City of Ilagan, Isabela`, no crop limit | Barangay mismatch check |
| **P4** | Program | `T Expired`, item D1, quantity `1`, slots `5`, deadline **yesterday** | Expired program check |
| **P5** | Program | `T One Slot`, item D1, quantity `1`, slots `1`, deadline 30 days from today, no barangay or crop limit, farm size `0`–`999999` | Slot limit check |

---

## 4. Test cases

### 4.1 Barangay suggestions (AUTO)

| ID | What to do | What should happen | Result |
| --- | --- | --- | --- |
| AUTO-01 | Open **Farmer registration** → click the Barangay field → type `ilagan` | A short list of matching barangays appears within about a second. You never have to scroll through the whole list. | ☐ |
| AUTO-02 | Type `centro poblacion` → click `Centro Poblacion, City of Ilagan, Isabela` | The field fills with the complete name, including the province, and the list closes. | ☐ |
| AUTO-03 | Type `santiago` → press the down arrow twice → press Enter | The third suggestion is chosen and placed in the field. | ☐ |
| AUTO-04 | Type `tuguegarao` → press Escape | The list closes and the text you typed stays as it was. | ☐ |
| AUTO-05 | Type `basco` | The list says "No barangay matches your search." Batanes is not offered at all. | ☐ |
| AUTO-06 | Type `Centro Poblacion, City of Ilagan` (without the province) → click elsewhere → click **Create account** | The browser refuses to send the form and shows "Choose a barangay from the suggestions." | ☐ |
| AUTO-07 | Signed in as officer, open **Programs → Create** → pick one barangay → pick a second one | Each pick becomes a tag with an × button. Clicking × removes only that one tag. | ☐ |
| AUTO-08 | Save a program with two covered barangays, then reopen it for editing | Both tags are still there. | ☐ |

### 4.2 Accounts and sign-in (AUTH)

| ID | What to do | What should happen | Result |
| --- | --- | --- | --- |
| AUTH-01 ★ | Register a new farmer: name `T Farmer A`, a new email, password `TestPassw0rd`, contact `0917 111 2233`, barangay `Centro Poblacion, City of Ilagan, Isabela`, farm size `1.5`, check `Rice` and `Corn`, choose a valid ID type, enter its ID number, upload a clear ID image, and tick the consent box | You land on the farmer dashboard with "Your farmer account is ready. Your ID is awaiting verification." The top menu says **My dashboard**, and the dashboard shows the pending-verification notice. | ☐ |
| AUTH-02 | Register again using `farmer.demo@asms.gov.ph` | Red message "An account with that email address already exists." You stay on the form. | ☐ |
| AUTH-03 | Register with a 9-character password | The browser refuses to send the form and asks for at least 10 characters. | ☐ |
| AUTH-04 | Register with email `abc` | The browser refuses to send the form and asks for a valid email address. | ☐ |
| AUTH-05 | Register with contact number `091` | Red message asking for a valid name, email, password, contact number, farm size and at least one crop. | ☐ |
| AUTH-06 | Register with no crop checkbox selected | The same red message as AUTH-05. | ☐ |
| AUTH-07 | Register with farm size `-1` | The browser refuses to send the form (the smallest allowed value is 0). | ☐ |
| AUTH-08 | Register using the officer's email address | Red message "An account with that email address already exists." An officer email cannot become a farmer account. | ☐ |
| AUTH-09 ★ | Open `/farmer/auth/login` and sign in as `farmer.demo@asms.gov.ph` | You land on the farmer dashboard, heading "Welcome, Maria Santos". | ☐ |
| AUTH-10 ★ | Open `/officer/auth/login` and sign in as `officer.demo@asms.gov.ph` | You land on the officer dashboard, heading "Officer dashboard". | ☐ |
| AUTH-11 | Sign in with a correct email and a wrong password | Red message "Email or password is incorrect." | ☐ |
| AUTH-12 | Sign in with an email that does not exist | The same message as AUTH-11. The system does not reveal which part was wrong. | ☐ |
| AUTH-13 ★ | As the farmer, click **Sign out**, confirm in the pop-up, then press the browser Back button | You stay signed out. Opening `/farmer/dashboard` sends you to the sign-in page. | ☐ |
| AUTH-14 | As the officer, click **Sign out** and confirm, then open `/officer/dashboard` | You are sent to the sign-in page. | ☐ |
| AUTH-15 | While signed in, refresh the page and move between pages | You stay signed in. No second sign-in is needed. | ☐ |
| AUTH-16 | With a throwaway account: open **Account**, change the email, confirm your current password, save | Green message "Account credentials updated." After signing out, the new email works and the old one does not. | ☐ |
| AUTH-17 | Open **Account** and type a wrong current password | Red message "Current password is incorrect." | ☐ |
| AUTH-18 | Open **Account** and enter an email that another account already uses | Red message "That email is in use." | ☐ |
| AUTH-19 | Open **Account** and set a new password of `short` | Red message "A new password must contain at least 10 characters and no more than 72 UTF-8 bytes." | ☐ |
| AUTH-20 | Open **Account**, leave the new password empty, change nothing else, save | Green message, and your existing password still works next time you sign in. | ☐ |
| AUTH-21 | Try to sign in with a wrong password 21 times in a row, within 15 minutes | After 20 tries the system stops accepting attempts from that computer and shows a "too many requests" message. **Run this last** — the block stays for 15 minutes or until the system is restarted. | ☐ |
| AUTH-22 | Open `/login` while signed out | A role chooser appears with **Farmer** and **Agriculture officer** cards. The page has no email or password fields. Each card opens its own sign-in page. | ☐ |
| AUTH-23 | On `/officer/auth/login`, enter the farmer demo email and password | You stay on the officer sign-in page with "That email belongs to a farmer account. Use the farmer sign-in page." You are not signed in. | ☐ |
| AUTH-24 | On `/farmer/auth/login`, enter the officer demo email and password | You stay on the farmer sign-in page with "That email belongs to an agriculture officer account. Use the officer sign-in page." You are not signed in. | ☐ |
| AUTH-25 | Signed out, open `/officer/dashboard` and then `/farmer/dashboard` | The officer URL sends you to `/officer/auth/login`; the farmer URL sends you to `/farmer/auth/login`. | ☐ |
| AUTH-26 | Signed out, use the footer **Officer sign in** link and the **For agriculture officers** card on the home page | Both reach `/officer/auth/login` without typing or sharing a URL. | ☐ |
| AUTH-27 | Register without uploading an ID file | Red message: "Upload a clear photo or PDF of a valid government-issued ID. The file is required." | ☐ |
| AUTH-28 | Register with an ID number that another account already used | Red message: "This ID is already registered. If this is your ID, contact your Municipal Agriculture Office." | ☐ |
| AUTH-29 | Register with a valid image ID | The account is created, the dashboard says the ID is awaiting verification, and no **Apply for this program** buttons appear. | ☐ |
| AUTH-30 | Wait for OCR, then open **Verifications** as the officer | The new record appears with the ID image, OCR confidence, and whether the ID number and ID keywords were found. | ☐ |
| AUTH-31 | Open the verification record and click **Approve ID** | Green message. The farmer's dashboard no longer shows the pending notice, and the apply buttons appear. | ☐ |
| AUTH-32 | Reject another pending ID with a reason | The farmer sees the reason under **My profile** and can submit a new ID. | ☐ |
| AUTH-33 | While pending, send a direct `POST /farmer/applications` with a valid program ID | Red message: "Your ID must be verified before you can apply for a program." No application is created. | ☐ |
| AUTH-34 | Signed in as a farmer, open another farmer's `/officer/verifications/<id>/document` URL | You are redirected away; the file is available only to officers. | ☐ |

### 4.3 Farmer flows (FRM)

Requires: P1, P4 and P5 created, and signed in as the practice farmer.

| ID | What to do | What should happen | Result |
| --- | --- | --- | --- |
| FRM-01 ★ | Sign in as the farmer and open **My dashboard** | The welcome line shows the farmer's name. Open programs, my applications and my profile all display without errors. | ☐ |
| FRM-02 | Look at **Open subsidy programs** | Only programs that are active and whose deadline is today or later appear. P4 (expired) is not shown. | ☐ |
| FRM-03 | Read one program card carefully | It shows the item, quantity per farmer with the unit, slots left, apply-by date, eligible farm size, covered barangays (or "All barangays") and qualifying crops (or "All crops"). | ☐ |
| FRM-04 ★ | On P1, click **Apply for this program**, then confirm in the pop-up | A green message appears: "Application submitted. Its status is Pending." A new card appears under **My applications** with the status "Waiting for review". | ☐ |
| FRM-05 | Reload the dashboard | The P1 card now says "You already applied. Status: pending." and there is no apply button. | ☐ |
| FRM-06 | **Technical check.** The apply button is gone, so ask the developer to send the same application again | Red message "You have already applied to that program." The number of applications for P1 does not increase. | ☐ |
| FRM-07 | With a second farmer account, apply to P5 after the first farmer has already used its only slot | The card says "All application slots are filled." A forced attempt returns "All application slots for that program have been filled." | ☐ |
| FRM-08 | Ask the officer to approve the farmer's P1 application (test APP-07), then reload the farmer dashboard | The status badge changes to **Approved** and the **Your reference code** box appears with the code. | ☐ |
| FRM-09 | Ask the officer to record the release (test APP-11), then reload the farmer dashboard | The status badge changes to **Received**. | ☐ |
| FRM-10 | Get a second application (P2) rejected by the officer with a reason (test APP-10), then reload the farmer dashboard | The badge shows **Not approved** and the officer's reason is shown under "Note from the office". | ☐ |
| FRM-11 ★ | Open **My profile** (from the menu or the bottom bar), change the contact number and farm size, then click **Save my profile** | A green message appears: "Profile updated." The new values are still there after a refresh. | ☐ |
| FRM-12 | Edit the profile and submit a partly typed barangay | The browser refuses to send the form with "Choose a barangay from the suggestions." | ☐ |
| FRM-13 | Edit the profile, uncheck all crops, then save | Red message "Complete all profile fields and choose at least one crop from the list." | ☐ |
| FRM-14 | Ask the officer to archive P1 (test PRG-09), then reload the farmer dashboard | P1 disappears from the open programs. The existing application is still listed under **My applications**. | ☐ |
| FRM-15 | Ask the officer to restore P1 (test PRG-10), then reload the farmer dashboard | P1 comes back, still showing "You already applied" for that farmer. | ☐ |
| FRM-16 | After a rejection, try to apply to the same program again | Not possible. The dashboard keeps showing the rejected application and no apply button. This is intended: one application per farmer per program. | ☐ |
| FRM-17 | Make the browser window narrow (or open the system on a phone) and look at the farmer dashboard | A bar with four large shortcuts appears at the bottom: Home, Programs, Applications, Profile. Each one opens the right place. | ☐ |
| FRM-18 | Open **My profile**, change a value, then click **Cancel** | You return to the dashboard and nothing was saved. | ☐ |
| FRM-19 | On **My profile**, check the text under each field | Every field has a short explanation and an example, for example "How big your farm is. Example: 1.5". | ☐ |

### 4.4 Officer dashboard and farmer directory (OFC, DIR)

| ID | What to do | What should happen | Result |
| --- | --- | --- | --- |
| OFC-01 ★ | Sign in as officer, open **Dashboard** | Three counters: pending applications, registered farmers, open programs. Each matches the real data when you check the queue and the directory. | ☐ |
| OFC-02 | Scroll to **Recent applications** | The 10 most recent applications, newest first, showing farmer, program, status and a **View application** link that works. | ☐ |
| OFC-03 | Look at **Low-stock alerts** | Items whose quantity is at or below their alert level are listed (D2 qualifies, with 0 on hand). Items above their alert level are not listed. | ☐ |
| DIR-01 ★ | Open **Farmers** | Every registered farmer is listed with email, contact number, barangay, farm size, crops, and an ID verification badge. | ☐ |
| DIR-02 | Search `maria` | Only Maria Santos is returned. | ☐ |
| DIR-03 | Search by barangay (`ilagan`), by contact (`0917`) and by email (`@asms.gov.ph`) | Each search finds the matching farmers. | ☐ |
| DIR-04 | Search `zzzzzz` | "No farmers match your search." | ☐ |
| DIR-05 ★ | Click **Edit profile** on a farmer, change the name, contact, barangay, farm size and crops, then save | Green message "Farmer profile updated." The changes appear in the list straight away. | ☐ |
| DIR-06 | **Technical check.** Edit a farmer and send a made-up barangay using the browser tools | Red message asking to choose a barangay from the list. | ☐ |
| DIR-07 | Edit a farmer and uncheck all crops, then save | Red message "Complete all farmer profile fields and choose at least one crop from the list." | ☐ |

### 4.5 Stock and inventory (INV)

| ID | What to do | What should happen | Result |
| --- | --- | --- | --- |
| INV-01 ★ | Open **Inventory → Add an inventory item**: name `T Test Bags`, unit `bags`, opening `100`, alert level `10` | Green message "Stock item added." The balance shows 100. The movement history gains a **receipt** of 100 with the note "Initial stock balance" and the officer's email. | ☐ |
| INV-02 | Add another item with the same name `T Test Bags` | Red message "That item already exists." | ☐ |
| INV-03 | Add an item with opening quantity `0` | The item is created with a balance of 0 and **no** opening movement is recorded. | ☐ |
| INV-04 | Add an item with the unit field left empty | Red message "Enter valid stock item details." | ☐ |
| INV-05 | Edit **T Test Bags**: rename it `T Test Sacks`, unit `sacks`, alert level `20`, then save | Green message "Stock item updated." All three values change. | ☐ |
| INV-06 ★ | On **T Test Sacks**, record a receipt of `50` with the note `Delivery 001` | The balance becomes 150. A **receipt** movement of 50 appears with the note. | ☐ |
| INV-07 | Record a receipt of `0`, then one of `-5` | Red message "Receipt quantity must be greater than zero." each time. The balance does not change. | ☐ |
| INV-08 | Record an adjustment of `-120` with the reason `Damaged`, then confirm in the pop-up | The balance becomes 30. An **adjustment** movement of −120 appears with the reason. | ☐ |
| INV-09 | Record an adjustment of `-9999` with any reason | Red message "Item not found or adjustment would result in negative stock." The balance does not change. | ☐ |
| INV-10 | Record an adjustment of `0`, then one with the reason left empty | Red message "Enter a non-zero adjustment and a reason." both times. | ☐ |
| INV-11 | On **T Rice seed** (D2), which has 0 on hand and an alert level of 10, look at the item card | The card turns amber with a **Low stock** badge, and the item also appears in the officer dashboard's low-stock alerts. | ☐ |
| INV-12 | Open the **Stock movement history** table | Columns show the date and time, item, movement type, quantity with unit, note, and who recorded it. The newest movement is at the top. | ☐ |

### 4.6 Subsidy programs (PRG)

| ID | What to do | What should happen | Result |
| --- | --- | --- | --- |
| PRG-01 ★ | Open **Programs → Create**: name `T Program A`, item D1, quantity `2`, slots `10`, deadline 30 days ahead, no covered barangays, crops `Rice`, farm size `0`–`5` | Green message "Subsidy program created." The program appears under **All programs** marked `active`. | ☐ |
| PRG-02 | On a completely fresh system with no stock items, open **Programs** | The create form is replaced by a warning that links to **Stock Inventory**. | ☐ |
| PRG-03 | Create a program with minimum farm size `6` and maximum farm size `5` | Red message "Enter a valid program name, item, quantity, slot limit, deadline, and farm-size range." | ☐ |
| PRG-04 | Create a program with the name left empty | The browser refuses to send the form because the field is required. | ☐ |
| PRG-05 | Create a program with both covered barangays and crops left empty | The program is created. On the farmer side it shows "All barangays" and "All crops". | ☐ |
| PRG-06 | Edit a program and add two covered barangays | Both appear as tags, and both are still there after saving and reopening. | ☐ |
| PRG-07 ★ | Edit a program: change the quantity per farmer and the description, then save | Green message "Program details updated." The new values are shown. | ☐ |
| PRG-08 | On a program with 2 live applications, try to set the slots to `1` | Red message "The slot limit cannot be lower than the number of submitted applications." The slot limit does not change. | ☐ |
| PRG-09 ★ | Click **Archive program** on an active program, then confirm in the pop-up | Green message "Program archived." The badge changes to `archived`, and the program disappears from the farmer dashboard. | ☐ |
| PRG-10 | Click **Restore program** on the archived program and confirm | Green message "Program restored." The badge returns to `active` and the farmer sees it again, provided the deadline has not passed. | ☐ |
| PRG-11 | Create a program with yesterday's date as the deadline | The form accepts it, but the program never appears on the farmer dashboard. This is how the system currently behaves — note it, but it is not a crash. | ☐ |

### 4.7 Applications, decisions and releases (APP)

Requires: D1, P1, P2, P3, and at least one submitted application.

| ID | What to do | What should happen | Result |
| --- | --- | --- | --- |
| APP-01 ★ | Open **Applications** | The queue lists applications with farmer, barangay, program, date, status and a **Review** link. Pending ones are listed first. | ☐ |
| APP-02 | Use the status filter for `Approved`, then `Rejected`, then `Released`, then `All statuses` | Each time, the table shows only that status. | ☐ |
| APP-03 ★ | Open a pending application that meets every rule (P1 with the practice farmer) | The page shows the farmer's contact, barangay, farm size, crops and application date, plus the stock available. All three items in the eligibility checklist are green. | ☐ |
| APP-04 | Open an application to P3, which covers a different barangay | "Barangay covered" is red. The other two checks follow the farmer's data. | ☐ |
| APP-05 | Open an application to P2, which only accepts Corn, for a farmer who grows Rice and Corn | "Crop qualifies" is green, because the farmer grows corn. To see a red crop check, use a farmer whose crops are Rice only. | ☐ |
| APP-06 | Open an application where the farm size falls outside the program's range | "Farm size in range" is red. | ☐ |
| APP-07 ★ | On a pending application, type a note, click **Approve and issue reference**, then confirm in the pop-up | Green message containing a code such as `ASMS-1A2B3C4D5E`. The status becomes `approved` and the code is shown in the **Allocation reference** panel. | ☐ |
| APP-08 | **Technical check.** After approving, ask the developer to send the approval again | Red message "This application has already been reviewed." No second code is issued. | ☐ |
| APP-09 ★ | On another pending application, click **Reject application** with the note left empty and confirm in the pop-up | Red message "Provide a decision and a reason when rejecting an application." | ☐ |
| APP-10 | Reject that application with the reason `Documents incomplete` and confirm | Green message "Application rejected. The farmer can see your reason." The status becomes `rejected` and the farmer sees the reason on their dashboard. | ☐ |
| APP-11 ★ | On an approved application, type the exact reference code, tick the identity box, click **Confirm release and deduct stock**, then confirm in the pop-up | Green message "Items recorded as released." The status becomes `released`. | ☐ |
| APP-12 | On another approved application, type a wrong reference code and confirm the pop-up | Red message "Only an approved application with the matching reference code can be released." The status does not change. | ☐ |
| APP-13 | On an approved application, tick the identity box but leave the code empty, then confirm the pop-up | Red message "Confirm the farmer's identity in person and enter the reference code." | ☐ |
| APP-14 | On an approved application, type the correct code but leave the identity box unticked, then confirm the pop-up | The pop-up appears first. After confirming, the browser refuses to send the form and points at the required checkbox. | ☐ |
| APP-15 | **Technical check.** On a pending (not approved) application, ask the developer to send the release request directly | Red message "Only an approved application with the matching reference code can be released." | ☐ |
| APP-16 ★ | Note the stock balance, then release an application for 2 bags | The balance drops by exactly 2. A **release** movement of −2 is recorded, with the reference code in the note. | ☐ |
| APP-17 | **Technical check.** Ask the developer to send the release for the same application a second time | The second attempt is refused. The stock is deducted only once. | ☐ |
| APP-18 | Make an item's balance lower than the program's quantity per farmer, then try to release | Red message "There is not enough stock to release this allocation." No movement is recorded and the status does not change. | ☐ |
| APP-19 | Create a second program that uses the **same item D1**, have the farmer apply, approve it and release it. Then open the second application's page before approving | A warning says this farmer has already received this item through another program. | ☐ |

### 4.8 Distribution reports (REP)

| ID | What to do | What should happen | Result |
| --- | --- | --- | --- |
| REP-01 ★ | Open **Reports** | The page shows summary cards, a stock position table, an application status overview, a farmer distribution log, released totals by program and barangay, and released totals by crop type. Released totals count released applications only; the log shows every status. | ☐ |
| REP-02 ★ | Choose a barangay under **Barangay**, then click **Apply filter** | Every section narrows to that barangay; the print header lists the selected barangay. | ☐ |
| REP-03 | Click **Clear** | The full report comes back. | ☐ |
| REP-04 | Compare a row's **Farmers served** and **Quantity released** with the applications you actually released | The numbers match exactly, and the quantity shows its unit. | ☐ |
| REP-05 | Look at **Released totals by crop type** | One row per crop grown by the served farmers, with quantity and farmer count. “Corn” and “corn” are grouped as one crop. | ☐ |
| REP-06 ★ | Click **Print / save as PDF** | The print preview hides the menu, the filter and the buttons, and shows a report heading with the barangay, the date and the time. | ☐ |
| REP-07 | Release one more application, then reload the report | The totals go up without any extra step. | ☐ |
| REP-08 ★ | Open **Inventory**, then click **Open the printable inventory report** | The report shows stock balances (item, unit, on hand, alert level, status) and the movement history with date, quantity, note and who recorded it. | ☐ |
| REP-09 | Choose one item in the **Item** filter and apply | The balances and movements only show that item. | ☐ |
| REP-10 | Enter a **From date** and a **To date** around your test release, then apply | Only movements inside that date range are listed. Clearing the dates brings everything back. | ☐ |
| REP-11 ★ | Click **Print / save as PDF** on the inventory report | The print preview hides the filters and buttons, and shows the report heading, the filter summary and the generation date and time. | ☐ |
| REP-12 | Send a made-up date, for example `notadate`, in the address bar of the inventory report | The system returns to the report with a red message "Enter a valid date in both date fields." | ☐ |
| REP-13 ★ | Open **Reports** and read the **Farmer distribution log** | Each released farmer appears by name with barangay, program, item, quantity, reference code, applied date, released date, and the officer who recorded the release. | ☐ |
| REP-14 ★ | Apply a status filter of **Pending review**, then **Awaiting release**, then **Rejected** | The farmer log shows only that status. The summary cards and stock position stay visible, because they summarize the whole selected scope. | ☐ |
| REP-15 | Filter by one program or one subsidy item | The log, stock position, status overview, and released totals all narrow to that program or item. | ☐ |
| REP-16 | Enter a **From date** and **To date** around a test release | Released rows use the release date; pending, approved, and rejected rows use the application date. Clearing the dates brings everything back. | ☐ |
| REP-17 | Compare **On hand** in the stock position with **Inventory** | The on-hand quantities match. Released, awaiting release, and pending columns use the same unit as the item. | ☐ |

### 4.9 Access and security (SEC)

| ID | What to do | What should happen | Result |
| --- | --- | --- | --- |
| SEC-01 ★ | Signed in as the farmer, type `/officer/dashboard` in the address bar | You are sent back to the farmer dashboard. No officer information is shown. | ☐ |
| SEC-02 | Signed in as the farmer, try `/officer/reports` and `/officer/inventory` | You are sent back to the farmer dashboard each time. | ☐ |
| SEC-03 ★ | Signed in as the officer, type `/farmer/dashboard` in the address bar | You are sent to the officer dashboard. | ☐ |
| SEC-04 | Signed out, try `/officer/applications` and `/farmer/dashboard` | The officer page sends you to `/officer/auth/login`; the farmer page sends you to `/farmer/auth/login`. | ☐ |
| SEC-05 | **Technical check.** Every form carries a hidden security code so another website cannot submit it for you. Press F12, delete the hidden field named `_csrf`, then submit the form | The page says "This form expired. Return to the page and try again." Nothing is saved. | ☐ |
| SEC-06 | Sign out, then press the browser Back button to reach a page you had open | The page is not usable, and refreshing sends you to sign-in. | ☐ |
| SEC-07 | Register a farmer whose name is `<script>alert('x')</script>`, then find them in the officer directory | The name is shown as plain text. No pop-up appears. | ☐ |
| SEC-08 | Reject an application with the note `<b>test</b>`, then look at it on the farmer dashboard | The note is shown as plain text, not as bold formatting. | ☐ |
| SEC-09 | Open a page address that does not exist, for example `/officer/does-not-exist` | A friendly "Page not found" page appears. No technical error details are shown. | ☐ |
| SEC-10 | Open `/api/health` | The page reports that the system is running and the database is connected. No passwords or private details are shown. | ☐ |
| SEC-11 | Open `/api/barangays` | A long list of barangay names appears. No farmer names, emails or other private data are included. | ☐ |

### 4.10 The whole story, end to end (E2E)

Run these last. They exercise everything together.

| ID | What to do | What should happen | Result |
| --- | --- | --- | --- |
| E2E-01 ★ | **Full happy path:** officer adds D1 → creates P1 → a new farmer registers with an ID → officer approves the ID under **Verifications** → farmer applies → officer approves and receives a code → officer releases using that code → officer opens **Reports** | Every step shows its success message. The farmer cannot apply until the ID is approved. Stock drops by the program quantity. Reports show exactly one released farmer by name for that program and barangay, the released quantity, and the remaining on-hand balance. The farmer's dashboard shows `released` with the reference code. | ☐ |
| E2E-02 ★ | **Rejection path:** farmer applies → officer rejects with a reason → farmer checks the dashboard → officer opens **Reports** | The farmer sees `rejected` with the reason. Stock is unchanged. The rejected application appears in the farmer log and status overview but not in the released totals, and it does not use up a slot. | ☐ |
| E2E-03 | **Slot limit:** create a program with 1 slot → farmer A applies → farmer B applies | Farmer A succeeds. Farmer B sees "All application slots are filled." and cannot apply. | ☐ |
| E2E-04 | **Same farmer, same item:** two different programs use item D1 → the same farmer applies to both → the officer approves and releases both | Both releases succeed. The second review page shows the previous-release warning. Two separate release movements appear in inventory. | ☐ |
| E2E-05 | **Checking the paper trail:** after E2E-01, open Inventory and Reports | Inventory shows the receipt and the release, with the officer's email and the time. The report totals equal the released quantities. Both pages agree. | ☐ |

### 4.11 Messages, pop-ups and keyboard use (UI)

| ID | What to do | What should happen | Result |
| --- | --- | --- | --- |
| UI-01 | Save a change on **My profile** | A green "Profile updated." message slides in at the top right and disappears on its own after a few seconds. | ☐ |
| UI-02 | Submit an invalid value, for example uncheck all crops and save | A red pop-up titled "Please check this" explains the problem. Pressing **OK** closes it and your entries are still in the form. | ☐ |
| UI-03 | Click **Archive program**, then press **Cancel** in the pop-up | Nothing changes. The program is still active and still visible to farmers. | ☐ |
| UI-04 | Sign in using only the keyboard: press Tab to reach the fields and buttons, type, and press Enter to submit | You can reach every field and button. A yellow outline shows where you are, and Enter submits the form. | ☐ |
| UI-05 | Open any confirmation pop-up, then press the Escape key | The pop-up closes and nothing is saved, the same as pressing Cancel. | ☐ |
| UI-06 | Click a button twice very quickly, for example **Save my profile** | Only one request is sent. The button fades while working instead of submitting twice. | ☐ |

### 4.12 User roles (USR)

Use a throwaway farmer account for the role changes, so the practice accounts keep their roles.

| ID | What to do | What should happen | Result |
| --- | --- | --- | --- |
| USR-01 ★ | Signed in as officer, open **Users** | Every account is listed with email, role, farmer profile and created date. Your own row is marked **You** and has no role form. | ☐ |
| USR-02 ★ | On a farmer account, choose **Officer** and click **Save role**, then confirm | Green message that the role was updated. The row now shows **Officer**, and that person lands on the officer dashboard after signing in again. | ☐ |
| USR-03 | Change that same account back to **Farmer** | Green message. The row shows **Farmer**, and the person lands on the farmer dashboard after signing in again. | ☐ |
| USR-04 | Try to change your own role, using the browser tools to send the form | Red message "You cannot change your own role." Nothing changes. | ☐ |
| USR-05 | On an officer account that has **No farmer profile**, choose **Farmer** and save | Red message "This account has no farmer profile, so it cannot become a farmer. Ask the person to register as a farmer first." | ☐ |
| USR-06 | Promote a farmer, then open **Farmers**. Demote them again and reopen **Farmers** | While promoted, the account is not in the Farmer Directory or the dashboard's farmer count. After demotion it appears again. | ☐ |
| USR-07 | Click **Save role**, then press **Cancel** in the pop-up | Nothing changes and no message appears. | ☐ |
| USR-08 | Sign in as the account whose role you changed (in a private window) | That person was signed out and must sign in again. After signing in they see the dashboard for their new role. | ☐ |

---

## 5. Known limitations — do not report these as bugs

These are deliberate scope decisions. Check that they behave as described, but do not file
them as defects.

| Limitation | What you will see |
| --- | --- |
| OCR is only a hint | OCR reads text from image IDs and flags whether the entered number appears. It never approves or rejects an account; the officer decides. PDF uploads skip OCR. |
| One ID number, one account | The same ID number cannot be registered twice. A rejected farmer can re-upload a new ID on the same account. |
| No account deletion | An account cannot be deleted. It can only be given a different role, and its records stay. |
| No text or email notifications | Status changes are only visible by opening the dashboard. |
| No offline use | Without internet there is no data, because the database is in the cloud. |
| No money is handled | Release is physical. The reference code is a claim stub, not a payment. |
| No map or GPS | The barangay is a name chosen from a fixed list. |
| Eligibility is advice only | The checklist does not block approval or rejection. The officer decides. |
| One application per farmer per program | After a rejection, the same farmer cannot apply to that program again. |
| Programs accept past deadlines | The create form does not refuse a past date. The program simply never appears to farmers. |
| Batanes is not in the barangay list | Only Cagayan, Isabela, Nueva Vizcaya and Quirino are offered — 2,282 barangays. |
| Nothing can be deleted | Inventory items and programs are archived or adjusted, never removed. |
| Distribution totals count released items only | Pending, approved, and rejected requests are shown in the farmer log and status overview, but they are left out of the released totals on purpose. |

---

## 6. Defense-day quick check (10 minutes)

Run this on the morning of the presentation. If every line passes, the demo is safe.

| # | Check | Pass |
| --- | --- | --- |
| 1 | `pnpm run dev` starts, and `http://localhost:3000` shows the home page with the logo and the full system name | ☐ |
| 2 | `officer.demo@asms.gov.ph` signs in and reaches the officer dashboard | ☐ |
| 3 | `farmer.demo@asms.gov.ph` signs in in a private window and shows "Welcome, Maria Santos" | ☐ |
| 4 | Typing `ilagan` in a barangay field shows suggestions | ☐ |
| 5 | At least one stock item exists, with stock above zero | ☐ |
| 6 | At least one open program is visible on the farmer dashboard | ☐ |
| 7 | A test application can be submitted, approved (a code is issued) and released | ☐ |
| 8 | The inventory balance has gone down by the released quantity | ☐ |
| 9 | Reports show the released application, and the print preview looks correct | ☐ |
| 10 | Test data is archived or cleared so the live demo starts clean | ☐ |

If step 7 fails because an old program has used up its slots, create a fresh program with a
large slot count. Do not debug live in front of the panel.

---

## 7. How to report a problem

Write it up like this (a spreadsheet or shared document is fine).

```
Title:        Short and specific — "Release button accepts a wrong reference code"
Test number:  APP-12
Severity:     Critical / High / Medium / Low
Role:         Farmer / Officer
Where:        http://localhost:3000, browser name and version, date
Before you start:  Program P1 with one approved application, stock 100
Steps:        1. ...
              2. ...
What should happen:  ...
What actually happened:  ...
Evidence:     screenshot or recording file name
```

How to choose a severity:

| Severity | Meaning |
| --- | --- |
| **Critical** | A main flow is blocked — you cannot register, apply, approve, release or report. The demo cannot continue. |
| **High** | Wrong information is saved or shown, such as a wrong stock balance, status or total. |
| **Medium** | The flow works but is confusing, or a warning message is missing. |
| **Low** | Cosmetic: spacing, wording, alignment. |

---

## 8. Sign-off

| Section | Tester | Date | Passed | Failed | Notes |
| --- | --- | --- | --- | --- | --- |
| 4.1 Barangay suggestions | | | | | |
| 4.2 Accounts and sign-in | | | | | |
| 4.3 Farmer flows | | | | | |
| 4.4 Officer dashboard and directory | | | | | |
| 4.5 Stock and inventory | | | | | |
| 4.6 Subsidy programs | | | | | |
| 4.7 Applications and releases | | | | | |
| 4.8 Reports | | | | | |
| 4.9 Access and security | | | | | |
| 4.10 End to end | | | | | |
| 4.11 Messages, pop-ups and keyboard use | | | | | |
| 4.12 User roles | | | | | |

All tests marked `★` must pass before the defense.

---

## Appendix A — Starting over (give this page to the developer)

This clears all stock, all programs, all applications and their history, and every farmer
account except the practice farmer. It cannot be undone. It is safe only on a practice
database, never on the live one.

For the developer, run these statements in this order:

```sql
TRUNCATE stock_movements, subsidy_applications, subsidy_programs, stock_items CASCADE;

DELETE FROM accounts
WHERE role = 'farmer' AND email <> 'farmer.demo@asms.gov.ph';
```

The order matters: applications point at farmer records, so applications must be cleared
before the farmer accounts are removed.

Afterwards, run `pnpm run seed:demo` to restore the practice accounts, then recreate the test
data from section 3.

If you only need the practice accounts back, `pnpm run seed:demo` on its own is enough. It
resets their passwords and the practice farmer's details, and leaves everything else alone.
