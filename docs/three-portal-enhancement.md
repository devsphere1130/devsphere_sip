# MNS Fund Analyser three-portal enhancement

> Historical specification. Client Reports, Calculators, and Fund Analyzer were subsequently removed. The Individual and Family portals still offer portfolio reports.

This specification uses `MNS_Fund_Analyser_Masters_Dropdowns_Synced.html` as the design and workflow reference. The request is to plan an additive enhancement. The HTML’s inline guidance, prototype credentials, and sample records describe the demo. The proposed application behavior is defined below.

## Existing project and integration boundary

| Current feature | What the enhancement adds |
| --- | --- |
| **Client Reports** at `/client-reports` and the advisor’s client plan at `/client-reports/:id` | A separate client-facing Financial Analysis Report. The existing advisor plan includes Savings & Investments, Insurance, Goals, and Family Members. Keep those plan records, imports, exports, and advisor ownership intact. |
| **Calculators** at `/calculators` | Portfolio valuation, insurance coverage indicators, and goal allocation summaries inside the new portals. Keep the calculator screens and APIs intact. |
| **Fund Analyzer** at `/fund-analyzer` | A holdings workspace for a client’s CAS and estimated position values. Keep scheme search, comparison, fundamentals, overlap, and AMC portfolio import intact. A client CAS upload and a staff AMC disclosure upload serve different workflows and use separate endpoints. |
| **Sign-in** at `/login` and existing JWT endpoints | Workspace selection on the existing sign-in form. Administrator opens the existing workspace with access to Administration and the three current tools. Individual and family users open their own portal views. |

Use the application's sign-in at `/login`. Administrator opens the **Dashboard** at `/administration/dashboard`. The shared sidebar groups destinations under **Accounts**, **Portfolios**, and **Tools**, alongside Client Reports, Calculators, and Fund Analyzer. Individual and family views open at `/portal/client` and `/portal/family`. Portal APIs are under `/api/portal/`. Django’s built-in `/admin/` is a separate framework tool. Any later linkage to advisor plan records should use explicit ownership-aware mappings so both workflows can run independently.

## Shared layout and sign-in

- Match the template’s MNS logo and wordmark, navy sidebar, gold active states, light canvas, white cards, compact tables, badges, and modal forms. The existing branded sign-in form offers **Administrator**, **Individual Client**, and **Family Portal**.
- Desktop uses a persistent role-specific sidebar. Mobile uses a menu and a dismissible overlay, stacked cards and forms, and the template’s mobile policy cards. Keep the parent navigation and the expand/collapse controls separate for Investment Portfolio and Insurance. Support keyboard navigation and modal focus.
- Sign-in includes Email / Username, Password, and Remember me. The server checks the account type, status, and role. The selector expresses the requested portal. Individual and family users can access only their own account, and families use a single household login.
- Use Django password hashing and issue sessions through the backend. Account setup and reset replace the prototype’s prefilled credential behavior. Use fictional fixtures for visual demonstrations. Keep portal data in the database rather than browser-local demo storage.

## Administrator

Dashboard appears first. The sidebar groups the remaining entries by task. Life, Health, and General appear inside Insurance Policies. Find Uploaded Documents through **Dashboard → Recent uploads → All documents**.

| Sidebar item | Screens and actions |
| --- | --- |
| **Dashboard** | Total and active accounts, estimated mutual fund value, and uploaded document counts. Add individual or family accounts directly. Search and filter the client summary while retaining portfolio figures, status, permissions, and preview. Recent uploads show document details and link to client records. |
| **Individual Clients** | Search cards by name, email, or username. Show status, client ID, username, and enabled-module count. Support **Add Individual**, **Edit / Credentials**, **Permissions**, **Disable / Enable**, and switching to Family Accounts. Credential actions use setup or reset. |
| **Family Accounts** | Show household cards and counts for family accounts, members, MF holdings, and policies. Support **Create Family Account**, family login edits, status controls, permissions, and portal preview. The family detail screen shows household totals, member cards, add/edit member actions, **Upload Member PDF**, and **Member-wise Records** for mutual funds, policies, and documents with an **Entire Family** or member filter. |
| **Module Permissions** | Select an individual or family account. Toggle **Overview Dashboard**, **Mutual Fund Holdings**, **Insurance Policies**, **Allow PDF Uploads**, **Analysis Reports**, and **Investment Portfolio**. Save permissions and preview the resulting client view. |
| **Uploaded Documents** | Show total documents, CAS files, insurance PDFs, and imported rows. Search by account or filename and filter by document type. List client, family member, filename, type, row count, upload date, and status. **View Data** opens the account’s holdings or policies based on the document type. **Upload MF CAS** opens the holding import flow for a selected owner. |
| **All MF Holdings** | Select an account and inspect its holdings, including member attribution for families. Open the CAS upload and review flow. |
| **Investment Portfolio** | **Client Investment Portfolios** provides **All Clients** or account selection, record count, total known invested amount, current value with missing-value status, category count, investment details, and uploaded investment statement metadata. The prototype’s admin investment listing is for inspection. |
| **Masters** | **Masters Management** contains **Goal Category Master** and **Investment Category Master** with shared search, status filters, pagination, and JSON import/export. See the synchronization rules below. |
| **All Policies** | Account selection on the overview, with expandable **Life Insurance**, **Health Insurance**, and **General Insurance** pages. Support record search, policy details, and authorized edit, delete, and document import actions. |

