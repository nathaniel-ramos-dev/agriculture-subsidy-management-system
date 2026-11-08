# Agriculture Subsidy Management System — Presenter's Guide

This guide is for anyone who will explain or demonstrate the system. It assumes you are
not a programmer. Read Part 1 once to understand the system, then use Part 3 as your
script on the day of the presentation.

---

## Part 1 — What the system is

### The problem it solves

Agricultural subsidies in many municipalities are still handled on paper. A farmer
writes a request, an officer files it, and another office hands out the goods. Along the
way, records get duplicated, lost, or never updated. Nobody can say with confidence how
many bags of fertilizer were released in a given barangay last month.

The Agriculture Subsidy Management System replaces that paper trail with one shared
record. Every farmer, program, application, and release is stored in one place, and
everyone sees the same information.

### The two kinds of users

| User | What they can do |
| --- | --- |
| **Farmer** | Create an account, keep a farm profile, browse open programs, apply for one, and track the application until the goods are released. |
| **Agriculture Officer** | Maintain the farmer directory, create and manage subsidy programs, keep stock records, approve or reject applications, record physical releases, and print distribution reports. |

There is no separate "admin" account. The officer account is the administrative role.

### The system in one sentence

A farmer applies for a subsidy program online; an officer reviews the request, approves
it, and records the physical hand-over, and the system keeps stock and reports in step
automatically.

---

## Part 2 — Concepts explained in plain words

You do not need to memorise these, but you should be able to explain them if a panel
member asks.

### Website, server, and database

Think of a large office:

- The **browser page** is the **front counter**. It only shows information and takes
  your input.
- The **server** is the **records clerk**. It checks who you are, decides what you are
  allowed to see, and fetches the right folder.
- The **database** is the **records room**. It stores the actual data and is never left
  unlocked for visitors.

A farmer's browser never talks to the database directly. It only talks to the server.
That is why database passwords are safe: they live with the records clerk, not at the
front counter. In this project the records room is **Neon PostgreSQL**, a cloud-hosted
database, so the data survives even if the laptop is turned off.

### Account, role, and session

- An **account** is one person's login: an email address and a password.
- A **role** decides what that account may do. This system has two roles: `farmer` and
  `officer`. A farmer who types an officer page's address is simply sent back to their
  own dashboard.
- A **session** is the server remembering you between page loads. After you sign in, the
  browser keeps a small note called a cookie, and the server keeps the matching record.
  Signing out destroys it.

### Password hashing

Passwords are never saved as readable text. They are converted into a scrambled value
called a **hash**. When you sign in, the system scrambles what you typed and compares
the two scrambled values. Even someone reading the database cannot see the original
password.

### Barangay and PSGC

A **barangay** is the smallest local government unit in the Philippines. Every barangay
has a **PSGC code** — a standard government identification number. The system ships with
the **2,282 barangays of mainland Cagayan Valley**: Cagayan, Isabela, Nueva Vizcaya, and
Quirino. Batanes is deliberately left out so the list matches the provinces this office
serves.

Barangays are chosen with a **type-ahead field**, not typed freely and not picked from a
long scroll. The user types a few letters, for example `ilagan centro`, and the matching
barangays appear in a short list; they pick one. This prevents two problems: misspelled
names, and two different barangays that share the same name. Each entry is stored in
full, for example `Centro Poblacion, City of Ilagan, Isabela`, so there is no confusion.
If the text does not match a real barangay, the form refuses to submit.

### Subsidy program

A **program** is an offer. It says: "This item, this much per farmer, for this many
farmers, in these barangays, for these crops, until this date."

| Field | Meaning |
| --- | --- |
| Subsidy item | Which stock item is being given out (for example, urea fertilizer in bags). |
| Quantity per farmer | How much one farmer receives. |
| Slot limit | How many farmers can be served by this program. |
| Deadline | The last day farmers may apply. |
| Covered barangays | Which barangays may join. Leaving it blank means all barangays. |
| Eligible crops | Which crops qualify. Leaving it blank means all crops. |
| Farm size range | The smallest and largest farm, in hectares, that qualifies. |

