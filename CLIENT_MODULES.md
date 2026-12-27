# BizTRAQ Client Modules & Sub-Modules Map

> Auto-discovered on `com.triulta.biztraq` (`BizTRAQ.apk`, v2.0.40309) via [discover_modules.mjs](scripts/discover_modules.mjs).
> Each client/company has its own separate set of modules, sub-modules, and form schemas.
> *(Passwords are stored only in gitignored `scripts/config/clients.local.json`.)*

*Last updated: 2026-12-28*

---

## 1. NWP (`nwp` — `nwp.support2`)

- **Bottom Tabs:** `Home`, `Contact`, `Company`
- **Modules Mapped:**

| Module | Sub-Modules |
|---|---|
| **Operations** | `Stores`, `Licenses & Permits`, `Store Assets`, `IT Assets`, `Tickets`, `Walk the Store` |

---

## 2. BTT (`btt` — `BTT.Support`)

- **Bottom Tabs:** `Home`, `Contact`, `Company`, `BizDRIVE`
- **Drawer:** `Reset Password`
- **Top-Level Modules (18):**

| Module | Sub-Modules |
|---|---|
| **CRM** | `Lead Generation`, `Prospects`, `Account Profiles`, `Opportunities`, `Sales Calendar` |
| **Contract Management** | `Client Contracts`, `LOI`, `Vendor Contracts`, `Partnership Agreements`, `Contract Expiration Calendar`, `Contracts in Negotiations`, `Lease`, `Utilities & Services Contracts`, `NDAs`, `Insurance Contracts` |
| **Human Resource** | `Employees`, `Applicants`, `Forms`, `Policies & Procedures`, `Time-Off Setup`, `I-9`, `Job Descriptions`, `Time-off Requests` |
| **Tickets, Tasks & Reviews** | `COBAIT`, `All Assignments`, `My Assignments` |
| **Procurement** | `Quotation`, `Requisitions`, `Purchase Order`, `Quotes Line Items`, `Requisition Line Items`, `Purchase Order Line Items` |
| **Asset Managment** *(sic)* | `Building & Real Estate`, `Vehicles`, `Site Assets`, `Machinery & Equipment`, `Furniture & Fixtures`, `IT Assets`, `Office Equipment`, `IT Software` |
| **Corporate Governace** *(sic)* | `Corporate Articles, Bylaws & Agreements`, `Policies & Procedures` |
| **Store Opearations** *(sic)* | `Store Profiles`, `Store Assets`, `Vendor Contracts`, `Incident Report`, `Licenses`, `Permits`, `Fuel Data` |
| **License & Permit Management** | `Licenses`, `Permits` |
| **Insurance Management** | `Insurance Policies`, `COI Tracker`, `Claims` |
| **Healthcare Solutions** | `Vendor Contracts`, `NDAs`, `Business Associate Agreements`, `Corporate Articles, Bylaws & Agreements`, `Policies & Procedures`, `Individual Credential Register`, `Credentialing Requirements`, `Insurance Policies`, `COI Tracker`, `Claims` |
| **HIPAA** | `Policies & Procedures`, `Business Continuity`, `Assessment Reports` |
| **Project Management** | *(Direct list: `Project Management › Construction Project`)* |
| **Calendar** | `Time-Off Calendar`, `Expiration Calendar`, `Contract` |
| **Case Management** | `Cases`, `Billing` |
| **Credential & Certification** | `Individual Credential Register`, `Credentialing Requirements` |
| **Information Hub** | `Contracts & Agreements`, `Invoices`, `Assets & Equipment`, `Employee Records (HR)`, `Corporate Governance`, `Compliance & Risk`, `Documents`, `Sub Invoices` |
| **Data Room** | `Projects`, `Data Room Projects` |

> **Label Typos Noted (BTT):** `Asset Managment`, `Corporate Governace`, `Store Opearations`.
> **Note:** `Walk the Store` is **NWP-only** and excluded from BTT / other clients per project scope.

---

## 3. Triulta (`triulta` — `joy.triulta`)

- **Bottom Tabs:** `Home`, `Contact`, `Company`, `BizDRIVE`
- **Drawer:** `Reset Password`
- **Top-Level Modules (12):**

| Module | Sub-Modules |
|---|---|
| **Task Management** | `Task Assignment`, `Feature List`, `All Assignments`, `My Assignments`, `All Clients`, `Biztraq QA- Notes` |
| **Development** | `Task Assignment`, `Feature List`, `Released`, `Task In QA`, `All Assignments`, `My Assignments` |
| **HRM Solution** | `Employee`, `Candidates` |
| **All Field** | `T_5_All_field`, `T_6_all`, `Test_1`, `T_WF_C_asgnmnt`, `T_WF_all`, `List`, `Issue Report`, `Medicine List`, `Testing Rules of Field`, `Admission`, `T_2_ccc`, `Dup_2`, `Dup of library`, `Test _RT_dropdown`, `T_WF_E-mail_SMS`, `T_3`, `T_4`, `T7_all`, `Work`, `PDF Setup test` |
| **Asset Management** | `Store Assest` *(sic)*, `IT Assest` *(sic)*, `Real Estate`, `Vehicles`, `Machine and Equipments`, `Furnitures`, `Office Equipments`, `Software` |
| **Employee** | *(Needs manual re-check — automated tap landed on `All Clients` ticket list while Home was scrolling)* |
| **SLP Asset Management** | `Fleet`, `Store Assets`, `IT Assets` |
| **CRM-new** | *(Needs manual re-check — automated tap landed on `All Assignments` ticket list while Home was scrolling)* |
| **CRM-TEST** | `All Assignments`, `Wish List`, `Build Dates`, `Modules` |
| **Leave** | `Test Cases`, `Testing`, `Requirements` |
| **Invoicing** | `Line Item (Quotes)`, `Quotation`, `Requisitions`, `Purchase Order`, `Quotes Line Items`, `Requisition Line Items`, `Purchase Order Line Items` |
| **PMO** | `Project Managment` *(sic)*, `Project Task` |

> **Label Typos Noted (Triulta):** `Store Assest`, `IT Assest`, `Project Managment`.

---

## Re-running Module Discovery

```powershell
node scripts/discover_modules.mjs --client btt --out reports/modules_btt.json
node scripts/discover_modules.mjs --client triulta --out reports/modules_triulta.json
```