Family creation collects the household name, login/contact details, module permissions, and at least one member. Member records capture name, relationship, optional birth date and email, plus phone and status in the member detail form. Member cards show MF schemes, policies, PDF count, estimated MF value, and annual premium. An admin preview should show the chosen account’s permissions and data scope, with a clear way back to administration. Its proposed default is read-only while previewing.

## User / Client Portal

An individual signs in to a personal account. The sidebar uses the following order and exposes pages according to the account’s permissions.

| Sidebar item | Screens and actions |
| --- | --- |
| **Overview Dashboard** | Welcome heading, MF estimated value and change since CAS, MF scheme count, policy count, life cover, health cover, annual premium, and uploaded statement count. Show MF and insurance snapshots and available upload shortcuts. Use pending states for incomplete NAV values. |
| **Investment Portfolio** | Expand to **Investment Dashboard**, **Investment Management**, and **Financial Goals**. See the screen and record rules below. |
| **Mutual Funds** | **Mutual Fund Analysis** shows CAS holdings and the statement-versus-latest NAV comparison, with a CAS PDF upload when permitted. |
| **Insurance Policies** | **Insurance Policy Analysis** shows policy summaries, search and category filters, manual entry, upload, and details. Expand to **Life Insurance**, **Health Insurance**, and **General Insurance**. Include the indicative life coverage calculation. |
| **Reports** | **Financial Analysis Report** presents the account’s current portfolio summary and **Print / Save as PDF**. Print the scoped report content without the interactive controls. |

## Family Portal

- Start with **Family Dashboard** and **Family Members**. Follow those with the same permission-driven Investment Portfolio, Mutual Funds, Insurance Policies, and Reports entries used for an individual.
- **My Family Members** displays the household name, registered member count, and member cards. **View Portfolio** selects that member. A member upload shortcut opens CAS import with the owner selected when the required permissions are present.
- Show the **Family portfolio view** control with **Entire Family** and named member choices. Apply the selection consistently to dashboard totals, investment views, goals, mutual funds, insurance, and the printable report. Show the owner in household-wide listings where records are combined.
- Require an explicit valid family member on new member-owned holdings, policies, investments, goals, and document uploads. The **Entire Family** selection is an aggregation view. It cannot serve as a record owner. A member’s goal can link only to that member’s investments.
- Admins manage membership from Family Accounts. The Family Portal’s member directory supports viewing portfolios and uploading documents. The template models one family login, with member profiles beneath it.

## Portfolio workflows

### Mutual funds and CAS PDF review

The administrator’s Mutual Fund Holdings page groups the account picker into Individual accounts and Family accounts, shows the selected account type, and lets administrators filter a family’s holdings and CAS history by member. Uploads for a family require the statement owner. After confirmation the page selects that member and refreshes both lists. A password-protected PDF opens a password prompt in the browser, with an option to enter the password before the first extraction attempt.

Upload a CDSL or NSDL CAS PDF with scheme-level transaction pages and closing units. The template uses a 10 MB file limit, an optional PDF opening password, file preview, extracted holdings review, and explicit **Confirm & Import** or cancellation. The password opens the file in the browser. The app scans image-only CAS pages locally using English OCR, and the review table lets users correct scheme names, ISINs, closing units, and statement NAV. **Rescan PDF** retries with the page images before confirmation and prompts again for the opening password on a locked CAS. Confirmed holdings carry their owner, scheme, ISIN or scheme code, closing units, source document, and statement NAV when present. Detect duplicates within the account and member scope so a retry cannot add the same rows twice. Mutual Fund Holdings uses CAS import as its entry path. The separate Investment Management screen also allows a manual mutual fund investment entry.

Use the template columns for scheme/ISIN, closing units, statement NAV, latest NAV, NAV change, statement value, latest estimated value, value change, NAV date, and source. Statement and latest values use the same closing units multiplied by their respective NAVs. NAV change is `(latest NAV − statement NAV) ÷ statement NAV × 100`. Show missing NAV or comparisons as **Pending**, and identify the amount already priced in partial totals. Keep source and date visible. The app extracts explicitly labeled statement valuation NAV from the PDF and looks up the latest NAV by exact ISIN from AMFI.