### Eligibility

When an officer opens an application, the system runs three simple comparisons and shows
a checklist:

1. **Barangay covered** — is the farmer's barangay in the program's list (or is the list
   empty)?
2. **Crop qualifies** — does the farmer grow at least one of the program's eligible crops?
3. **Farm size in range** — is the farm within the minimum and maximum hectares?

Important for the presentation: the checklist **advises** the officer, it does not
decide. The officer still approves or rejects. This is deliberate — real cases have
exceptions that a formula should not overrule.

### Application status

An application moves through fixed stages:

```
pending  →  approved  →  released
     ↘  rejected
```

- **Pending** — submitted, waiting for the officer.
- **Approved** — accepted; the system generates a reference code.
- **Released** — the goods were physically handed over and stock was deducted.
- **Rejected** — not accepted; the reason is shown to the farmer.

### Reference code (the voucher)

When an officer approves an application, the system issues a code in the form
`ASMS-XXXXXXXXXX`. That code is the **voucher**. The farmer presents it, the officer
checks the identity in person, and the release is recorded against that code. One code,
one hand-over.

### Inventory and stock movements

The **inventory** page is the stockroom ledger. Every change is recorded as a
**movement**:

- **Receipt** — new stock arrived (adds).
- **Adjustment** — a correction, for example damaged bags (adds or subtracts).
- **Release** — goods given to a farmer (subtracts).

Because every change is written down with a date, quantity, note, and the officer who
did it, the stock balance can always be explained. This is called an **audit trail**.
Balances are never edited directly; you record a movement instead.

### Duplicate prevention

Two rules protect the stock:

1. One farmer can apply only once to the same program. The system enforces this at the
   database level, so even a double-click cannot create two applications.
2. When releasing, if the farmer has already received the same item through a different
   program, the review page shows a warning before the officer decides.

### Snapshot (why applications keep their own copy)

When a farmer applies, the system copies the program's rules onto the application.
This is a **snapshot**. If an officer later edits the program, applications that were
already submitted are still judged by the rules that existed when they applied. That is
fairer and leaves a clean record for audits.

### Report

The **reports** page adds up released applications only, because pending or rejected
requests were never handed out. It also shows a farmer-level log — names, barangay,
program, item, quantity, status, reference code, and dates — plus the current stock
position and a status overview. You can filter by barangay, program, item, status, and
date, and the **Print / save as PDF** button produces a clean printable copy with the
header, filters, and generation date — useful for your defence documentation.

### What the system deliberately does not do

Say this early and confidently. Limitations are normal in a capstone project.

- No GPS or map plotting of farmland.
- No warehouse robotics or scanner hardware.
- No bank cards, cash transfers, or payment gateways — release is physical.
- No SMS or email notifications.
- No offline mode; it needs an internet connection.
- The eligibility checklist is a guide, not an automatic approval engine.
- OCR on uploaded IDs is a hint, not an automatic identity check; an officer still reviews the document.

---

## Part 3 — Presentation flow

### Before you start (15 minutes of preparation)

Do these in order. Forgetting the inventory item is the most common reason a demo stalls.

1. **Start the system.** In the project folder, type `pnpm run dev` in a terminal and press
   Enter, then open `http://localhost:3000`. You should see the green home page.
2. **Check the internet.** The database is in the cloud. Test one page load before you
   present — not during.
3. **Create the demo accounts.** Run this once:

   ```bash
   pnpm run seed:demo
   ```

   It creates one officer and one farmer, and prints their passwords. Running it again
   resets the passwords to the same values, so you can recover if one is changed.

   | Role | Email | Password |
   | --- | --- | --- |
   | Officer | `officer.demo@asms.gov.ph` | `OfficerDemo2026` |
   | Farmer | `farmer.demo@asms.gov.ph` | `FarmerDemo2026` |

   The farmer is **Maria Santos** — barangay `Centro Poblacion, City of Ilagan, Isabela`,
   2.5 hectares, crops Rice and Corn. Sign in once with each account before the audience
   arrives to confirm they work.
