# PROJECT ARCHITECTURE CONTEXT: Agriculture Subsidy Management System

## 1. PROJECT IDENTITY & OBJECTIVES
*   **System Title:** Agriculture Subsidy Management System (MVP)
*   **Target Domain:** Public Sector Agricultural Logistics & E-Governance
*   **General Objective:** Design and develop a web-based management system to replace manual, paper-based distribution processes, reducing administrative friction and preventing duplicate allocations.
*   **Specific Objectives:**
    1. Authenticate users securely via role-based dashboards (Farmers vs. Agriculture Officers).
    2. Maintain a digital farmer registration directory tracking field parameters (barangay, farm size, crops) and verify farmer identity through a government-issued ID.
    3. Monitor and trace subsidy requests dynamically from submission to fulfillment center release.
    4. Compile real-time resource distribution summary matrices directly from cloud-hosted database layers.

## 2. CHOSEN TECHNICAL STACK
*   **Frontend UI:** Vanilla HTML5, CSS3, Client-Side JavaScript (Direct API queries, asynchronous event loops, structural rendering).
*   **Backend Bridge:** Express.js Node Router (receives API requests from the frontend, handles login sessions and role checks, and is the only layer that talks to the database).
*   **Database Engine:** Neon Serverless PostgreSQL (cloud-hosted PostgreSQL; connection credentials stay on the Express server, never in browser code).
*   **Stack Summary:** Vanilla HTML/CSS/JS (Frontend UI) + Express.js Node Router (Backend Bridge) + Neon Serverless PostgreSQL (Database Engine)
*   **Development Platform:** Linux terminal workspace driven by OpenCode CLI using the OpenCode Zen prepaid credit pool (powered by Claude 3.5 Sonnet).

## 3. TEAM ROLES & DEVELOPMENT PIPELINE
*   **Arnold Plado (Project Leader / Quality Assurance):** Coordinates milestones, manages school documentation timelines, and conducts interface feature testing.
*   **Joycerine Aguinaldo (Project Manager / Technical Writer):** Oversees core conceptual ideation, structures specification drafts, manages panel defense presentations, and controls user workflows.
*   **Nathaniel Ramos (Lead Developer / System Architect):** Handles core database engineering, sets up security rules, builds the Express.js API routes and login/session handling, connects the server to Neon, and reviews all client-side logic scripts.
*   **Enouel Steven Sibbaluca (Junior Frontend UI Developer):** Focuses strictly on linear visual paths—building raw text form controls, editing styling margins/paddings, and manually encoding seed data datasets inside the Neon console's table editor.
*   **TBD 5th Member (UI Designer / Data Entry):** Manages mockups, page-to-page visual flows, and data entry validations.

## 4. SYSTEM BOUNDARIES (SCOPE & LIMITATIONS)
*   **Stated Scope:** Dynamic user authentication profiles, local regional catalogs of active municipal subsidy programs, digital multi-state voucher monitoring, and basic text summary matrices.
*   **Stated Limitations:** No real-time farmland GPS mapping, no physical automated storage logs inside physical warehouses, no monetary bank card settlement pipelines, and no offline data replication states.

## 5. SPECIFICATION BLUEPRINT (INTRODUCTION TO MODULES)

### Module 1: User Account & Role Management Module
*   *Register User Profile:* Collects registration parameters to populate table records.
*   *Authenticate Credentials:* Validates inputs against cloud tables to route to secure dashboards.
*   *Update Profile Data:* Modifies live contact numbers or farmland profile fields.
*   *Retrieve User Session:* Retains state properties using active user cookies across routes.
*   *Upload Identity Document:* Accepts a valid government-issued ID and hashes the ID number for duplicate detection.
*   *Verify Farmer Identity:* Lets officers review the ID, OCR hints, and approve or reject the account.

### Module 2: Subsidy Catalog Module
*   *Create Subsidy Entry:* Grants access to administrators to populate program descriptions and thresholds.
*   *Retrieve Active Program List:* Emits active regional listings onto the farmer’s dashboard interface.
*   *Update Program Parameters:* Edits active qualifications or caps live distribution limits.
*   *Archive Expired Subsidies:* Switches inactive data rows away from client queries.

### Module 3: Application Portal Module
*   *Submit Subsidy Request:* Drops a transaction record tying a unique user to an active program row.
*   *Retrieve Application Status:* Returns real-time execution states (Pending, Approved, Released).
*   *Evaluate Farmer Eligibility:* Compares target farmer data parameters alongside program constraints.
*   *Update Voucher Status:* Shifts records from approved to fulfilled during physical hand-offs.

### Module 4: Distribution Summary Module
*   *Compile Total Distributions:* Computes collective resource items released from the table files.
*   *Filter Records by Barangay, Program, Item, Status, and Date:* Narrows the report to the selected scope.
*   *Display Category Breakdowns:* Prints lightweight text tables summarizing tracking types.
*   *View Farmer Distribution Log:* Lists the farmers served with their application status, reference code, and release details.
*   *View Stock Position in Report:* Shows on-hand, released, awaiting-release, and pending quantities per item.
*   *Export Summary View:* Generates formatted read-only representations for easy project defense tracking.

---
## 6. OPENCODE CLI INTERACTIVE CONTINUATION INSTRUCTIONS
To pass this exact context state directly into your local OpenCode terminal session, keep this file at the root of your project directory and execute the following configuration script:

```bash
opencode chat --context=project_context.md
```