### Insurance and coverage

- Policy types are Life, Health, Motor, ULIP, Personal Accident, Travel, and Other. Life includes ULIP, Health covers Health policies, and General includes Motor, Personal Accident, Travel, and Other. The overview has group cards, type filters and search. The category pages show category KPIs, coverage and premium comparisons, and document-based quick facts such as renewal or maturity dates.
- Support manual policy entry and PDF extraction with editable review before confirmation. Capture policy type and product, insurer, policy number, stated cover, premium and frequency, dates, ownership, and source. Use category-specific fields such as Life nominee, death benefit, riders and term, Health insured members, room rent, co-pay, deductible and waiting period, ULIP fund, units, NAV and date, and Personal Accident benefits and nominee.
- Policy details use **Overview**, **Coverage Details**, **Premium Details**, **Insured Members**, **Nominee Details**, **Documents**, and **Policy History**. Present View, Edit, and Delete when authorized. A confirmed extraction is reviewed and remains distinct from provider verification.
- Annualize monthly, quarterly, half-yearly, and yearly premiums using factors of 12, 4, 2, and 1. Display single premiums separately from recurring annual premiums. Use source dates for renewal indicators and evaluate upcoming events against the current date.
- **Indicative Life Coverage Need** gathers annual income, replacement years, loans, and available assets. Required cover is `max(0, annual income × replacement years + loans − available assets)`. The gap is `max(0, required cover − recorded life cover)`. Show it for an individual or selected family member. The template omits it in the **Entire Family** view.

### Investment Portfolio

| Screen | Template behavior |
| --- | --- |
| **Investment Dashboard** | Total invested, current value, investment and category counts, goal count, target total, allocated value, and highest goal. Show category distribution, invested versus current value, investment allocation, goal overview, recent activity, and portfolio highlights. |
| **Investment Management** | **Add Investment**, **Upload Statement PDF**, metrics, a paginated listing, View, Edit, and Delete. Search and filter by category, date range, source, and verification status. Sort by recent update, highest value, or name. Show missing amounts as pending and distinguish known totals from complete valuations. |
| **Financial Goals** | Total goals, targets, allocated value, highest goal, completed goals, average progress, and charts for targets, progress, categories, and allocation. Each goal offers **View Details**, **Assign / Edit**, and **Delete**. |

Investment forms capture category, product name, institution, optional account reference, investment and maturity dates, invested amount, current value, and supporting details. Mutual Funds add scheme, AMC, folio, units and NAV fields. Fixed Deposit adds principal, rate, start, payout frequency, and maturity amount. KVP adds certificate, post office, purchase details, and maturity amount. PPF adds account, opening date, financial year, deposits, balance, and rate details. Pension Schemes add scheme, PRAN or reference, contributions, frequency, and retirement date. Custom categories use general fields.

The investment PDF flow selects the category and owner, accepts a PDF and optional password, extracts supported fields into editable drafts, identifies duplicates, and commits only after confirmation. Show an unverified source label, linked document metadata, and a manual-entry path when extraction finds no reliable record. The prototype has extraction rules for the five default categories, with general manual entry for custom categories.

**Create / Edit Financial Goal** captures name, category, target amount and date, notes, and status (**Not Started**, **In Progress**, **Completed**). Offer eligible investments, identify those assigned to another goal or another member, and allow unlinking from goal details. An investment can belong to at most one goal at a time, including concurrent edits. Goal allocation uses known current values of linked investments. Deleting a goal releases its links and preserves the investments.

## Masters and synchronized dropdowns

- **Goal Category Master** defaults to Child Education, Retirement, Home Purchase, Marriage, Emergency Fund, and Other. Its active categories feed **Financial Goals → Create Goal** in both client portals.
- **Investment Category Master** defaults to Mutual Funds, Fixed Deposit (FD), Kisan Vikas Patra (KVP), Public Provident Fund (PPF), and Pension Schemes. Its active categories feed **Investment Management → Add Investment** and the investment PDF category selector in both client portals.
- Include total, active, inactive, and in-use counts. List name, description, usage count, status, and actions. Support **View**, **Add**, **Edit**, **Activate / Deactivate**, and deletion of unused custom categories. Read category options when opening forms, normalize names, and enforce case-insensitive uniqueness within each master. Existing records keep their category after deactivation. Editing one of those records includes its current inactive category as an option.
- Keep stable category IDs across renames. Protect built-in names and prevent deletion of categories used by goals, investments, or investment documents. Historical categories remain visible on records and relevant filters. If all categories are inactive, provide an empty state for new entries.
- **Export Masters** and **Import Masters** use the template’s versioned `MNS_FUND_ANALYSER_MASTERS` JSON format with goal and investment category arrays. Validate the whole file, then merge by normalized name. Preserve built-ins and unmatched records. Update matching custom records and add new custom categories. Apply changes to both portal dropdowns after save or completed import.