4. **Create one inventory item.** A program cannot be created without stock. Go to
   **Inventory → Add an inventory item**, for example:
   - Item name: `Urea fertilizer`
   - Unit: `bags`
   - Opening stock quantity: `500`
   - Low-stock alert threshold: `50`
5. **Use two browsers.** The farmer and the officer are two different accounts, and one
   browser can only hold one session at a time. Keep the officer in a **normal window**
   and the farmer in a **private/incognito window** (or use two different browsers). If
   you sign in as one in the same window, the other gets signed out.
6. **Know your numbers.** Write the two emails and passwords on a card next to you.

Recommended extra: create one full example (a program with one application that is
already released) so the reports page is not empty on the first slide, then delete it
only if you want a clean slate.

### Where to start the demo

**Start on the home page (`/`), not on the login page.** The home page is the only screen
that explains the system to a stranger in one glance. Use it to set context, then move
into the actual work.

Follow this order. It matches how the real process works, so the story tells itself:

```
Home page  →  Farmer registers  →  Officer creates a program
           →  Farmer applies     →  Officer reviews and approves
           →  Officer releases   →  Reports
```

### Timed run sheet (about 12 minutes)

#### 1. Opening — home page (1 minute)

**Show:** the landing page.

**Say:** "This is the Agriculture Subsidy Management System. Today a farmer has to go to
the municipal office, fill out forms, and come back to ask about the status. With this
system, the farmer applies online, and the officer works from one shared record. Both
sides always see the same information."

Point at the four cards on the page as a preview of what you will demonstrate: browsing
programs, applying, tracking the status, and keeping the farm profile current.

#### 2. Farmer registration (2 minutes)

**Do:** switch to the farmer window → **Farmer registration** → fill the form, choose
the crops, upload a sample valid ID, and submit.

**Shortcut:** if time is tight, skip registration and sign in as
`farmer.demo@asms.gov.ph` instead. Everything after this point works the same, and the
prepared farmer already has a complete profile.

**Deliberately point out three things:**

- The **Barangay** field is a type-ahead search over the official barangay list. Type a
  few letters, for example `ilagan`, and only the matching barangays appear — no
  scrolling through a long list. "We do not let people enter any barangay they like,
  because misspellings break reports and eligibility matching."
- Crops are **checkboxes from a predefined catalog**, not free text, so reports and
  eligibility matching use the same crop names.
- The **ID upload** is required. The account is created as pending verification, and the
  farmer cannot apply until an officer approves the ID. Point out that the ID number is
  hashed so the same ID cannot create a second account.
- The password needs at least 10 characters.

After submitting, open **Verifications** as the officer, show the uploaded ID and the OCR
hint, and approve it so the rest of the demo can continue.

**Say:** "The farm profile is the core record. Farm size and crops are what the program
requirements are checked against later."

#### 3. Officer dashboard (1 minute)

**Do:** switch to the officer window → **Dashboard**.

**Say:** "This is the officer's daily working view. Pending applications, registered
farmers, open programs, the latest submissions, and low-stock alerts — all on one
screen, updated from the same database the farmer just wrote to."

This is a good moment to show that the farmer you just registered is now visible under
**Farmers**.

#### 4. Create a subsidy program (2 minutes)

**Do:** **Programs → Create a subsidy program.** Fill in:

- Name: `Rice Assistance Program 2026`
- Description: `Fertilizer support for rice farmers`
- Subsidy item: pick the item you prepared in inventory
- Quantity per farmer: `2`
- Slots: `50`
- Deadline: a date in the future
- Covered barangays: type a barangay name, then pick it from the suggestion list. Add
  one or two, including your farmer's barangay. Each pick becomes a removable tag.
