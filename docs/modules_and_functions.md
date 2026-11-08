# SYSTEM DESIGN

- **Stack:** Vanilla HTML/CSS/JS (Frontend UI) + Express.js Node Router (Backend Bridge) + Neon Serverless PostgreSQL (Database Engine)

## MODULES AND FUNCTIONS

### 1. User Account & Role Management

- Register Farmer Profile
- Log In User
- Update Profile Information
- Retrieve Farmer Directory
- Upload Farmer Identity Document
- Verify Farmer Identity

### 1a. Farmer Profile Management

- Choose Crop Types from the Catalog
- Update Farm Size and Barangay
- Upload or Replace Identity Document
- Check Identity Verification Status

### 2. Subsidy Catalog Management

- Create Subsidy Program
- Retrieve Active Programs
- Update Program Details
- Archive Subsidy Program

### 3. Application Portal

- Submit Subsidy Application
- Track Application Status
- Verify Eligibility
- Mark as Released

### 4. Distribution Summary Reports

- Compile Total Distributions
- Filter Records by Barangay, Program, Item, Status, and Date
- Display Category Breakdown
- View Farmer Distribution Log
- View Stock Position in Report
- Export Summary Report

### 5. Stock Inventory Management

- Record Stock Receipt
- Update Stock Item
- View Stock Balance
- Record Stock Adjustment
- Deduct Stock on Release
- Set Low-Stock Threshold
- View Stock Movement History
- Generate Inventory Report