## Access and data

Persist portal accounts, module permissions, family member profiles, upload/import metadata, holdings, policies, coverage inputs, investment records, goals, investment-to-goal links, and both category masters. Every scoped record belongs to a portal account and, where applicable, a member. Resolve account membership and module access server-side for every listing, detail, action, report, and import. A hidden menu and a direct request must result in the same access decision. Disabling an account or revoking a module must take effect for subsequent portal requests, including requests made with a previously issued token.

Treat **Allow PDF Uploads** as an independent permission in addition to the target module. Apply this to CAS, policy, and investment imports. Dashboard and report summaries should only expose data the account can access. Keep import confirmation atomic so documents and imported records stay consistent on retries or failures. Validate member ownership, category status, and goal links on save.

## Decisions to confirm before implementation

| Topic | Template evidence and proposed interpretation |
| --- | --- |
| Portal identity | The HTML accepts demo usernames, while the project authenticates by email. Keep advisor email login intact and decide whether portal usernames are required as separate login aliases. |
| Advisor relationship | Django superusers reach Administration and the existing advisor tools with one sign-in. Client Reports continues to show plans owned by the signed-in account. Portal logins and advisor plan records use independent records. |
| Original PDFs and verification | The prototype stores source metadata and extracted records. Decide whether to retain original PDFs and define retention and document access if retained. Verify who can mark an investment or policy as verified. |
| NAV source | The CAS PDF provides the statement valuation NAV where printed. AMFI provides the latest published NAV and date for the exact ISIN. A missing statement valuation leaves the comparison pending. |
| Dashboard permissions and family coverage | The demo always renders the dashboard and stores coverage inputs at the account level. Enforce the configured overview permission and use the first authorized destination when it is disabled. Scope coverage inputs to the selected member so household values do not appear as member inputs. |
| Master export/import parity | The HTML exports both arrays and a version, and checks the backup type and array structures on import. Validate supported versions explicitly and preserve stable IDs when building the backend import. |

## Acceptance checks

1. Administrator sign-in opens Dashboard and provides access to Client Reports and plan exports, Calculators, and Fund Analyzer with existing data.
2. The three portal types land in their correct workspace, the sidebar order and nested pages match the template, and mobile navigation and forms are usable.
3. An admin can create individual and family accounts, add members, change module permissions, preview scoped access, and enable or disable an account. Cross-account and out-of-scope member requests are rejected.
4. For one family with multiple members, switching between **Entire Family** and a member changes all relevant totals, listings, and print output. Confirmed uploads and created records appear under the correct owner only.
5. Valid PDF extraction shows drafts and saves only after confirmation. Wrong passwords, invalid files, missing data, duplicates, and rejected imports leave existing records consistent. NAV and unreadable values surface their pending states.
6. A custom category added or imported in Masters appears in the corresponding User and Family dropdowns. Deactivation removes it from new entries and preserves historical records. Used categories and built-in names are protected.
7. Creating, editing, unassigning, and deleting goals preserves investment records. An investment cannot be assigned to two goals or linked across members. Charts and report totals follow the selected scope and permissions.

## Running the implementation

1. Run `python manage.py migrate` in `backend` using the desired database configuration. The migration creates independent portal tables and seeds both Masters lists.
2. Run `npm install` in `frontend` to install the PDF reader. Start Django and Vite as usual and open `http://localhost:5173/login`. Choose the workspace at the top of the form.
3. Select **Administrator** and use the email and password of an existing Django superuser. If the database has no superuser, create one with `python manage.py createsuperuser`. Use **Dashboard** to create accounts and **Accounts** to manage clients, families, and module permissions.
4. Use the new account’s email or username with the **Individual Client** or **Family Portal** selector.

The implementation keeps original PDFs and their opening passwords in the browser during extraction. The database receives reviewed rows and document metadata. Provider verification remains open. Tests use fictional records and a temporary database.

## Dashboard and sidebar design prompt

> Redesign the MNS administrator workspace as one finance dashboard. Put Dashboard first in a compact navy sidebar and use the template’s dark yellow for the current page. Give Accounts, Portfolios, and Tools distinct groups with direct links. Keep the account and sign-out controls pinned beneath the navigation, and make the sidebar a keyboard-accessible drawer on small screens. Place Life, Health, and General beside All policies inside Insurance Policies. On Dashboard, lead with New Individual and New Family, then show account totals, mutual fund valuation with pending NAV status, and document counts. Follow with a searchable client summary and recent uploads. Reuse the existing data, permissions, routes, and visual identity.