- Eligible crops: `Rice`
- Farm size: `0` to `5`

**Say:** "This single form replaces the printed memorandum that usually announces a
program. The rules are stored once, and every application is checked against them."

Mention the design choice: leaving covered barangays blank means "all barangays", which
is useful for province-wide programs.

#### 5. Farmer applies (2 minutes)

**Do:** back to the farmer window → refresh **My dashboard** → the new program appears
as a card with slots left, deadline, eligible farm size, and covered barangays →
**Apply for this program** → a confirmation pop-up appears → press **Yes, apply now**.

**Say:** "Notice the farmer did not retype anything. The saved profile is reused, so
applying is one click. That is the main convenience of the system."

Point out that the system always asks before doing something important. The same
confirmation pop-up appears before an officer approves, rejects or releases a request.

Optionally show that applying twice is blocked: "You already applied."

**Optional (30 seconds):** open **My profile** to show that farm details live on their own
page instead of being mixed with the program list. On a phone, four large shortcuts —
Home, Programs, Applications, Profile — sit in a bar at the bottom of the screen, so a
farmer never has to hunt through a menu.

#### 6. Officer reviews and approves (2 minutes)

**Do:** officer window → **Applications** → open the new application.

**Point out:**

- The **eligibility checklist**: barangay covered, crop qualifies, farm size in range.
  All three should be green.
- The officer can still add a note and make the final call.

**Do:** click **Approve and issue reference**, then confirm in the pop-up. Show the
generated reference code, for example `ASMS-7F3A9C21D4`.

**Say:** "Approval produces a single-use voucher code. The farmer can see this code on
their own dashboard. Nothing has left the stockroom yet."

If time allows, show the farmer's dashboard updating to **approved** with the code.

#### 7. Record the physical release (1.5 minutes)

**Do:** on the same application page → **Record physical release** → type the reference
code → tick "I confirmed the farmer's identity in person" → **Confirm release and deduct
stock** → confirm in the pop-up.

**Say:** "This is the step that connects the screen to the real world. The officer must
type the exact code and confirm the person is in front of them. Only then does the system
subtract the stock and write a movement record. If the stock is insufficient, it refuses."

Then open **Inventory** briefly and show the balance dropped and the movement listed with
the officer's email and the time.

#### 8. Reports (1 minute)

**Do:** **Reports** → filter by the barangay you used → point at the farmer log entry
for the farmer you just served, the stock position, the totals by program and barangay,
and the totals by crop → click **Print / save as PDF**.

**Say:** "This is the report that used to take a whole afternoon to compute by hand. It
names the farmers who received items, shows the quantity released and what is left in
stock, and keeps pending, approved, and rejected cases visible for follow-up. Released
totals only count goods that actually left the warehouse."

#### 9. Closing (1 minute)

**Say:** "To summarise: one shared record, role-based access, type-ahead barangays backed
by official PSGC data, a voucher code for every release, an audit trail for every stock
change, and reports generated on demand. The scope is deliberately narrow — no GPS
mapping, no payments, no SMS — because the goal was to replace the paper process reliably,
not to build everything at once."

---

## Part 4 — System map (useful if someone asks "what else can it do?")

| Page | Address | Who sees it | Purpose |
| --- | --- | --- | --- |
| Home | `/` | Everyone | Introduction and entry points. |
| Register | `/farmer/auth/register` | Everyone | Create a farmer account with a farm profile. |
| Sign in | `/login` | Everyone | Choose the farmer or officer portal. |
| Farmer sign in | `/farmer/auth/login` | Everyone | Sign in to a farmer account. |
| Officer sign in | `/officer/auth/login` | Everyone | Sign in to an agriculture officer account. |
| Officer register | `/officer/auth/register` | Everyone | Create an officer account. |
| Farmer dashboard | `/farmer/dashboard` | Farmer | Open programs, apply, and track applications. |
| Farmer profile | `/farmer/profile` | Farmer | View and update name, contact, barangay, farm size, and crops. |
| Account security | `/account/security` | Signed-in users | Change email or password. |
| Officer dashboard | `/officer/dashboard` | Officer | Counts, recent applications, low-stock alerts. |
| Farmer directory | `/officer/farmers` | Officer | Search and correct farmer records, including verification status. |
| Verifications | `/officer/verifications` | Officer | Review uploaded IDs, OCR hints, and approve or reject farmer accounts. |
| Programs | `/officer/programs` | Officer | Create, edit, archive, and restore programs. |
| Applications | `/officer/applications` | Officer | Queue and per-application review. |
| Inventory | `/officer/inventory` | Officer | Items, balances, receipts, adjustments, movement history. |
| Inventory report | `/officer/inventory/report` | Officer | Printable stock balances and movement history. |
| User accounts | `/officer/users` | Officer | Change a person's role between farmer and officer. |
| Reports | `/officer/reports` | Officer | Farmer-level distribution log, stock position, status overview, and released totals by barangay and crop; printable. |

---

## Part 5 — Questions a panel is likely to ask

**"Where is the data stored?"**
In a cloud database (Neon PostgreSQL). Only the server knows the database password, so the
browser never touches the database directly.

**"What stops a farmer from applying twice?"**
The database itself refuses a second application for the same farmer and program.

**"What stops someone from opening an officer page?"**
Every officer page checks the signed-in role on the server before doing anything. Typing
the address does not help.

**"How are passwords protected?"**
They are stored as one-way hashes, never as readable text.

**"How do you know the barangay list is complete?"**
It is a fixed dataset of 2,282 official PSGC barangays for mainland Cagayan Valley —
Cagayan, Isabela, Nueva Vizcaya, and Quirino. It is loaded into the database at startup.

**"Can the officer override the eligibility check?"**
Yes, and that is intentional. The checklist is decision support. Real cases have
exceptions, so a human remains responsible for the decision.

**"What happens if two officers act at the same time?"**
While an officer approves or releases an application, the system locks that record until the
action is finished. Two people working at the same time cannot hand out the same stock twice.

**"Does it work on a phone?"**
The layout adjusts to smaller screens. The officer's tables are wide, so it is best used
on a laptop or tablet.

**"What would you add next?"**
SMS or email notifications, a farmer-facing printable voucher, program-level budget
tracking, and stronger automated identity checks beyond the current OCR hint.

---

## Part 6 — If something goes wrong during the demo

| Symptom | Likely cause | What to do |
| --- | --- | --- |
| Page loads but looks unstyled | The system or its styling stopped loading | Reload once. If it persists, restart the system: press Ctrl+C in the terminal, then run `pnpm run dev` again. |
| "This form expired" | The page was left open too long, or the session restarted | Reload the page and submit again. |
| Program list is empty for the farmer | Program deadline already passed, or the program was archived | Edit the deadline in **Programs**; only active, unexpired programs are listed. |
| Cannot create a program | No inventory item exists yet | Add a stock item in **Inventory** first. |
| Release is refused | Reference code typo, or stock is insufficient | Copy the code from the application page; check the balance in **Inventory**. |
| Signed out unexpectedly | A second account was signed in using the same browser window | Use a separate private window for the second role. |
| Report shows nothing | The application is not released yet, or the barangay filter is too narrow | Clear the filter; confirm the release was recorded. |

---

## Quick reference card

Print or write this on a small card.

```
Start:      pnpm run dev   →  http://localhost:3000
Seed:       pnpm run seed:demo   (creates / resets the demo accounts)
Officer:    officer.demo@asms.gov.ph  /  OfficerDemo2026
Farmer:     farmer.demo@asms.gov.ph   /  FarmerDemo2026
Windows:    officer = normal, farmer = private/incognito

Order:      Home → Farmer registers → Officer creates program
            → Farmer applies → Officer approves → Officer releases → Reports

Golden rule: Inventory first, then Programs, then Applications.
```
